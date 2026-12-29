// The relayer: carries Orrery's CCTP messages in both directions, for the live
// treasury and every treasury of the desk with vaults on other networks, puts
// those vaults up, and brings in money somebody put in from another network.
// Event driven: hub events on Stellar, and spoke logs and Circle's
// burns on each EVM chain, name the transactions that sent messages; Circle's
// attestation service (Iris) returns the messages; the relayer delivers each
// one to the only function that can take it.
//
// It holds no power. Anyone can run it, several can run at once (a message
// can only be delivered once), and a stopped relayer only delays money.

import fs from "node:fs";
import path from "node:path";
import { decodeEventLog, parseAbi, toEventSelector, type Hex } from "viem";
import { type PrivateKeyAccount } from "viem/accounts";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { STATE_DIR, chainByDomain, ensureStateDir, stellar, writeAtomic, type EvmChain } from "./config.ts";
import { KIND_REPORT, STELLAR_DOMAIN, evmFrom32, evmTo32, isForwarded, parseBurn, parseCommand, parseHeader, parseReceipt, usdc6, usdc7, bytes, type Burn, type Header } from "./cctp.ts";
import { evmAccount, nonceUsed, publicClient, spokeAbi, transmitterAbi, usdcBalance6, walletClient } from "./evm.ts";
import { Allowance, Fleet, NOBODY, affordable, isUp, putUp, type Spent, type Vault } from "./fleet.ts";
import { lookup, type Attested, type Lookup } from "./iris.ts";
import { settleInbound, state as hubState } from "./hub.ts";
import { ContractError, cursorLedger, events, invoke, latestLedger, oldestLedger, simulate, sv, usdcBalance, type ChainEvent } from "./stellar.ts";

/** A transaction Circle still knows no message of after this long sent none: dropped. */
const UNKNOWN_TTL_MS = 6 * 3600 * 1000;
/** The longest a job is kept, even while Circle is down or its messages stay pending. */
const JOB_TTL_MS = 7 * 86_400 * 1000;

/** Hub events whose transaction sent CCTP messages that need a relayer. */
const SENDS = new Set(["moved", "forwarded", "report_requested", "evacuated", "paid"]);

/** A payout to another chain (a CCTP payee) burns USDC there; one to a Stellar payee sends no message. */
const crossChain = (payee: unknown) => Array.isArray(payee) && payee[0] === "Cctp";

/** Circle's Forwarding Service mints a payout at its payee in seconds; after this long, any relayer may. */
export const FORWARD_GRACE_MS = 10 * 60 * 1000;

/**
 * What to do with an attested payout burn meant for Circle's Forwarding
 * Service: nothing once it is minted (or if the burn names a caller), wait
 * while Circle may still forward it, then mint it at the payee. The hub burns
 * payouts with no destination caller, so anyone may complete them.
 */
export function forwardAction(minted: boolean, ageMs: number, destinationCaller: string): "done" | "wait" | "mint" {
  if (minted || !/^0x0{64}$/.test(destinationCaller)) return "done";
  return ageMs < FORWARD_GRACE_MS ? "wait" : "mint";
}

/** How often to look for treasuries that started to use another network. */
const LOOK_MS = 20_000;
/** getEvents takes five filters of five contracts each. */
const FILTER = 5;
const GROUP = 25;
/** The least a treasury holds before the relayer pays to put its vault up: what the smallest move takes. */
const WORTH_A_VAULT = 1_000_000n;
/** What the relayer spends on treasuries that are not its own, in a day: vaults put up on one network, and messages carried for one treasury. */
const VAULTS_A_DAY = 10;
const CARRIED_A_DAY = 60;

/** deliver(): the message cannot be delivered yet, so its job stays. */
const WAIT = Symbol("wait");

/**
 * A transaction named by hand (npm run relay -- <tx>): a Stellar hash, 64
 * hex digits, or `<spoke>:0x<hash>` for one on a spoke's chain.
 */
export function byHand(arg: string, spokes: { name: string; chain: { domain: number } }[]): { domain: number; tx: string } {
  const wrong = new Error(`"${arg}" is not a transaction: give a Stellar hash (64 hex digits) or <spoke>:0x<hash>`);
  const m = /^(?:([a-z][a-z0-9]*):)?(0x)?([0-9a-fA-F]{64})$/.exec(arg.trim());
  if (!m) throw wrong;
  const [, name = "stellar", prefix, hex] = m;
  if (name === "stellar") {
    if (prefix) throw wrong;
    return { domain: STELLAR_DOMAIN, tx: hex.toLowerCase() };
  }
  const spoke = spokes.find((s) => s.name === name);
  if (!spoke) throw new Error(`no spoke named ${name}; the spokes are ${spokes.map((s) => s.name).join(", ")}`);
  if (!prefix) throw wrong;
  return { domain: spoke.chain.domain, tx: `0x${hex.toLowerCase()}` };
}

