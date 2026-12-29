// The desk: open a treasury, put money in, plan payouts and pay what is due.

import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { Address, StrKey } from "@stellar/stellar-sdk";
import { evmPayee } from "./business.ts";
import { chainByDomain, explorerTx, hubId, loadDeployments, saveDeployments, stellar } from "./config.ts";
import { evmFrom32, hex, parseUsdc, plainUsdc, usdc7 } from "./cctp.ts";
import { buildWasm, create } from "./deploy.ts";
import { decodeState, enc as hub, payee, state, type HubState, type Obligation, type Payee } from "./hub.ts";
import { ownerSigner } from "./passkey.ts";
import type { Assignment } from "./personal/assignments.ts";
import { Quiet, sleep, type Logger } from "./relayer.ts";
import { buyUsdc, invoke, localKey, native, ownerKey, server, simulate, sv, usdcBalance, xdr, type Keypair, type Signer } from "./stellar.ts";

export type Party = Payee;

export interface Card {
  name: string;
  about: string;
  kind: string;
  goal: bigint;
}

export interface Payout {
  label: string;
  payee: Party;
  amount: bigint;
  max_fee: bigint;
  due: bigint;
  every: bigint;
  count: number;
}

export interface Giver {
  who: Party;
  name: string;
  total: bigint;
  at: bigint;
}

export interface Givers {
  list: Giver[];
  others: bigint;
}

export interface Page {
  state: HubState;
  card: Card;
  givers: Givers;
  labels: Map<bigint, string>;
}

export const configured = () => process.env.ORRERY_DESK ?? loadDeployments().desk?.contractId;

function deskId(): string {
  const id = configured();
  if (!id) throw new Error("no desk deployed: run `npm run desk -- deploy` or set ORRERY_DESK");
  return id;
}

export const enc = {
  card: (c: Card) => sv.struct({ name: sv.str(c.name), about: sv.str(c.about), kind: sv.sym(c.kind), goal: sv.i128(c.goal) }),
  party: hub.payee,
  payout: (p: Payout) =>
    sv.struct({
      label: sv.str(p.label),
      payee: hub.payee(p.payee),
      amount: sv.i128(p.amount),
      max_fee: sv.i128(p.max_fee),
      due: sv.u64(p.due),
      every: sv.u64(p.every),
      count: sv.u32(p.count),
    }),
};

// A name in a burn's hook can end halfway through a UTF-8 character.
const text = (v: string | Uint8Array) => (typeof v === "string" ? v : Buffer.from(v).toString("utf8"));
type Raw = Record<string, any>;

export function decodePage(r: Raw): Page {
  const { card, givers } = r;
  return {
    state: decodeState(r.state),
    card: { name: text(card.name), about: text(card.about), kind: String(card.kind), goal: BigInt(card.goal) },
    givers: {
      list: givers.list.map((g: Raw) => ({ who: payee(g.who), name: text(g.name), total: BigInt(g.total), at: BigInt(g.at) })),
      others: BigInt(givers.others),
    },
    labels: new Map(Object.entries(r.labels as Raw).map(([id, label]) => [BigInt(id), text(label)])),
  };
}

// With ownerSigner() the passkey account authorizes the call and the source pays the fee.
const who = (s: Signer) => sv.address("source" in s ? s.auth[0]?.address ?? s.source.publicKey() : s.publicKey());
const idsArg = (ids: bigint[]) => xdr.ScVal.scvVec(ids.map(sv.u64));

export const open = (owner: Signer, card: Card, salt: Uint8Array = randomBytes(32)) =>
  invoke<string>(owner, deskId(), "open", [who(owner), sv.bytes(salt), enc.card(card)]);
export const describe = (owner: Signer, treasury: string, card: Card) =>
  invoke<void>(owner, deskId(), "describe", [sv.address(treasury), enc.card(card)]);
export const putIn = (from: Signer, treasury: string, amount: bigint, name = "") =>
  invoke<void>(from, deskId(), "put_in", [who(from), sv.address(treasury), sv.i128(amount), sv.str(name)]);
export const unname = (owner: Signer, treasury: string, giver: Party) =>
  invoke<void>(owner, deskId(), "unname", [sv.address(treasury), enc.party(giver)]);
