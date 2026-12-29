// Typed access to the Orrery hub contract on Stellar.

import { Keypair } from "@stellar/stellar-sdk";
import { hubId } from "./config.ts";
import { invoke, simulate, sv, type Signer, type TxResult, xdr } from "./stellar.ts";

export const U = 10_000_000n; // 1 USDC in stroops
export const BPS = 10_000n;
export const PPM = 1_000_000n;
export const UNBOUNDED = -1n;
export const VAULT = 0;

export interface Band {
  lo: bigint;
  hi: bigint;
  floor: bigint;
  weight_bps: bigint;
  lead_secs: bigint;
  sla_secs: bigint;
}

export interface Params {
  min_move: bigint;
  epsilon: bigint;
  kappa: bigint;
  fee_budget: bigint;
  tip_budget: bigint;
  tip_rate_ppm: bigint;
  tip_cap: bigint;
}

export interface Route {
  max_fee_out: bigint;
  max_fee_home: bigint;
  cap: bigint;
}

export interface SpokeAddr {
  domain: number;
  address: Buffer;
}

/** A venue is an owner-approved yield contract on Stellar (on testnet, a mock). */
export type PocketKind = { tag: "Vault" } | { tag: "Spoke"; spoke: SpokeAddr } | { tag: "Venue"; venue: string };
export type Payee = { tag: "Stellar"; address: string } | { tag: "Cctp"; to: SpokeAddr };
export type Stage = "Push" | "Recall" | "Hop1" | "Hop2";

export interface Book {
  pushed_min: bigint;
  recalled: bigint;
  seq: bigint;
  bal: bigint;
  in_min_total: bigint;
  out_total: bigint;
  last_report: bigint;
}

export interface PocketView {
  index: number;
  name: string;
  kind: PocketKind;
  band: Band;
  route: Route;
  e: bigint;
  w: bigint;
  owed: bigint;
  lo_eff: bigint;
  hi_eff: bigint;
  dev: bigint;
  suspense: bigint;
  backlog: bigint;
  quarantined: boolean;
  /** A venue whose share rate fell below the hub's mark: deposits are refused (414). */
  impaired: boolean;
  book: Book;
}

export interface Flight {
  id: bigint;
  stage: Stage;
  from: number;
  to: number;
  amount: bigint;
  fee1: bigint;
  fee2: bigint;
  deadline: bigint;
  mover: string;
  tip: bigint;
}

export interface Obligation {
  id: bigint;
  payee: Payee;
  amount: bigint;
  max_fee: bigint;
  /** When the current instalment is due. */
  due: bigint;
  /** Seconds between instalments; 0 for a one-off payout. */
  every: bigint;
  /** Instalments left, the current one included. */
  left: number;
}

export interface HubState {
  now: bigint;
  d: bigint;
  pockets: PocketView[];
  flights: Flight[];
  obligations: Obligation[];
  params: Params;
  budget: { day: bigint; fee_left: bigint; tip_left: bigint };
  frozen: boolean;
  tips_owed: bigint;
  vault_balance: bigint;
  owner: string;
  /** The second key, if the owner named one. */
  guardian?: string;
  /** How far ahead of its due time a payout must be approved, in seconds. */
  notice: bigint;
  /** How long a key change asked for by one key alone waits, in seconds. */
  recovery: bigint;
  /** Key changes waiting out the recovery delay: the owner's proposal first. */
  proposals: Proposal[];
}

/**
 * A key change asked for by one key alone. `change` is "owner" (the guardian
 * names a new owner) or "guardian" (the owner replaces or, with no key,
 * removes the guardian). Anyone may apply it from `at`.
 */
export interface Proposal {
  change: "owner" | "guardian";
  key?: string;
  at: bigint;
}

export interface Quote {
  amount: bigint;
  fee: bigint;
  credit: bigint;
  gain: bigint;
  required: bigint;
  tip: bigint;
  deadline: bigint;
}

export interface MoveResult {
  accepted: boolean;
  code: number;
  id: bigint;
  quote: Quote;
}

// ----------------------------------------------------------------------
// Encoding
// ----------------------------------------------------------------------