/**
 * The transactions among these hub events that sent a CCTP message. A move
 * into or out of a venue lands in its own transaction (`moved` and `landed`
 * with the same id), and a venue's evacuation has id 0: neither sends one.
 */
export function sendingTxs(evs: ChainEvent[]): Map<string, string> {
  const landedIn = new Set(evs.filter((e) => e.name === "landed").map((e) => `${e.txHash}:${String(e.topics[0])}`));
  const out = new Map<string, string>();
  for (const e of evs) {
    if (!SENDS.has(e.name)) continue;
    if (e.name === "moved" && landedIn.has(`${e.txHash}:${String(e.data.id)}`)) continue;
    if (e.name === "evacuated" && BigInt(e.data.id as bigint) === 0n) continue;
    if (e.name === "paid" && !crossChain(e.data.payee)) continue;
    if (!out.has(e.txHash)) out.set(e.txHash, e.name);
  }
  return out;
}

/**
 * Spoke logs whose transaction sent a CCTP message: a receipt (pushes,
 * reports and payments send one) or a recall's burn home. A payment within
 * the report interval logs `Payment` alone and needs nobody.
 */
const SPOKE_SENDS = new Set<string>([
  toEventSelector("Receipt(uint64,uint64,uint256,uint256,uint256)"),
  toEventSelector("Recalled(uint64,uint256,uint256)"),
]);

export const sendsMessage = (log: { topics: readonly (string | null)[] }) => SPOKE_SENDS.has(log.topics[0] ?? "");

/** What the relayer reads on a spoke's chain: the spoke's own logs above, and every burn of Circle's TokenMessenger. */
const WATCHED = parseAbi([
  "event Receipt(uint64 indexed seq, uint64 indexed id, uint256 balance, uint256 inMinTotal, uint256 outTotal)",
  "event Recalled(uint64 indexed id, uint256 amount, uint256 maxFee)",
  "event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)",
]);

/** The giver's own browser collects what they put in within seconds. After this long, the relayer does it for them. */
const GIFT_GRACE_MS = 60 * 1000;
/** Less than this is not worth a relayer's fee: 0.01 USDC, the least the site sends. */
const LEAST_GIFT6 = 10_000n;

/**
 * Whether a log is a burn that puts money in a treasury on Stellar: only the
 * contract it is for can collect it. A spoke's own burn is a recall, which its
 * `Recalled` log names already.
 */
export function isGift(log: { topics: readonly Hex[]; data: Hex }, spokes: string[]): boolean {
  try {
    const { eventName, args } = decodeEventLog({ abi: WATCHED, topics: log.topics as [Hex, ...Hex[]], data: log.data });
    return eventName === "DepositForBurn" && args.destinationDomain === STELLAR_DOMAIN && args.destinationCaller === args.mintRecipient
      && args.amount >= LEAST_GIFT6 && !spokes.includes(args.depositor.toLowerCase());
  } catch {
    return false;
  }
}

const MAX_LOG_SPAN = 2000n;
const MIN_LOG_SPAN = 50n;

/** An RPC's way of saying the block range was too wide. */
export function tooWide(err: unknown): boolean {
  // HTTP 413: the gateway found the answer too big, which a narrower range fixes too.
  if ((err as { status?: number })?.status === 413) return true;
  const text = `${(err as Error)?.message ?? ""} ${(err as { details?: string })?.details ?? ""}`;
  return /exceeds? (the )?(defined )?limit|block range|range (is )?too (large|wide)|too many (blocks|results)|query returned more than|max(imum)? (block )?range|(entity|payload|response) (is )?too large/i.test(text);
}

export interface Job {
  domain: number;
  tx: string;
  seen: number;
  next: number;
  tries: number;
  why: string;
  /** Circle has listed a message of this transaction (pending or attested). */
  known?: boolean;
  /** Circle answered the last lookup (an outage is not an answer). */
  answered?: boolean;
  /** Lookups in a row that Circle did not answer. */
  errors?: number;
}