export const settle = (kp: Signer, treasury: string, message: Uint8Array, attestation: Uint8Array) =>
  invoke<bigint>(kp, deskId(), "settle", [sv.address(treasury), sv.bytes(message), sv.bytes(attestation)]);
export const plan = (owner: Signer, treasury: string, payouts: Payout[]) =>
  invoke<bigint[]>(owner, deskId(), "plan", [sv.address(treasury), xdr.ScVal.scvVec(payouts.map(enc.payout))]);
export const pay = (kp: Signer, treasury: string, ids: bigint[], id = deskId(), beforeSend?: () => void) =>
  invoke<bigint[]>(kp, id, "pay", [sv.address(treasury), idsArg(ids)], beforeSend);
export const label = (owner: Signer, treasury: string, id: bigint, value: string) =>
  invoke<void>(owner, deskId(), "label", [sv.address(treasury), sv.u64(id), sv.str(value)]);

export async function page(treasury: string): Promise<Page> {
  return decodePage(await simulate<Raw>(deskId(), "page", [sv.address(treasury)]));
}

export async function labels(treasury: string, ids: bigint[]): Promise<string[]> {
  return (await simulate<(string | Uint8Array)[]>(deskId(), "labels", [sv.address(treasury), idsArg(ids)])).map(text);
}

export const treasuries = (from: number, limit: number, id = deskId()) => simulate<string[]>(id, "treasuries", [sv.u32(from), sv.u32(limit)]);
export const count = () => simulate<number>(deskId(), "count", []);

// ----------------------------------------------------------------------
// Deployment
// ----------------------------------------------------------------------

const CLUB: Card = { name: "Comet Club", about: "An example community on seven networks. Dues come in, stipends and prizes go out.", kind: "cash", goal: 0n };

export async function deployDesk(deployer: Keypair, record: boolean, log: Logger = console.log, hub = loadDeployments().hub): Promise<string> {
  if (!hub) throw new Error("no hub in deployments.json");
  const known = xdr.ScVal.scvVec([xdr.ScVal.scvVec([sv.address(hub.contractId), enc.card(CLUB)])]);
  const c = await create(
    deployer,
    buildWasm("desk", log),
    [sv.bytes(Buffer.from(hub.wasmHash, "hex")), sv.address(stellar.usdc), sv.address(stellar.messageTransmitter), sv.address(stellar.tokenMessengerMinter), known],
    "desk",
    log,
  );
  log(`desk ${c.id} · ${explorerTx("stellar", c.hash)}`);
  if (record) {
    const d = loadDeployments();
    if (d.hub?.contractId !== hub.contractId || d.hub.wasmHash !== hub.wasmHash) throw new Error("the hub changed during deployment");
    d.desk = { contractId: c.id, wasmHash: c.wasmHash, hubWasmHash: hub.wasmHash, deployTx: c.hash, ledger: c.ledger, deployedAt: new Date().toISOString() };
    saveDeployments(d);
  }
  return c.id;
}

/**
 * Open the live treasury again, at a new address with the same owner and the
 * desk's same hub code, and retire the one in deployments.json to `history`.
 * For when its spokes must be replaced: a spoke cannot be unregistered. The
 * desk stays, so no other treasury is touched. Then `npm run deploy` puts up
 * spokes and a venue, and `npm run migrate` moves the money over.
 */
export async function reopen(log: Logger = console.log): Promise<string> {
  const { hub: old, desk } = loadDeployments();
  if (!old || !desk || old.wasmHash !== desk.hubWasmHash) throw new Error("the desk opens another hub than the live one: npm run deploy -- --fresh");
  if (hubId() !== old.contractId) throw new Error("unset ORRERY_HUB: this retires the hub in deployments.json");
  const r = await open(await ownerSigner(), CLUB);
  const d = loadDeployments();
  (d.history ??= []).push({ hub: d.hub, spokes: d.spokes, venues: d.venues, evidence: d.evidence, retiredAt: new Date().toISOString() });
  d.hub = { contractId: r.result, wasmHash: desk.hubWasmHash, owner: old.owner, deployTx: r.hash, ledger: r.ledger, deployedAt: new Date().toISOString() };
  d.spokes = {};
  d.venues = {};
  d.evidence = {};
  saveDeployments(d);
  log(`${JSON.stringify(CLUB.name)} is now ${r.result} · ${explorerTx("stellar", r.hash)}`);
  return r.result;
}