export const enc = {
  band: (b: Band) =>
    sv.struct({
      lo: sv.i128(b.lo),
      hi: sv.i128(b.hi),
      floor: sv.i128(b.floor),
      weight_bps: sv.i128(b.weight_bps),
      lead_secs: sv.u64(b.lead_secs),
      sla_secs: sv.u64(b.sla_secs),
    }),
  params: (p: Params) =>
    sv.struct({
      min_move: sv.i128(p.min_move),
      epsilon: sv.i128(p.epsilon),
      kappa: sv.i128(p.kappa),
      fee_budget: sv.i128(p.fee_budget),
      tip_budget: sv.i128(p.tip_budget),
      tip_rate_ppm: sv.i128(p.tip_rate_ppm),
      tip_cap: sv.i128(p.tip_cap),
    }),
  route: (r: Route) => sv.struct({ max_fee_out: sv.i128(r.max_fee_out), max_fee_home: sv.i128(r.max_fee_home), cap: sv.i128(r.cap) }),
  spoke: (s: SpokeAddr) => sv.struct({ domain: sv.u32(s.domain), address: sv.bytes(s.address) }),
  payee: (p: Payee) => (p.tag === "Stellar" ? sv.variant("Stellar", sv.address(p.address)) : sv.variant("Cctp", enc.spoke(p.to))),
};

// ----------------------------------------------------------------------
// Decoding (scValToNative output -> typed values)
// ----------------------------------------------------------------------

type Raw = Record<string, any>;

const spokeAddr = (r: Raw): SpokeAddr => ({ domain: Number(r.domain), address: Buffer.from(r.address) });

function kind(r: unknown[]): PocketKind {
  if (r[0] === "Vault") return { tag: "Vault" };
  if (r[0] === "Venue") return { tag: "Venue", venue: String(r[1]) };
  return { tag: "Spoke", spoke: spokeAddr(r[1] as Raw) };
}

export function payee(r: unknown[]): Payee {
  return r[0] === "Stellar" ? { tag: "Stellar", address: String(r[1]) } : { tag: "Cctp", to: spokeAddr(r[1] as Raw) };
}

const big = (v: unknown) => BigInt(v as bigint);

function band(r: Raw): Band {
  return { lo: big(r.lo), hi: big(r.hi), floor: big(r.floor), weight_bps: big(r.weight_bps), lead_secs: big(r.lead_secs), sla_secs: big(r.sla_secs) };
}

function params(r: Raw): Params {
  return {
    min_move: big(r.min_move),
    epsilon: big(r.epsilon),
    kappa: big(r.kappa),
    fee_budget: big(r.fee_budget),
    tip_budget: big(r.tip_budget),
    tip_rate_ppm: big(r.tip_rate_ppm),
    tip_cap: big(r.tip_cap),
  };
}

export function flight(r: Raw): Flight {
  return {
    id: big(r.id),
    stage: (r.stage as unknown[])[0] as Stage,
    from: Number(r.from),
    to: Number(r.to),
    amount: big(r.amount),
    fee1: big(r.fee1),
    fee2: big(r.fee2),
    deadline: big(r.deadline),
    mover: String(r.mover),
    tip: big(r.tip),
  };
}

export function quote(r: Raw): Quote {
  return { amount: big(r.amount), fee: big(r.fee), credit: big(r.credit), gain: big(r.gain), required: big(r.required), tip: big(r.tip), deadline: big(r.deadline) };
}

export function decodeState(r: Raw): HubState {
  return {
    now: big(r.now),
    d: big(r.d),
    pockets: (r.pockets as Raw[]).map((p) => ({
      index: Number(p.index),
      name: String(p.pocket.name),
      kind: kind(p.pocket.kind),
      band: band(p.pocket.band),
      route: { max_fee_out: big(p.pocket.route.max_fee_out), max_fee_home: big(p.pocket.route.max_fee_home), cap: big(p.pocket.route.cap) },
      e: big(p.e),
      w: big(p.w),
      owed: big(p.owed),
      lo_eff: big(p.lo_eff),
      hi_eff: big(p.hi_eff),
      dev: big(p.dev),
      suspense: big(p.suspense),
      backlog: big(p.backlog),
      quarantined: Boolean(p.quarantined),
      impaired: Boolean(p.impaired),
      book: Object.fromEntries(Object.entries(p.book as Raw).map(([k, v]) => [k, big(v)])) as unknown as Book,
    })),
    flights: (r.flights as Raw[]).map(flight),
    obligations: (r.obligations as Raw[]).map((o) => ({
      id: big(o.id),
      payee: payee(o.payee),
      amount: big(o.amount),
      max_fee: big(o.max_fee),
      due: big(o.due),
      every: big(o.every ?? 0),
      left: Number(o.left ?? 1),
    })),
    params: params(r.params),
    budget: { day: big(r.budget.day), fee_left: big(r.budget.fee_left), tip_left: big(r.budget.tip_left) },
    frozen: Boolean(r.frozen),
    tips_owed: big(r.tips_owed),
    vault_balance: big(r.vault_balance),
    owner: String(r.owner),
    guardian: r.guardian ? String(r.guardian) : undefined,
    notice: big(r.notice ?? 0),
    recovery: big(r.recovery ?? 0),
    proposals: ((r.proposals ?? []) as Raw[]).map((p) => ({
      change: String(p.change) as Proposal["change"],
      key: p.key ? String(p.key) : undefined,
      at: big(p.at),
    })),
  };
}