/**
 * Whether to give up on a job. Attestations take minutes, at most about half
 * an hour on slow chains, so a transaction Circle still does not know after
 * 6 h sent no message. A known message, or an attestation service that does
 * not answer, is waited for up to 7 days: dropping it would leave a flight
 * for a manual relay.
 */
export function dropJob(job: Job, now: number): boolean {
  const age = now - job.seen;
  return age > JOB_TTL_MS || (age > UNKNOWN_TTL_MS && !job.known && job.answered === true);
}

interface Saved {
  /** One per group of treasuries whose events are read together, the live one's first. */
  cursors: string[];
  /** Treasuries whose events have been read from their first network on. */
  hubs: string[];
  spent: Spent;
  blocks: Record<string, string>;
  jobs: Job[];
  done: string[];
}

export type Logger = (line: string) => void;

/**
 * Lets a repeated failure through once per `everyMs`, and whenever its text
 * changes, so a flaky public RPC does not flood the log with retries.
 */
export class Quiet {
  private last = new Map<string, { text: string; at: number }>();
  constructor(private readonly everyMs = 10 * 60_000) {}

  /** Whether to log `text`, a failure of `what`, now. */
  ok(what: string, text: string, now = Date.now()): boolean {
    const prev = this.last.get(what);
    if (prev && prev.text === text && now - prev.at < this.everyMs) return false;
    this.last.set(what, { text, at: now });
    return true;
  }
}

export interface RelayerOptions {
  stellarKey: Keypair;
  /** The first group includes the live treasury. Report successful Stellar reads only. */
  onRead?: () => void;
  evm?: PrivateKeyAccount;
  log?: Logger;
  /** Where to start when there is no saved cursor: this many ledgers back. */
  lookbackLedgers?: number;
  /** Where cursors and pending jobs are kept; "" keeps them in memory only. */
  stateFile?: string;
  /** Carry the live treasury's messages only, not those of the desk's other treasuries. */
  alone?: boolean;
  /** Called after a message of the live treasury is delivered on a spoke's chain (`flight` names the push it completed). */
  delivered?: (spoke: string, tx: string, flight?: bigint) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const short = (h: string) => `${h.slice(0, 10)}…`;

export class Relayer {
  private readonly fleet: Fleet;
  private readonly allowance: Allowance;
  /** Networks whose logs are being read. */
  private readonly watched = new Set<string>();
  /** Vaults not known to be up yet, and when to look again. */
  private readonly missing = new Map<Vault, number>();
  private lookAt = 0;
  private readonly evm: PrivateKeyAccount | undefined;
  private readonly log: Logger;
  private readonly file: string;
  private saved: Saved;
  private running = false;
  /** When this relayer last delivered a REPORT to each spoke. */
  private reported = new Map<string, number>();
  /** Where to read a group's events from when there is no cursor to follow (see resume). */
  private readonly restart = new Map<number, number>();
  private readonly quiet = new Quiet();

  /** A failure that a retry handles: logged once per ten minutes while it repeats. */
  private failed(what: string, err: unknown, suffix = ""): void {
    const text = (err as Error).message.split("\n")[0];
    if (this.quiet.ok(what, text)) this.log(`relayer: ${what}: ${text}${suffix}`);
  }

  constructor(private readonly opts: RelayerOptions) {
    this.fleet = new Fleet(undefined, opts.alone ? NOBODY : undefined);
    this.evm = opts.evm ?? evmAccount();
    this.log = opts.log ?? ((l) => console.log(l));
    ensureStateDir();
    this.file = opts.stateFile ?? path.join(STATE_DIR, "relayer.json");
    this.saved = { cursors: [], hubs: [], spent: { day: 0 }, blocks: {}, jobs: [], done: [] };
    try {
      if (fs.existsSync(this.file)) {
        const { stellarCursor, ...saved } = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<Saved> & { stellarCursor?: string };
        Object.assign(this.saved, saved);
        // A file from when it served one treasury.
        if (stellarCursor && !this.saved.cursors.length) this.saved.cursors = [stellarCursor];
      }
    } catch {}
    this.allowance = new Allowance(this.saved.spent);
  }

  private save(): void {
    this.saved.done = this.saved.done.slice(-500);
    if (this.file) writeAtomic(this.file, JSON.stringify(this.saved, null, 2));
  }

  /** Ask the relayer to carry the messages of one transaction, now or after `delayMs`. */
  watch(domain: number, tx: string, why: string, delayMs = 0): void {
    const key = `${domain}:${tx}`;
    if (this.saved.done.includes(key) || this.saved.jobs.some((j) => j.domain === domain && j.tx === tx)) return;
    this.saved.jobs.push({ domain, tx, seen: Date.now(), next: Date.now() + delayMs, tries: 0, why });
    this.save();
  }