// ----------------------------------------------------------------------
// A plan file
// ----------------------------------------------------------------------

function duration(value: unknown): bigint {
  const m = typeof value === "string" && /^(\d+)([mhd])$/.exec(value);
  if (!m) throw new Error('expected a duration like "2m", "2h" or "3d"');
  return BigInt(m[1]) * (m[2] === "d" ? 86400n : m[2] === "h" ? 3600n : 60n);
}

function dueAt(due: unknown, now: bigint): bigint {
  if (due === undefined || due === "now") return 0n;
  if (typeof due === "string") {
    if (/^\+[1-9]\d*[mhd]$/.test(due)) {
      const at = now + duration(due.slice(1));
      if (at < 2n ** 64n) return at;
    }
    // Date.parse also accepts "2" and rolls February 30 into March.
    const iso = /^(\d{4}-\d\d-\d\d)(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))?$/.exec(due);
    const ms = Date.parse(due);
    if (iso && ms >= 1000 && new Date(iso[1]).toISOString().startsWith(iso[1])) return BigInt(Math.floor(ms / 1000));
  }
  throw new Error('due must be "now", a delay like "+2h", or an ISO date (include a time zone with a time)');
}

/** Parse the whole list before asking the owner to sign. A missing date means as soon as notice allows. */
export function parsePlan(lines: unknown, now = BigInt(Math.floor(Date.now() / 1000))): Payout[] {
  if (!Array.isArray(lines) || !lines.length || lines.length > 16) throw new Error("a plan is a JSON array of 1 to 16 payouts");
  return lines.map((line, i) => {
    try {
      if (!line || typeof line !== "object" || Array.isArray(line)) throw new Error("expected {label, to, amount, due?, every?, count?}");
      const extra = Object.keys(line).find((k) => !["label", "to", "amount", "due", "every", "count"].includes(k));
      if (extra !== undefined) throw new Error(`unknown field "${extra}"`);
      const { label, to, count = 1 } = line;
      if (typeof label !== "string" || Buffer.byteLength(label) > 48) throw new Error("label must be a string of at most 48 bytes");
      if (typeof line.amount !== "string") throw new Error('amount must be a decimal USDC string like "12.5"');
      const amount = parseUsdc(line.amount);
      if (amount <= 0n || amount >= 2n ** 127n) throw new Error("amount must be positive and fit in i128");
      let payee: Party;
      let maxFee = 0n;
      const evm = typeof to === "string" && /^(0x[0-9a-fA-F]{40})@([a-z]+)$/.exec(to);
      if (evm) {
        if (amount % 10n) throw new Error("a CCTP amount has at most 6 decimals");
        ({ payee, maxFee } = evmPayee(evm[2], evm[1]));
      } else if (typeof to === "string" && (StrKey.isValidEd25519PublicKey(to) || StrKey.isValidContract(to))) {
        payee = { tag: "Stellar", address: to };
      } else {
        throw new Error("to must be a Stellar address (G… or C…) or 0x…@chain");
      }
      if (!Number.isInteger(count) || count < 1 || count > 10_000) throw new Error("count must be a whole number from 1 to 10000");
      if ((count > 1) !== (line.every !== undefined)) throw new Error("a standing order needs both every and a count of at least 2");
      const every = count > 1 ? duration(line.every) : 0n;
      if (count > 1 && (every < 60n || every > 30n * 86400n)) throw new Error("every must be between 1m and 30d");
      return { label, payee, amount, max_fee: maxFee, due: dueAt(line.due, now), every, count };
    } catch (err) {
      throw new Error(`payout ${i + 1}: ${(err as Error).message}`);
    }
  });
}

// ----------------------------------------------------------------------
// Sending payouts
// ----------------------------------------------------------------------

type Scheduled = Pick<Obligation, "id" | "due" | "payee">;

// Leave room in the ledger's 16 KiB event limit for USDC and CCTP. In order:
// up to 16 approvals, 8 immediate Stellar payouts or 4 burns, or a mix.
export function batches<T extends Pick<Payout, "due" | "payee">>(lines: T[], now: bigint): T[][] {
  const out: T[][] = [];
  let used = 0;
  for (const p of lines) {
    const cost = p.due > now ? 1 : p.payee.tag === "Stellar" ? 2 : 4;
    if (!used || used + cost > 16) {
      out.push([]);
      used = 0;
    }
    out.at(-1)!.push(p);
    used += cost;
  }
  return out;
}

