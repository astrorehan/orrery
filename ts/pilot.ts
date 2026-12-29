// The Pilot: Orrery's own agent. It holds no special power: it calls the same
// permissionless functions as anyone, and the hub's laws decide. It is a
// deterministic greedy planner (laws.ts) whose every move is confirmed with
// quote_move first. An LLM is optional and only writes explanations. With
// tendAll() it also looks after the desk's other treasuries on more networks.

import { Keypair } from "@stellar/stellar-sdk";
import { hubId } from "./config.ts";
import { usdc7 } from "./cctp.ts";
import { usdcBalance6 } from "./evm.ts";
import { Fleet, isUp, type Vault } from "./fleet.ts";
import {
  BPS,
  checkpoint,
  claimTips,
  describe,
  executeObligation,
  flagOverdue,
  moveFunds,
  quoteMove,
  requestReport,
  state,
  tipsOwed,
  type HubState,
  type Quote,
} from "./hub.ts";
import { bestMove, moveLabel } from "./laws.ts";
import { chat, llmConfig } from "./llm.ts";
import { ContractError, RECEIVE_REFUSALS, TxFailed, ensureUsdcTrust } from "./stellar.ts";
import { Quiet, type Logger } from "./relayer.ts";
import type { Assignment } from "./personal/assignments.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** How often the Pilot writes the books to the ledger (the hub allows every 15 minutes). */
const CHECKPOINT_EVERY_MS = 30 * 60_000;

/** How often the Pilot reads a spoke's balance on its own chain. */
const LOOK_EVERY_MS = 60_000;

/** The rail a late flight is waiting on (ledger::late_rail). */
const lateRail = (f: HubState["flights"][number]) => (f.stage === "Push" || f.stage === "Hop2" ? f.to : f.from);

export interface PilotOptions {
  log?: Logger;
  /** The hosted console shows when Pilot last read the live treasury. */
  onRead?: () => void;
  assigned?: Assignment;
  /** The treasury it looks after; the live one when left out. */
  hub?: string;
  /** That treasury's vaults on other networks, when it is not the live one. */
  vaults?: () => Vault[];
  /** Only keeper duties, no moves. */
  keeperOnly?: boolean;
  /**
   * Seconds a lawful move must stay open before the Pilot takes it. Other
   * movers get the first chance (and the tip); the Pilot is the mover of
   * last resort. 0 moves at once.
   */
  graceSecs?: number;
}

export class Pilot {
  private readonly log: Logger;
  /**
   * Spokes holding money the hub has not counted yet: since when, the receipt
   * sequence the hub had then, and when the Pilot last asked for a report.
   */
  private unseen = new Map<string, { since: number; seq: bigint; asked?: number }>();
  private lastLook = new Map<string, number>();
  private readonly quiet = new Quiet();
  /** The last refusal logged for each due obligation, so a stuck one is logged once, not every tick. */
  private refused = new Map<bigint, number>();
  private open?: { key: string; since: number };
  private trusted = false;
  private lastCheckpoint = 0;
  private readonly hub: string;
  /** One of the desk's treasuries. The desk's keeper sends its payouts, and its books need no half-hourly record. */
  private readonly guest: boolean;
  private readonly fleet: Fleet;
  private readonly up = new Set<string>();
  /** Set when the hub has no checkpoint() (hub v2). */
  private noCheckpoints = false;

  constructor(
    readonly key: Keypair,
    private readonly opts: PilotOptions = {},
  ) {
    this.hub = opts.hub ?? hubId();
    this.guest = opts.hub !== undefined;
    this.fleet = new Fleet(this.hub);
    const log = opts.log ?? ((l: string) => console.log(l));
    this.log = this.guest ? (l) => log(l.replace("pilot:", `pilot: ${this.hub.slice(0, 10)}…`)) : log;
  }

  private vaults = () => this.opts.vaults?.() ?? this.fleet.of(this.hub);

  private assigned(owner: string, task: "payouts" | "transfers") {
    return this.opts.assigned?.(this.hub, task) === owner;
  }