  async start(): Promise<void> {
    this.running = true;
    if (!this.evm) this.log("relayer: no EVM_KEY_FILE, so messages to spoke chains wait for another relayer");
    // Know every treasury before the first read: a cursor moves past the events of one it does not know.
    while (this.running && !(await this.look())) await sleep(5000);
    await Promise.all([this.stellarLoop(), this.jobLoop()]);
  }

  /** Find treasuries and networks that are new, and start watching them. False when testnet did not answer. */
  private async look(): Promise<boolean> {
    if (Date.now() < this.lookAt) return true;
    this.lookAt = Date.now() + LOOK_MS;
    try {
      const fresh = await this.fleet.refresh();
      for (const v of fresh) if (v.hub !== this.fleet.home) this.missing.set(v, 0);
      for (const { chain } of this.fleet.vaults) {
        if (this.watched.has(chain.name)) continue;
        this.watched.add(chain.name);
        void this.evmLoop(chain);
      }
      return true;
    } catch (err) {
      this.lookAt = 0;
      this.failed("looking for treasuries", err);
      return false;
    }
  }

  /**
   * Put up the vaults that treasuries registered and nobody has put up yet,
   * so the first move there does not wait for it. An empty treasury has
   * nothing to move, and the project's gas is not for whoever opens many.
   */
  private async putUpMissing(): Promise<void> {
    for (const [v, next] of this.missing) {
      if (Date.now() < next) continue;
      this.missing.set(v, Date.now() + LOOK_MS);
      try {
        if (!(await isUp(v))) {
          if (!this.evm || (await usdcBalance(v.hub)) < WORTH_A_VAULT) continue;
          await this.vaultFor(v, this.evm);
        }
        this.missing.delete(v);
      } catch (err) {
        this.failed(`the vault of ${label(v)}`, err, "; retrying");
      }
    }
  }

  /** Put one vault up, within the day's allowance and only while there is gas left for messages. */
  private async vaultFor(v: Vault, account: PrivateKeyAccount): Promise<void> {
    if (!(await affordable(v.chain, account.address))) throw new Error(`not enough gas left on ${v.chain.name}`);
    const kind = `vaults on ${v.chain.name}`;
    if (!this.allowance.left(kind, VAULTS_A_DAY)) throw new Error(`${VAULTS_A_DAY} vaults put up on ${v.chain.name} today; the next ones wait for tomorrow`);
    const tx = await putUp(v, account);
    if (!tx) return; // somebody else was first
    this.allowance.count(kind);
    this.save();
    this.log(`relayer: put up the vault of ${label(v)} at ${v.address} · ${v.chain.name} tx ${tx}`);
  }

  /** Whether the relayer may still spend gas on this treasury today. Its own has no limit. */
  private mayCarry(hub: string): boolean {
    if (hub === this.fleet.home || this.allowance.left(hub, CARRIED_A_DAY)) return true;
    this.failed(`messages of ${short(hub)}`, new Error(`${CARRIED_A_DAY} carried today; the rest wait for tomorrow or another relayer`));
    return false;
  }

  stop(): void {
    this.running = false;
  }

  // --------------------------------------------------------------------
  // Sources
  // --------------------------------------------------------------------

  private async stellarLoop(): Promise<void> {
    const failures = new Map<number, number>();
    while (this.running) {
      let full = false;
      await this.look();
      await this.catchUp();
      // In the order they were found, which a restart keeps: a treasury that changed groups could miss events.
      const { home } = this.fleet;
      const hubs = [home, ...(this.opts.alone ? [] : this.saved.hubs.filter((h) => h !== home))];
      for (let at = 0, group = 0; at < hubs.length; at += GROUP, group++) {
        try {
          const cursor = this.saved.cursors[group];
          const from = cursor ? { cursor } : { startLedger: this.restart.get(group) ?? (await this.lookback()) };
          const page = await this.hubEvents(hubs.slice(at, at + GROUP), from);
          if (group === 0) this.opts.onRead?.();
          this.saved.cursors[group] = page.cursor;
          this.restart.delete(group);
          this.save();
          failures.delete(group);
          full ||= page.events.length === 200;
        } catch (err) {
          this.failed("stellar events", err);
          const n = (failures.get(group) ?? 0) + 1;
          failures.set(group, n);
          if (n % 3 === 0) await this.resume(group);
        }
      }
      if (!full) await sleep(3000);
    }
  }