function dueBatches(open: Scheduled[], now: bigint): bigint[][] {
  return batches(open.filter((o) => o.due <= now), now).map((group) => group.map((o) => o.id));
}

// ----------------------------------------------------------------------
// The desk's keeper
// ----------------------------------------------------------------------

// The same persistent key as in ttl.ts. Read a whole batch in one RPC call.
// A new treasury has no Obligations entry until its first payout is approved.
async function obligations(treasuries: string[]): Promise<Map<string, Scheduled[]>> {
  const keys = treasuries.map((t) => {
    const contract = Address.fromString(t).toScAddress();
    return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract, key: sv.variant("Obligations"), durability: xdr.ContractDataDurability.persistent }));
  });
  const { entries } = await server.getLedgerEntries(...keys);
  const open = new Map<string, Scheduled[]>();
  for (const e of entries) {
    if (e.val.type !== "contractData") continue;
    const data = e.val.contractData;
    const list = (native(data.val) as Raw[]).map((o) => ({ id: BigInt(o.id), due: BigInt(o.due), payee: payee(o.payee) }));
    open.set(Address.fromScAddress(data.contract).toString(), list);
  }
  return open;
}

interface KeeperClient {
  treasuries(from: number, limit: number): Promise<string[]>;
  obligations: typeof obligations;
  pay(treasury: string, ids: bigint[]): Promise<{ result: bigint[]; hash?: string; deferred?: boolean }>;
}

const MINUTE = 60_000;
const BATCH = 32;

export class Keeper {
  private readonly pilot = hubId();
  private readonly quiet = new Quiet();
  private readonly look = new Map<string, number>();
  private readonly refused = new Map<string, Set<bigint>>();
  private readonly due: [string, bigint[]][] = [];
  private from = 0;
  private listAt = 0;
  private nextCall = 0;

  constructor(
    private readonly client: KeeperClient,
    private readonly log: Logger = console.log,
    private readonly clock = Date.now,
  ) {}

  /** One read per second across the whole desk, oldest first. */
  async tick(): Promise<void> {
    const now = this.clock();
    if (now < this.nextCall) return;
    this.nextCall = now + 1000;
    let what = "treasuries";
    try {
      if (now >= this.listAt) {
        // The list only grows. Once caught up, ask for new arrivals once a minute.
        this.listAt = now + MINUTE;
        const more = await this.client.treasuries(this.from, BATCH);
        this.from += more.length;
        for (const t of more) if (t !== this.pilot) this.look.set(t, now);
        if (more.length === BATCH) this.listAt = now + 5000;
        return;
      }
      const next = this.due.shift();
      if (next) {
        const [t, ids] = next;
        what = t;
        // Preview, account, simulation, submission and confirmation. Further
        // polls already take a second each in stellar.ts.
        let calls = 5;
        try {
          const r = await this.client.pay(t, ids);
          if (!r.hash) calls = 1; // stopped at the preview
          if (r.deferred) return;
          if (r.result.length) this.log(`keeper: ${t} paid #${r.result.join(", #")} · stellar tx ${r.hash}`);
          const refused = this.refused.get(t)!;
          for (const id of ids) {
            if (r.result.includes(id)) refused.delete(id);
            else if (!refused.has(id)) {
              refused.add(id);
              this.log(`keeper: ${t} payout #${id} is due but could not be paid`);
            }
          }
        } finally {
          this.nextCall = this.clock() + calls * 1000;
        }
        return;
      }
      const batch = [...this.look]
        .filter(([, at]) => at <= now)
        .sort((a, b) => a[1] - b[1])
        .slice(0, BATCH)
        .map(([t]) => t);
      if (!batch.length) return;
      what = "obligations";
      for (const t of batch) this.look.set(t, now + MINUTE); // a failed read waits its turn too
      const open = await this.client.obligations(batch);
      // Allow a ledger to close. The hub itself decides what is due.
      const time = BigInt(Math.floor(now / 1000) - 5);
      for (const t of batch) {
        const list = open.get(t) ?? [];
        const groups = dueBatches(list, time);
        if (groups.length) {
          const previous = this.refused.get(t);
          this.refused.set(t, new Set(groups.flat().filter((id) => previous?.has(id))));
          for (const ids of groups) this.due.push([t, ids]);
        } else {
          this.refused.delete(t);
          // Even an empty treasury can have a new payout since the last look.
          const wait = list.length ? Number(list[0].due - time) * 1000 : Infinity;
          this.look.set(t, now + Math.max(MINUTE, Math.min(wait, 4 * MINUTE)));
        }
      }
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).split("\n")[0];
      if (this.quiet.ok(what, message, now)) this.log(`keeper: ${what}: ${message}`);
    }
  }
}