  /** Whether money may be sent there: a vault registered but not up yet could not take it in. */
  private async ready(pocket: string): Promise<boolean> {
    const v = this.guest && this.vaults().find((x) => x.name === pocket);
    if (!v || this.up.has(v.address)) return true;
    if (!(await isUp(v))) return false;
    this.up.add(v.address);
    return true;
  }

  /** One round: keeper duties, then at most one move. Returns the move's flight id. */
  async tick(): Promise<bigint | undefined> {
    let st = await state(this.hub);
    if (!this.guest) this.opts.onRead?.();
    await this.keep(st);
    if (this.opts.keeperOnly || this.assigned(st.owner, "transfers")) {
      this.open = undefined;
      return undefined;
    }
    st = await state(this.hub);
    const c = bestMove(st);
    if (!c) {
      this.open = undefined;
      return undefined;
    }
    const from = st.pockets[c.from].name;
    const to = st.pockets[c.to].name;
    if (!(await this.ready(to))) return undefined;
    const grace = this.opts.graceSecs ?? 0;
    if (grace > 0) {
      const key = `${from}>${to}`;
      if (this.open?.key !== key) {
        this.open = { key, since: Date.now() };
        this.log(`pilot: ${from} → ${to} ${usdc7(c.quote.amount)} USDC is lawful; leaving it to other movers for ${grace} s`);
        return undefined;
      }
      if (Date.now() - this.open.since < grace * 1000) return undefined;
    }
    // The contract has the last word: confirm before sending.
    let q: Quote;
    try {
      q = await quoteMove(from, to, c.quote.amount, this.hub);
    } catch (err) {
      const code = err instanceof ContractError ? describe(err.code) : (err as Error).message;
      this.log(`pilot: planned ${from} → ${to} ${usdc7(c.quote.amount)} but quote_move says ${code}; waiting`);
      return undefined;
    }
    const r = await moveFunds(this.key, from, to, q.amount, this.hub, () => {
      if (this.assigned(st.owner, "transfers")) throw new Error("The owner assigned transfers to a personal agent.");
    });
    if (!r.result.accepted) {
      this.log(`pilot: ${from} → ${to} refused with ${describe(r.result.code)} (state changed since the quote)`);
      return undefined;
    }
    this.open = undefined;
    this.log(`pilot: moved ${usdc7(q.amount)} USDC ${from} → ${to} as ${moveLabel(st, c.from, c.to, r.result.id)} · ${explain(st, c.from, c.to, q)} · stellar tx ${r.hash}`);
    const why = await llmExplain(st, from, to, q);
    if (why) this.log(`pilot: ${why}`);
    return r.result.id;
  }