  private lookback = async () => Math.max(1, (await latestLedger()) - (this.opts.lookbackLedgers ?? 720));

  /** One page of these treasuries' events; the transactions that sent a message become jobs. */
  private async hubEvents(hubs: string[], from: Parameters<typeof events>[1]) {
    const more = [];
    for (let i = FILTER; i < hubs.length; i += FILTER) more.push({ type: "contract" as const, contractIds: hubs.slice(i, i + FILTER) });
    const page = await events(hubs.slice(0, FILTER), from, 200, more);
    for (const [tx, name] of sendingTxs(page.events)) this.watch(STELLAR_DOMAIN, tx, `hub ${name}`);
    return page;
  }

  /** A treasury found just now may have moved money before its group's cursor: read its last hour once. */
  private async catchUp(): Promise<void> {
    for (const hub of this.fleet.hubs.slice(1)) {
      if (this.saved.hubs.includes(hub)) continue;
      try {
        await this.hubEvents([hub], { startLedger: await this.lookback() });
        this.saved.hubs.push(hub);
        this.log(`relayer: serving ${hub} on ${this.fleet.of(hub).map((v) => v.chain.name).join(", ")}`);
      } catch (err) {
        this.failed("stellar events", err);
      }
    }
  }

  /**
   * RPC refuses, on every call, a cursor older than the ledgers it keeps
   * (about 7 days). A relayer stopped that long reads again from the oldest
   * ledger RPC has, and says which ledgers it never saw.
   */
  private async resume(group: number): Promise<void> {
    try {
      const oldest = await oldestLedger();
      const cursor = this.saved.cursors[group];
      const at = cursor ? cursorLedger(cursor) : this.restart.get(group);
      if (at === undefined || at >= oldest) return;
      // The window moves one ledger every 5 s; start a little inside it.
      const from = oldest + 10;
      this.restart.set(group, from);
      this.saved.cursors[group] = "";
      this.save();
      if (cursor) this.log(`relayer: RPC no longer keeps ledger ${at}, where this relayer stopped; reading again from ledger ${from}. A hub transaction in between is not watched: carry it with npm run relay -- <tx>`);
    } catch {}
  }

  /**
   * Carry the messages of these transactions, then return how many still
   * wait for Circle and how many carry no CCTP message Circle knows of: the
   * manual relay, for a transaction no relayer saw. A message already
   * delivered is left as it is.
   */
  async carry(txs: { domain: number; tx: string }[], limitMs = 15 * 60_000): Promise<{ waiting: number; unknown: number }> {
    await this.fleet.refresh().catch((err) => this.failed("looking for treasuries", err));
    for (const t of txs) this.watch(t.domain, t.tx, "by hand");
    this.running = true;
    const loop = this.jobLoop();
    const end = Date.now() + limitMs;
    let unknown = 0;
    while (this.saved.jobs.length && Date.now() < end) {
      await sleep(1000);
      // Circle lists a message within seconds of its transaction: a hash it
      // still does not know after two minutes is a wrong one, or sent nothing.
      for (const j of this.saved.jobs.filter((j) => j.answered && !j.known && Date.now() - j.seen > 120_000)) {
        this.saved.jobs = this.saved.jobs.filter((x) => x !== j);
        this.log(`relayer: Circle knows no CCTP message in ${j.tx}`);
        unknown++;
      }
    }
    this.running = false;
    await loop;
    return { waiting: this.saved.jobs.length, unknown };
  }