/** A separate fee account so the Pilot and keeper never compete for the same sequence number. */
/** Skip a private task only while the same owner holds the treasury. Check
 * again immediately before submitting, including a retry after congestion. */
export async function keeperPermission(t: string, assigned?: Assignment, read = state) {
  const account = assigned?.(t, "payouts");
  if (account && (await read(t)).owner === account) return;
  return () => {
    const current = assigned?.(t, "payouts");
    if (current && current !== account) throw new Error("The owner assigned payouts to a personal agent.");
  };
}

export async function keepDesk(log: Logger = console.log, assigned?: Assignment): Promise<void> {
  const id = configured();
  if (!id) return;
  let key: Keypair | undefined;
  const client: KeeperClient = {
    treasuries: (from, limit) => treasuries(from, limit, id),
    obligations,
    async pay(t, ids) {
      const permit = await keeperPermission(t, assigned);
      if (!permit) return { result: [], deferred: true };
      // pay succeeds even when it pays nothing. Spare the fee on a stuck payout.
      const ready = await simulate<bigint[]>(id, "pay", [sv.address(t), idsArg(ids)]);
      if (!ready.length) return { result: [] };
      key ??= await localKey("desk-keeper");
      return pay(key, t, ready, id, permit);
    },
  };
  const keeper = new Keeper(client, log);
  log(`keeper: watching desk ${id}`);
  for (;;) {
    await keeper.tick();
    await sleep(1000);
  }
}

// ----------------------------------------------------------------------
// npm run desk
// ----------------------------------------------------------------------

const SITE = "https://useorrery.xyz/";
const USAGE = `usage: npm run desk -- deploy
  reopen                         the live treasury at a new address, same owner
  open "<name>" [--about "..."] [--kind pool|prizes|cash] [--goal N]
  show [treasury]
  put-in <amount> [--name "..."] [--to <treasury>]
  plan <file.json> [--to <treasury>]
  pay [treasury]
  label <id> "<text>" [--to <treasury>]`;

const utc = (seconds: bigint) => `${new Date(Number(seconds) * 1000).toISOString().slice(0, 19).replace("T", " ")} UTC`;

function address(p: Party): string {
  if (p.tag === "Stellar") return p.address;
  const chain = chainByDomain(p.to.domain);
  return chain ? `${evmFrom32(hex(p.to.address))}@${chain.name}` : `${hex(p.to.address)} on domain ${p.to.domain}`;
}

async function show(treasury: string): Promise<void> {
  const { card, state: st, givers, labels } = await page(treasury);
  console.log(`${JSON.stringify(card.name)} (${card.kind}) · ${treasury}`);
  if (card.about) console.log(JSON.stringify(card.about));
  console.log(`owner ${st.owner} · vault ${usdc7(st.vault_balance)} USDC${card.goal ? ` · goal ${usdc7(card.goal)} USDC` : ""}`);
  for (const g of givers.list) console.log(`  ${JSON.stringify(g.name)} ${address(g.who)} gave ${usdc7(g.total)} USDC`);
  if (givers.others) console.log(`  others gave ${usdc7(givers.others)} USDC`);
  for (const o of st.obligations) {
    const repeat = o.left > 1 ? `, ${o.left} left, every ${o.every} s` : "";
    const when = o.due <= st.now ? "due now" : `due ${utc(o.due)}`;
    console.log(`  #${o.id} ${JSON.stringify(labels.get(o.id) ?? "")} ${usdc7(o.amount)} USDC to ${address(o.payee)}, ${when}${repeat}`);
  }
}