  /** Duties anyone may perform: flag late flights, pay due obligations, report deposits, claim tips. */
  async keep(st: HubState): Promise<void> {
    for (const f of st.flights) {
      const rail = st.pockets[lateRail(f)];
      if (st.now > f.deadline && !rail.quarantined) {
        const r = await flagOverdue(this.key, f.id, this.hub);
        this.log(`pilot: flight #${f.id} is late, breaker opened on ${rail.name} · stellar tx ${r.hash}`);
      }
    }
    for (const o of this.guest || this.assigned(st.owner, "payouts") ? [] : st.obligations) {
      if (st.now < o.due) continue;
      try {
        const r = await executeObligation(this.key, o.id, this.hub, () => {
          if (this.assigned(st.owner, "payouts")) throw new Error("The owner assigned payouts to a personal agent.");
        });
        this.log(`pilot: paid obligation #${o.id}, ${usdc7(o.amount)} USDC · stellar tx ${r.hash}`);
      } catch (err) {
        if (err instanceof TxFailed && err.code === 105) {
          this.log(`pilot: obligation #${o.id} was paid by someone else first · stellar tx ${err.hash}`);
          continue;
        }
        if (!(err instanceof ContractError)) throw err;
        if (this.refused.get(o.id) === err.code) continue;
        this.refused.set(o.id, err.code);
        // Codes under 100 come from the USDC contract, not the hub: the payee cannot be credited.
        const why = RECEIVE_REFUSALS[err.code] ? `its payee cannot receive USDC: ${RECEIVE_REFUSALS[err.code]}` : `refused with ${describe(err.code)}`;
        this.log(`pilot: obligation #${o.id} is due but ${why}`);
      }
    }
    for (const id of this.refused.keys()) if (!st.obligations.some((o) => o.id === id)) this.refused.delete(id);
    // A customer paid a spoke. pay() sends its own receipt, and a receipt
    // from a slow chain takes as long as a move on its rail (Base: about 20
    // minutes to attest). So the Pilot waits one SLA for that receipt, and one
    // more after each report it asks for: asking again sooner only sends more
    // receipts down the same slow road.
    for (const s of this.vaults()) {
      const p = st.pockets.find((x) => x.name === s.name);
      if (!p || st.flights.some((f) => f.from === p.index || f.to === p.index)) continue;
      if (Date.now() - (this.lastLook.get(s.name) ?? 0) < LOOK_EVERY_MS) continue;
      this.lastLook.set(s.name, Date.now());
      const onChain = await usdcBalance6(s.chain, s.address).then((b) => b * 10n, () => undefined);
      if (onChain === undefined) continue;
      if (onChain <= p.book.bal) {
        this.unseen.delete(s.name);
        continue;
      }
      const seen = this.unseen.get(s.name);
      if (!seen || seen.seq !== p.book.seq) {
        // First sighting, or a receipt landed and more money came after it.
        this.unseen.set(s.name, { since: Date.now(), seq: p.book.seq });
        continue;
      }
      if (Date.now() - (seen.asked ?? seen.since) < s.chain.slaSecs * 1000) continue;
      try {
        const r = await requestReport(this.key, s.name, this.hub);
        seen.asked = Date.now();
        this.log(`pilot: ${s.name} holds ${usdc7(onChain - p.book.bal)} USDC the hub has not counted after ${Math.round((Date.now() - seen.since) / 60_000)} min; report requested · stellar tx ${r.hash}`);
      } catch (err) {
        // A busy RPC: the next look, a minute on, asks again. A refusal (413: someone
        // asked less than a minute ago) means a report is on its way, so it counts.
        if (!(err instanceof ContractError)) throw err;
        seen.asked = Date.now();
      }
    }
    if (!this.guest) await this.writeCheckpoint();
    const owed = await tipsOwed(this.key.publicKey(), this.hub);
    if (owed > 0n) {
      if (!this.trusted) {
        const tx = await ensureUsdcTrust(this.key);
        if (tx) this.log(`pilot: added a USDC trustline to receive tips · stellar tx ${tx}`);
        this.trusted = true;
      }
      const r = await claimTips(this.key, this.hub);
      this.log(`pilot: claimed ${usdc7(owed, 4)} USDC of tips · stellar tx ${r.hash}`);
    }
  }

  /** The books on the ledger every half hour: the history the Treasury Graph draws. */
  private async writeCheckpoint(): Promise<void> {
    if (this.noCheckpoints || Date.now() - this.lastCheckpoint < CHECKPOINT_EVERY_MS) return;
    this.lastCheckpoint = Date.now();
    try {
      const r = await checkpoint(this.key);
      this.log(`pilot: checkpoint written, D = ${usdc7(BigInt(r.result as bigint) / BPS)} · stellar tx ${r.hash}`);
    } catch (err) {
      if (err instanceof ContractError && err.code === 413) return; // someone wrote one in the last 15 minutes
      if (err instanceof ContractError || err instanceof TxFailed) {
        this.log(`pilot: checkpoint refused: ${(err as Error).message.split("\n")[0]}`);
        return;
      }
      const msg = (err as Error).message;
      // A hub without checkpoint() (v2) answers "non-existent contract function"; anything else is retried later.
      if (/non-existent|MissingValue/.test(msg)) {
        this.noCheckpoints = true;
        this.log("pilot: this hub writes no checkpoints");
      } else {
        // Usually a busy RPC: try again in a minute rather than leave a gap in the graph's history.
        this.lastCheckpoint = Date.now() - CHECKPOINT_EVERY_MS + 60_000;
        const text = msg.split("\n")[0];
        if (this.quiet.ok("checkpoint", text)) this.log(`pilot: checkpoint: ${text}`);
      }
    }
  }