  /** Every vault on one network, and every burn there that is for a treasury. */
  private async evmLoop(chain: EvmChain): Promise<void> {
    const { name } = chain;
    const client = publicClient(chain);
    // Public RPCs cap eth_getLogs ranges, and some lower the cap without notice:
    // halve the window when refused, and widen it again after a run of successes.
    let span = MAX_LOG_SPAN;
    let fine = 0;
    while (this.running) {
      try {
        // Stay a few blocks behind the head: public RPCs balance requests over
        // nodes that may lag, and a lagging node returns no logs for blocks it
        // has not seen yet, which would move the cursor past them.
        const head = await client.getBlockNumber();
        const latest = head > 5n ? head - 5n : head;
        const saved = this.saved.blocks[name];
        const spokes = this.fleet.vaults.filter((v) => v.chain === chain).map((v) => v.address.toLowerCase() as Hex);
        let from = saved ? BigInt(saved) + 1n : latest > 5000n ? latest - 5000n : 0n;
        while (from <= latest) {
          const to = from + span - 1n < latest ? from + span - 1n : latest;
          let logs;
          try {
            logs = await client.getLogs({ address: [...spokes, chain.tokenMessenger], events: WATCHED, fromBlock: from, toBlock: to });
          } catch (err) {
            if (!tooWide(err) || span <= MIN_LOG_SPAN) throw err;
            span = span / 2n > MIN_LOG_SPAN ? span / 2n : MIN_LOG_SPAN;
            fine = 0;
            this.log(`relayer: ${name} refuses wide log queries; now ${span} blocks at a time`);
            continue;
          }
          if (++fine >= 20 && span < MAX_LOG_SPAN) {
            span = span * 2n < MAX_LOG_SPAN ? span * 2n : MAX_LOG_SPAN;
            fine = 0;
          }
          for (const l of logs) {
            if (!l.transactionHash) continue;
            if (sendsMessage(l)) this.watch(chain.domain, l.transactionHash, `${name} spoke`);
            else if (isGift(l, spokes)) this.watch(chain.domain, l.transactionHash, `put in from ${name}`, GIFT_GRACE_MS);
          }
          this.saved.blocks[name] = to.toString();
          from = to + 1n;
        }
        this.save();
      } catch (err) {
        this.failed(`${name} logs`, err);
      }
      await sleep(chain.slaSecs > 600 ? 15_000 : 4000);
    }
  }

  // --------------------------------------------------------------------
  // Delivery
  // --------------------------------------------------------------------

  private async jobLoop(): Promise<void> {
    while (this.running) {
      const now = Date.now();
      // Here, between deliveries: both spend from one account, whose transactions go one at a time.
      await this.putUpMissing();
      for (const job of [...this.saved.jobs]) {
        if (job.next > now) continue;
        if (dropJob(job, now)) {
          this.saved.jobs = this.saved.jobs.filter((j) => j !== job);
          this.log(`relayer: ${short(job.tx)} (${job.why}): ${job.known ? "not attested after 7 days" : "no CCTP message"}; dropped`);
          this.save();
          continue;
        }
        let found: Lookup;
        try {
          found = await lookup(job.domain, job.tx);
        } catch (err) {
          // Circle is down or slow: back off up to 5 minutes, and keep the job.
          job.answered = false;
          job.errors = (job.errors ?? 0) + 1;
          job.next = Date.now() + Math.min(300_000, 5000 * job.errors);
          this.failed(`${short(job.tx)} (${job.why})`, err, "; retrying");
          this.save();
          continue;
        }
        job.answered = true;
        job.errors = 0;
        job.known ||= found.state !== "unknown";
        try {
          if (found.state !== "attested") {
            job.tries++;
            job.next = Date.now() + Math.min(30_000, 2000 + job.tries * 1000);
            continue;
          }
          let waiting = false;
          for (const m of found.messages) if ((await this.deliver(m, job.seen)) === WAIT) waiting = true;
          if (waiting) {
            job.next = Date.now() + 60_000;
          } else {
            this.saved.jobs = this.saved.jobs.filter((j) => j !== job);
            this.saved.done.push(`${job.domain}:${job.tx}`);
          }
        } catch (err) {
          job.tries++;
          job.next = Date.now() + Math.min(60_000, 5000 * job.tries);
          this.failed(`${short(job.tx)} (${job.why})`, err, "; retrying");
        }
        this.save();
      }
      await sleep(1500);
    }
  }

  /** Deliver one attested message. Returns the delivery tx hash, if any. */
  private async deliver(m: Attested, seen = Date.now()): Promise<string | undefined | typeof WAIT> {
    const h = parseHeader(m.message);
    if (h.sourceDomain === STELLAR_DOMAIN) return this.toSpoke(m, seen);
    if (h.destinationDomain === STELLAR_DOMAIN) return this.toHub(m);
    return undefined;
  }