export async function desk([cmd, ...args]: string[]): Promise<void> {
  if (cmd === "deploy" && !args.length) {
    await deployDesk(ownerKey(), true);
    return;
  }
  if (cmd === "reopen" && !args.length) {
    await reopen();
    return;
  }
  const str = { type: "string" } as const;
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { about: str, kind: str, goal: str, name: str, to: str } });
  const [arg, value] = positionals;
  const flags: Record<string, string[]> = { open: ["about", "kind", "goal"], "put-in": ["name", "to"], plan: ["to"], label: ["to"], show: [], pay: [] };
  if (!Object.hasOwn(flags, cmd) || Object.keys(values).some((k) => !flags[cmd].includes(k))) throw new Error(USAGE);
  deskId(); // check before funding a new account or buying USDC
  if (cmd === "open" && arg && positionals.length === 1) {
    const { kind = "pool", about = "", goal = "0" } = values;
    if (!["pool", "prizes", "cash"].includes(kind)) throw new Error(USAGE);
    const card = { name: arg, about, kind, goal: parseUsdc(goal) };
    const r = await open(await localKey("desk-owner"), card);
    console.log(`opened ${JSON.stringify(arg)} at ${r.result} · ${explorerTx("stellar", r.hash)}`);
    console.log(`its page: ${SITE}#/t/${r.result}`);
    return;
  }
  const treasury = (cmd === "show" || cmd === "pay" ? arg : values.to) ?? hubId();
  if (!StrKey.isValidContract(treasury)) throw new Error("expected a treasury contract address (C…)");
  if (cmd === "show" && positionals.length <= 1) return show(treasury);
  if (cmd === "put-in" && arg && positionals.length === 1) {
    const amount = parseUsdc(arg);
    if (amount <= 0n) throw new Error("put-in needs a positive amount");
    const giver = await localKey("desk-giver");
    const short = amount - (await usdcBalance(giver.publicKey()));
    if (short > 0n) {
      const buy = await buyUsdc(giver, plainUsdc(short), "2000");
      console.log(`bought ${usdc7(short)} USDC · ${explorerTx("stellar", buy.hash)}`);
    }
    const r = await putIn(giver, treasury, amount, values.name);
    console.log(`put ${usdc7(amount)} USDC into ${treasury} · ${explorerTx("stellar", r.hash)}`);
    return;
  }
  if (cmd === "pay" && positionals.length <= 1) {
    const st = await state(treasury);
    const groups = dueBatches(st.obligations, st.now);
    if (!groups.length) return console.log("nothing due");
    const key = await localKey("keeper");
    for (const ids of groups) {
      const r = await pay(key, treasury, ids);
      console.log(`paid ${r.result.length} of ${ids.length} due${r.result.length ? ` (#${r.result.join(", #")})` : ""} · ${explorerTx("stellar", r.hash)}`);
    }
    return;
  }
  const owner = () => (treasury === loadDeployments().hub?.contractId ? ownerSigner() : localKey("desk-owner"));
  if (cmd === "plan" && arg && positionals.length === 1) {
    const payouts = parsePlan(JSON.parse(fs.readFileSync(arg, "utf8")));
    const notice = (await state(treasury)).notice;
    const groups = notice ? [payouts] : batches(payouts, 0n);
    const signer = await owner();
    if (groups.length > 1) console.log(`approving ${groups.length} batches in separate transactions`);
    for (const group of groups) {
      const r = await plan(signer, treasury, group);
      console.log(`approved ${r.result.length} payouts · ${explorerTx("stellar", r.hash)}`);
      for (const [i, id] of r.result.entries()) {
        const p = group[i];
        const due = p.due || (notice ? BigInt(r.closedAt) + notice : 0n);
        console.log(`  #${id} ${JSON.stringify(p.label)} ${usdc7(p.amount)} USDC to ${address(p.payee)} · ${due ? `due ${utc(due)}` : "paid now"}`);
      }
    }
    return;
  }
  if (cmd === "label" && positionals.length === 2 && /^\d+$/.test(arg)) {
    const r = await label(await owner(), treasury, BigInt(arg), value);
    console.log(`labelled #${arg} ${JSON.stringify(value)} · ${explorerTx("stellar", r.hash)}`);
    return;
  }
  throw new Error(USAGE);
}