  async run(intervalMs = 10_000, stop = () => false): Promise<void> {
    while (!stop()) {
      await this.round();
      await sleep(intervalMs);
    }
  }

  /** A tick whose failure waits for the next one. */
  async round(): Promise<void> {
    try {
      await this.tick();
    } catch (err) {
      // Usually a busy public RPC ("preflight queue full").
      const text = (err as Error).message.split("\n")[0];
      if (this.quiet.ok("tick", text)) this.log(`pilot: ${text}`);
    }
  }
}

/** How often the Pilot looks for treasuries that started to use another network. */
const LOOK_FOR_GUESTS_MS = 60_000;

/**
 * The live treasury every round, and after it one of the desk's other
 * treasuries that use more networks, in turn. One loop, since one account
 * signs for all of them.
 */
export async function tendAll(key: Keypair, opts: Pick<PilotOptions, "log" | "graceSecs" | "onRead" | "assigned">, intervalMs: number): Promise<void> {
  const own = new Pilot(key, opts);
  const fleet = new Fleet();
  const guests = new Map<string, Pilot>();
  const quiet = new Quiet();
  let lookAt = 0;
  for (let turn = 0; ; turn++) {
    await own.round();
    if (Date.now() >= lookAt) {
      lookAt = Date.now() + LOOK_FOR_GUESTS_MS;
      await fleet.refresh().catch((err) => {
        const text = (err as Error).message.split("\n")[0];
        if (quiet.ok("treasuries", text)) opts.log?.(`pilot: looking for treasuries: ${text}`);
      });
    }
    const hubs = fleet.hubs.slice(1);
    if (hubs.length) {
      const hub = hubs[turn % hubs.length];
      let guest = guests.get(hub);
      if (!guest) guests.set(hub, (guest = new Pilot(key, { ...opts, hub, vaults: () => fleet.of(hub) })));
      await guest.round();
    }
    await sleep(intervalMs);
  }
}

/** A plain-words reason for a move, from the numbers alone. */
export function explain(st: HubState, from: number, to: number, q: Quote): string {
  const p = st.pockets[from];
  const r = st.pockets[to];
  const gap = (v: typeof p) => {
    if (v.e < v.lo_eff) return `${usdc7(v.lo_eff - v.e)} below its band`;
    if (v.hi_eff >= 0n && v.e > v.hi_eff) return `${usdc7(v.e - v.hi_eff)} above its band`;
    return "inside its band";
  };
  const owed = r.owed > 0n ? ` (a payout of ${usdc7(r.owed)} is inside its lead window)` : "";
  return `${p.name} was ${gap(p)}, ${r.name} ${gap(r)}${owed}; D drops by ${usdc7(q.gain / BPS)} weighted USDC, fee ≤ ${usdc7(q.fee)}, tip ${usdc7(q.tip, 4)}`;
}

/** Optional: one sentence from an LLM (see llm.ts). Without ORRERY_LLM_KEY nothing is called. */
export async function llmExplain(st: HubState, from: string, to: string, q: Quote): Promise<string | undefined> {
  const cfg = llmConfig();
  if (!cfg) return undefined;
  const pockets = st.pockets.map((p) => `${p.name}: e=${usdc7(p.e)} band=[${usdc7(p.lo_eff)}, ${p.hi_eff < 0n ? "∞" : usdc7(p.hi_eff)}]`).join("; ");
  try {
    const msg = await chat(
      cfg,
      {
        max_tokens: 600,
        messages: [
          { role: "system", content: "You explain treasury rebalancing moves in one plain sentence for a CFO. No hype." },
          { role: "user", content: `Pockets: ${pockets}. Move: ${usdc7(q.amount)} USDC from ${from} to ${to}, worst-case fee ${usdc7(q.fee)}. Why is this a good move?` },
        ],
      },
      15_000,
    );
    return msg.content?.trim() || undefined;
  } catch {
    return undefined;
  }
}