  private async toSpoke(m: Attested, seen: number): Promise<string | undefined | typeof WAIT> {
    const h = parseHeader(m.message);
    const chain = chainByDomain(h.destinationDomain);
    if (!chain) return undefined;
    const sender = this.fleet.byHub32(h.sender);
    const command = sender !== undefined;
    const burn = command ? undefined : parseBurn(m.message);
    if (burn && isForwarded(burn)) return this.payout(chain, m, h, burn, seen);
    const vault = this.fleet.vaults.find((v) => v.chain.domain === h.destinationDomain && (command ? v.hub === sender : evmTo32(v.address) === burn?.mintRecipient));
    if (!vault) return undefined;
    if (await nonceUsed(chain, h.nonce as Hex)) return undefined;
    const report = command && parseCommand(h.body)?.kind === KIND_REPORT;
    if (report && !(await this.reportWanted(vault))) return undefined;
    if (!this.evm) {
      this.log(`relayer: ${this.called(vault)} message ${short(h.nonce)} is attested; no EVM key to deliver it`);
      return undefined;
    }
    if (!this.mayCarry(vault.hub)) return WAIT;
    if (vault.hub !== this.fleet.home && !(await isUp(vault))) await this.vaultFor(vault, this.evm);
    const wallet = walletClient(chain, this.evm);
    const args = [m.message, m.attestation] as const;
    const hash = command
      ? await wallet.writeContract({ address: chain.messageTransmitter, abi: transmitterAbi, functionName: "receiveMessage", args, chain: wallet.chain, account: this.evm })
      : await wallet.writeContract({ address: vault.address, abi: spokeAbi, functionName: "completeInbound", args, chain: wallet.chain, account: this.evm });
    if (vault.hub !== this.fleet.home) this.allowance.count(vault.hub);
    const receipt = await publicClient(chain).waitForTransactionReceipt({ hash, pollingInterval: 1000, timeout: 180_000 });
    if (receipt.status !== "success") {
      if (await nonceUsed(chain, h.nonce as Hex)) return undefined; // another relayer was first
      throw new Error(`${chain.name} tx ${hash} reverted`);
    }
    // Only a delivered report counts as on its way: one that failed is retried at once.
    if (report) this.reported.set(vault.address, Date.now());
    const what = command ? describeCommand(h.body) : `push #${burn?.hookId} of ${usdc6(burn?.amount6 ?? 0n)} USDC completed`;
    this.log(`relayer: ${this.called(vault)} ← ${what} · ${chain.name} tx ${hash}`);
    if (vault.hub === this.fleet.home) this.opts.delivered?.(vault.name, hash, burn?.hookId);
    return hash;
  }

  /** A vault in a log line: the live treasury's by its network, any other with its treasury. */
  private called = (v: Vault) => (v.hub === this.fleet.home ? v.name : label(v));

  /**
   * A payout to another chain, burned for Circle's Forwarding Service, which
   * mints it at the payee within seconds. If Circle has not minted it
   * FORWARD_GRACE_MS after the payout, this relayer does: the payee receives
   * the same amount, less the same fee, and the payout is not stuck behind
   * one service.
   */
  private async payout(chain: EvmChain, m: Attested, h: Header, burn: Burn, seen: number): Promise<string | undefined | typeof WAIT> {
    const action = forwardAction(await nonceUsed(chain, h.nonce as Hex), Date.now() - seen, h.destinationCaller);
    if (action === "done") return undefined;
    if (action === "wait") return WAIT;
    const payee = `${evmFrom32(burn.mintRecipient)} on ${chain.name}`;
    if (!this.evm) {
      this.log(`relayer: payout of ${usdc6(burn.amount6)} USDC to ${payee} is not forwarded yet; no EVM key to mint it`);
      return undefined;
    }
    const payer = this.fleet.byHub32(burn.messageSender);
    if (payer && !this.mayCarry(payer)) return WAIT;
    const wallet = walletClient(chain, this.evm);
    const hash = await wallet.writeContract({ address: chain.messageTransmitter, abi: transmitterAbi, functionName: "receiveMessage", args: [m.message, m.attestation], chain: wallet.chain, account: this.evm });
    if (payer && payer !== this.fleet.home) this.allowance.count(payer);
    const receipt = await publicClient(chain).waitForTransactionReceipt({ hash, pollingInterval: 1000, timeout: 180_000 });
    if (receipt.status !== "success") {
      if (await nonceUsed(chain, h.nonce as Hex)) return undefined; // Circle was first after all
      throw new Error(`${chain.name} tx ${hash} reverted`);
    }
    this.log(`relayer: payout of ${usdc6(burn.amount6)} USDC to ${payee} was not forwarded by Circle in ${FORWARD_GRACE_MS / 60_000} min; minted it · ${chain.name} tx ${hash}`);
    return hash;
  }