// ----------------------------------------------------------------------
// Calls
// ----------------------------------------------------------------------

export async function state(id = hubId()): Promise<HubState> {
  return decodeState(await simulate<Raw>(id, "state", []));
}

/** What `move_funds` would do, or throws ContractError with the law code. */
export async function quoteMove(from: string, to: string, amount: bigint, id = hubId()): Promise<Quote> {
  return quote(await simulate<Raw>(id, "quote_move", [sv.sym(from), sv.sym(to), sv.i128(amount)]));
}

export async function moveFunds(mover: Keypair, from: string, to: string, amount: bigint, id = hubId(), beforeSend?: () => void): Promise<TxResult<MoveResult>> {
  const r = await invoke<Raw>(mover, id, "move_funds", [sv.address(mover.publicKey()), sv.sym(from), sv.sym(to), sv.i128(amount)], beforeSend);
  const m = r.result;
  return { ...r, result: { accepted: Boolean(m.accepted), code: Number(m.code), id: big(m.id), quote: quote(m.quote) } };
}

export const hubCall = (signer: Signer, method: string, args: xdr.ScVal[], id = hubId()) => invoke(signer, id, method, args);

export const settleInbound = (kp: Keypair, message: Uint8Array, attestation: Uint8Array, id = hubId()) =>
  hubCall(kp, "settle_inbound", [sv.bytes(message), sv.bytes(attestation)], id);
export const flagOverdue = (kp: Keypair, flightId: bigint, id = hubId()) => hubCall(kp, "flag_overdue", [sv.u64(flightId)], id);
export const executeObligation = (kp: Keypair, obligationId: bigint, id = hubId(), beforeSend?: () => void) =>
  invoke(kp, id, "execute_obligation", [sv.u64(obligationId)], beforeSend);
export const requestReport = (kp: Keypair, pocket: string, id = hubId()) => hubCall(kp, "request_report", [sv.sym(pocket)], id);
export const claimTips = (kp: Keypair, id = hubId()) => hubCall(kp, "claim_tips", [sv.address(kp.publicKey())], id);
export const approveObligation = (owner: Signer, p: Payee, amount: bigint, maxFee: bigint, due: bigint) =>
  hubCall(owner, "approve_obligation", [enc.payee(p), sv.i128(amount), sv.i128(maxFee), sv.u64(due)]);
/** `count` payments of `amount`, `every` seconds apart from `firstDue`: a payroll or a subscription. */
export const approveStandingOrder = (owner: Signer, p: Payee, amount: bigint, maxFee: bigint, firstDue: bigint, every: bigint, count: number) =>
  hubCall(owner, "approve_standing_order", [enc.payee(p), sv.i128(amount), sv.i128(maxFee), sv.u64(firstDue), sv.u64(every), sv.u32(count)]);
export const cancelObligation = (owner: Signer, obligationId: bigint) => hubCall(owner, "cancel_obligation", [sv.u64(obligationId)]);
/** The guardian strikes an approved payout before it is paid. */
export const veto = (guardian: Signer, obligationId: bigint) => hubCall(guardian, "veto", [sv.u64(obligationId)]);
/**
 * Both keys: names (or, with undefined, removes) the second key, the payout
 * notice and the recovery delay, in seconds. A new guardian signs too.
 */
export const setGuardian = (signers: Signer, guardian: string | undefined, notice: bigint, recovery: bigint) =>
  hubCall(signers, "set_guardian", [guardian ? sv.address(guardian) : xdr.ScVal.scvVoid(), sv.u64(notice), sv.u64(recovery)]);
/** The owner alone: replace (or, with undefined, remove) a guardian once the recovery delay has passed. */
export const proposeGuardian = (owner: Signer, guardian: string | undefined) =>
  hubCall(owner, "propose_guardian", [guardian ? sv.address(guardian) : xdr.ScVal.scvVoid()]);
/** The guardian alone: name a new owner once the recovery delay has passed, unless the owner withdraws it. */
export const proposeOwner = (guardian: Signer, newOwner: string) => hubCall(guardian, "propose_owner", [sv.address(newOwner)]);
/** The owner strikes a waiting key change. */
export const withdrawProposal = (owner: Signer, change: Proposal["change"]) => hubCall(owner, "withdraw_proposal", [sv.sym(change)]);
/** Anyone: carry out a key change whose delay has passed. */
export const applyProposal = (kp: Signer, change: Proposal["change"]) => hubCall(kp, "apply_proposal", [sv.sym(change)]);
/** The owner: freeze moves, empty every venue into the vault and recall every spoke's landed money. Returns the flight ids. */
export const evacuate = (owner: Signer) => hubCall(owner, "evacuate", []);
/** Accepts a venue's loss: the breaker's mark drops to the venue's current rate. */
export const rearmVenue = (signers: Signer, pocket: string) => hubCall(signers, "rearm_venue", [sv.sym(pocket)]);
/** Anyone may write the balances into the ledger, at most once every 15 minutes. */
export const checkpoint = (kp: Keypair) => hubCall(kp, "checkpoint", []);
export const setMandate = (owner: Signer, p: Params, bands: Band[], id = hubId()) =>
  hubCall(owner, "set_mandate", [enc.params(p), xdr.ScVal.scvVec(bands.map(enc.band))], id);
export const registerSpoke = (owner: Signer, name: string, domain: number, address: Buffer, b: Band, r: Route, id = hubId()) =>
  hubCall(owner, "register_spoke", [sv.sym(name), sv.u32(domain), sv.bytes(address), enc.band(b), enc.route(r)], id);
export const registerVenue = (owner: Signer, name: string, venue: string, b: Band, r: Route) =>
  hubCall(owner, "register_venue", [sv.sym(name), sv.address(venue), enc.band(b), enc.route(r)]);
export const setRoute = (owner: Signer, pocket: string, r: Route) => hubCall(owner, "set_route", [sv.sym(pocket), enc.route(r)]);
/** Both the current and the new owner must authorize the handover. */
export const transferOwnership = (signers: Signer, newOwner: string) => hubCall(signers, "transfer_ownership", [sv.address(newOwner)]);

export async function tipsOwed(mover: string, id = hubId()): Promise<bigint> {
  return BigInt(await simulate<bigint>(id, "tips_owed", [sv.address(mover)]));
}

/** The law each code belongs to, and what it means (mirrors errors.rs). */
export const CODES: Record<number, [law: string, name: string]> = {
  101: ["Perimeter", "UnknownPocket"],
  102: ["Perimeter", "SamePocket"],
  103: ["Perimeter", "TooManyPockets"],
  104: ["Perimeter", "DuplicatePocket"],
  105: ["Perimeter", "UnknownObligation"],
  106: ["Perimeter", "NotDue"],
  107: ["Perimeter", "BadPayee"],
  108: ["Perimeter", "VenueRoute"],
  109: ["Perimeter", "NoticeTooShort"],
  110: ["Perimeter", "NoGuardian"],
  111: ["Perimeter", "NoProposal"],
  112: ["Perimeter", "TooEarly"],
  201: ["Conservation", "UnknownSender"],
  202: ["Conservation", "BadMessage"],
  203: ["Conservation", "UnknownFlight"],
  204: ["Conservation", "NotOverdue"],
  205: ["Conservation", "WrongRecipient"],
  206: ["Conservation", "VenueShort"],
  301: ["Convergence", "NoImprovement"],
  401: ["Capacity", "BelowMinMove"],
  402: ["Capacity", "BelowFloor"],
  403: ["Capacity", "FeeOverBudget"],
  404: ["Capacity", "TooManyObligations"],
  405: ["Capacity", "BadAmount"],
  406: ["Capacity", "NotLanded"],
  407: ["Capacity", "TooSlow"],
  408: ["Capacity", "Quarantined"],
  409: ["Capacity", "RouteCapExceeded"],
  410: ["Capacity", "TooManyFlights"],
  411: ["Capacity", "Frozen"],
  412: ["Capacity", "Unfunded"],
  413: ["Capacity", "RateLimited"],
  414: ["Capacity", "VenueImpaired"],
  501: ["Mandate", "DonationRule"],
  502: ["Mandate", "LeadTooShort"],
  503: ["Mandate", "BadBand"],
  504: ["Mandate", "BadParams"],
  505: ["Mandate", "BadRoute"],
  506: ["Mandate", "BadSchedule"],
  601: ["Desk", "UnknownTreasury"],
  602: ["Desk", "BadText"],
  603: ["Desk", "BadCard"],
  604: ["Desk", "BadAmount"],
  605: ["Desk", "BadPlan"],
  606: ["Desk", "BadMessage"],
};

export function describe(code: number): string {
  const c = CODES[code];
  return c ? `${code} ${c[0]}: ${c[1]}` : `${code}`;
}