  /**
   * Whether a REPORT is worth this relayer's gas: the spoke holds money the
   * hub has not counted, and no report to it from this relayer is still on
   * its way (one per rail SLA). Anyone may call request_report once a
   * minute, so without this a griefer could spend the relayer's gas at no
   * cost to themselves. Skipping is safe: the message stays valid, and any
   * relayer may still deliver it.
   */
  private async reportWanted(v: Vault): Promise<boolean> {
    const { chain, address } = v;
    const name = this.called(v);
    if (Date.now() - (this.reported.get(address) ?? 0) < chain.slaSecs * 1000) {
      this.log(`relayer: ${name} REPORT skipped: one is already on its way`);
      return false;
    }
    const [st, onChain] = await Promise.all([hubState(v.hub), usdcBalance6(chain, address)]);
    const counted = st.pockets.find((p) => p.name === v.name)?.book.bal;
    if (counted !== undefined && onChain * 10n === counted) {
      this.log(`relayer: ${name} REPORT skipped: the hub already counts all ${usdc6(onChain)} USDC it holds`);
      return false;
    }
    return true;
  }

  private async toHub(m: Attested): Promise<string | undefined> {
    const h = parseHeader(m.message);
    const used = () => simulate<boolean>(stellar.messageTransmitter, "is_nonce_used", [sv.bytes(bytes(h.nonce))]);
    if (await used()) return undefined;
    try {
      return await this.landOnStellar(m, h);
    } catch (err) {
      if (await used()) return undefined; // another relayer was first
      throw err;
    }
  }

  private async landOnStellar(m: Attested, h: Header): Promise<string | undefined> {
    const from = chainByDomain(h.sourceDomain)?.name ?? `domain ${h.sourceDomain}`;
    const reported = this.fleet.byHub32(h.recipient);
    const receipt = reported ? parseReceipt(h.body) : undefined;
    if (receipt) {
      const r = await invoke(this.opts.stellarKey, stellar.messageTransmitter, "receive_message", [
        sv.address(this.opts.stellarKey.publicKey()),
        sv.bytes(bytes(m.message)),
        sv.bytes(bytes(m.attestation)),
      ]);
      const names = receipt.id ? `for flight #${receipt.id}` : "(report)";
      this.log(`relayer: ${this.hubName(reported)} ← ${from} receipt seq ${receipt.seq} ${names}, balance ${usdc6(receipt.bal6)} USDC · stellar tx ${r.hash}`);
      return r.hash;
    }
    const burn = parseBurn(m.message);
    if (!burn) return undefined;
    const recalled = this.fleet.vaults.some((v) => v.chain.domain === h.sourceDomain && evmTo32(v.address) === burn.messageSender);
    const put = recalled ? undefined : await this.putIn(m, burn, from);
    const hub = this.fleet.byHub32(burn.mintRecipient);
    if (put || !hub) return put;
    // The hub this relayer was started for, even if deployments.json has moved on to a new one.
    const r = await settleInbound(this.opts.stellarKey, bytes(m.message), bytes(m.attestation), hub);
    this.log(`relayer: ${this.hubName(hub)} ← ${from} burn of ${usdc6(burn.amount6)} USDC${burn.hookId ? ` for flight #${burn.hookId}` : ""} settled · stellar tx ${r.hash}`);
    return r.hash;
  }

  private hubName = (hub?: string) => (hub && hub !== this.fleet.home ? short(hub) : "hub");

  /** Money someone put in from another network, collected through the desk, which writes down their name. Undefined for a contract that is no treasury of the desk. */
  private async putIn(m: Attested, burn: Burn, from: string): Promise<string | undefined> {
    const { configured, settle } = await import("./desk.ts");
    if (!configured()) return undefined;
    const treasury = StrKey.encodeContract(bytes(burn.mintRecipient));
    try {
      const r = await settle(this.opts.stellarKey, treasury, bytes(m.message), bytes(m.attestation));
      this.log(`relayer: ${treasury} ← ${usdc7(r.result)} USDC put in from ${from} · stellar tx ${r.hash}`);
      return r.hash;
    } catch (err) {
      if (err instanceof ContractError && err.code === 601) return undefined;
      throw err;
    }
  }
}

const label = (v: Vault) => `${short(v.hub)} on ${v.chain.name}`;

function describeCommand(body: Uint8Array): string {
  const c = parseCommand(body);
  if (!c) return "message";
  if (c.kind === 1) return `RECALL #${c.id} of ${usdc6(c.amount6)} USDC executed`;
  if (c.kind === 2) return "REPORT answered";
  return `command ${c.kind}`;
}

/** Run until stopped (`npm run relay`). */
export { sleep };
