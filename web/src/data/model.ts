// The hub's public state, typed. Two inputs give the same shape: the console's
// /api JSON (already decoded, bigints as strings) and raw SCVal values read
// straight from Soroban RPC (decoded like ts/hub.ts decodeState).

import { toHex, type Native } from './xdr.ts'

export const U = 10_000_000n
export const BPS = 10_000n
export const PPM = 1_000_000n
export const UNBOUNDED = -1n
export const VAULT_INDEX = 0

export type Stage = 'Push' | 'Recall' | 'Hop1' | 'Hop2'

export interface Band { lo: bigint; hi: bigint; floor: bigint; weight_bps: bigint; lead_secs: bigint; sla_secs: bigint }
export interface Route { max_fee_out: bigint; max_fee_home: bigint; cap: bigint }
export interface Book { pushed_min: bigint; recalled: bigint; seq: bigint; bal: bigint; in_min_total: bigint; out_total: bigint; last_report: bigint }
export interface Params { min_move: bigint; epsilon: bigint; kappa: bigint; fee_budget: bigint; tip_budget: bigint; tip_rate_ppm: bigint; tip_cap: bigint }

/**
 * Where a pocket's money sits. A venue is an owner-approved yield contract on
 * Stellar (on testnet, a mock). A kind this site does not know yet decodes as
 * `Other`, so a newer hub never breaks the page.
 */
export type PocketKind =
  | { tag: 'Vault' }
  | { tag: 'Spoke'; domain: number; address: string }
  | { tag: 'Venue'; address: string }
  | { tag: 'Other'; name: string }
export type Payee = { tag: 'Stellar'; address: string } | { tag: 'Cctp'; domain: number; address: string }
/** One party: the same 0x address on two networks is two of them, as on the desk. */
export const partyKey = (p: Payee) => p.tag === 'Stellar' ? p.address : `${p.domain}:${p.address}`

export interface Pocket {
  index: number
  name: string
  kind: PocketKind
  band: Band
  route: Route
  e: bigint
  w: bigint
  owed: bigint
  lo_eff: bigint
  hi_eff: bigint
  dev: bigint
  suspense: bigint
  backlog: bigint
  quarantined: boolean
  /** A venue whose share rate fell below the hub's mark: new money into it is refused (414). */
  impaired: boolean
  book: Book
}

export interface Flight {
  id: bigint
  stage: Stage
  from: number
  to: number
  amount: bigint
  fee1: bigint
  fee2: bigint
  deadline: bigint
  mover: string
  tip: bigint
}

/** A payout; `every` > 0 and `left` > 1 make it a standing order (the current instalment is `due`). */
export interface Obligation { id: bigint; payee: Payee; amount: bigint; max_fee: bigint; due: bigint; every: bigint; left: number }

export interface HubState {
  now: bigint
  d: bigint
  pockets: Pocket[]
  flights: Flight[]
  obligations: Obligation[]
  params: Params
  budget: { day: bigint; fee_left: bigint; tip_left: bigint }
  frozen: boolean
  tips_owed: bigint
  vault_balance: bigint
  owner: string
  /** The second key, when the owner named one (hub v3). */
  guardian?: string
  /** Seconds of notice a payout needs before its due time (hub v3). */
  notice: bigint
  /** Seconds a key change asked for by one key alone waits (hub v4). */
  recovery: bigint
  /** Key changes waiting out the recovery delay (hub v4). */
  proposals: Proposal[]
}

/** A key change one key asked for: "owner" by the guardian, "guardian" by the owner. */
export interface Proposal {
  change: 'owner' | 'guardian'
  /** The new key; none means the guardian is to be removed. */
  key?: string
  /** From when anyone may apply it, unix seconds. */
  at: bigint
}

/** One hub event, decoded: its name, the topics after the name, and its data map. */
export interface ChainEvent {
  id: string
  ledger: number
  closedAt: string
  txHash: string
  name: string
  topics: Native[]
  data: Record<string, Native>
}

export interface Quote { amount: bigint; fee: bigint; credit: bigint; gain: bigint; required: bigint; tip: bigint; deadline: bigint }

/** A contract value as the XDR decoder returns it; the readers below convert each field. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
type Raw = Record<string, any>

export const big = (value: unknown): bigint => {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number') return BigInt(Math.trunc(value))
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value)
  return 0n
}

/** 0x-hex from bytes, or a string that already is hex. */
export const hex = (value: unknown): string =>
  value instanceof Uint8Array ? '0x' + toHex(value) : String(value ?? '')


const band = (r: Raw): Band => ({ lo: big(r.lo), hi: big(r.hi), floor: big(r.floor), weight_bps: big(r.weight_bps), lead_secs: big(r.lead_secs), sla_secs: big(r.sla_secs) })
const route = (r: Raw): Route => ({ max_fee_out: big(r.max_fee_out), max_fee_home: big(r.max_fee_home), cap: big(r.cap) })
const params = (r: Raw): Params => ({
  min_move: big(r.min_move), epsilon: big(r.epsilon), kappa: big(r.kappa), fee_budget: big(r.fee_budget),
  tip_budget: big(r.tip_budget), tip_rate_ppm: big(r.tip_rate_ppm), tip_cap: big(r.tip_cap),
})
const book = (r: Raw): Book => ({
  pushed_min: big(r.pushed_min), recalled: big(r.recalled), seq: big(r.seq), bal: big(r.bal),
  in_min_total: big(r.in_min_total), out_total: big(r.out_total), last_report: big(r.last_report),
})

function pocket(r: Raw, kind: PocketKind, inner: Raw): Pocket {
  return {
    index: Number(r.index),
    name: String(inner.name),
    kind,
    band: band(inner.band),
    route: route(inner.route),
    e: big(r.e),
    w: big(r.w),
    owed: big(r.owed),
    lo_eff: big(r.lo_eff),
    hi_eff: big(r.hi_eff),
    dev: big(r.dev),
    suspense: big(r.suspense),
    backlog: big(r.backlog),
    quarantined: Boolean(r.quarantined),
    impaired: Boolean(r.impaired),
    book: book(r.book ?? {}),
  }
}

function flight(r: Raw, stage: string): Flight {
  return {
    id: big(r.id), stage: stage as Stage, from: Number(r.from), to: Number(r.to), amount: big(r.amount),
    fee1: big(r.fee1), fee2: big(r.fee2), deadline: big(r.deadline), mover: String(r.mover), tip: big(r.tip),
  }
}

function common(r: Raw, pockets: Pocket[], flights: Flight[], obligations: Obligation[]): HubState {
  return {
    now: big(r.now),
    d: big(r.d),
    pockets,
    flights,
    obligations,
    params: params(r.params),
    budget: { day: big(r.budget.day), fee_left: big(r.budget.fee_left), tip_left: big(r.budget.tip_left) },
    frozen: Boolean(r.frozen),
    tips_owed: big(r.tips_owed),
    vault_balance: big(r.vault_balance),
    owner: String(r.owner),
    guardian: r.guardian ? String(r.guardian) : undefined,
    notice: big(r.notice ?? 0),
    recovery: big(r.recovery ?? 0),
    proposals: ((r.proposals ?? []) as Raw[]).map(p => ({
      change: String(p.change) as Proposal['change'],
      key: p.key ? String(p.key) : undefined,
      at: big(p.at),
    })),
  }
}

const obligation = (o: Raw, payee: Payee): Obligation => ({
  id: big(o.id), payee, amount: big(o.amount), max_fee: big(o.max_fee), due: big(o.due),
  every: big(o.every ?? 0), left: Number(o.left ?? 1),
})

/** A payee, or anyone else on Stellar or a CCTP chain, from its SCVal. */
export const payeeFrom = (p: Native[]): Payee => p[0] === 'Stellar'
  ? { tag: 'Stellar', address: String(p[1]) }
  : { tag: 'Cctp', domain: Number((p[1] as Raw).domain), address: hex((p[1] as Raw).address) }

/** From SCVal values (`state()` simulated in the browser). */
export function fromNative(value: Native): HubState {
  const r = value as Raw
  const kind = (k: Native[]): PocketKind => {
    if (k[0] === 'Vault') return { tag: 'Vault' }
    if (k[0] === 'Spoke') return { tag: 'Spoke', domain: Number((k[1] as Raw).domain), address: hex((k[1] as Raw).address) }
    if (k[0] === 'Venue') return { tag: 'Venue', address: String(k[1]) }
    return { tag: 'Other', name: String(k[0]) }
  }
  return common(
    r,
    (r.pockets as Raw[]).map(p => pocket(p, kind(p.pocket.kind), p.pocket)),
    (r.flights as Raw[]).map(f => flight(f, String((f.stage as Native[])[0]))),
    (r.obligations as Raw[]).map(o => obligation(o, payeeFrom(o.payee))),
  )
}

/** From the console's /api `state` (ts/hub.ts decodeState, serialized). */
export function fromConsole(r: Raw): HubState {
  const kind = (k: Raw): PocketKind => {
    if (k.tag === 'Vault') return { tag: 'Vault' }
    if (k.tag === 'Spoke') return { tag: 'Spoke', domain: Number(k.spoke.domain), address: String(k.spoke.address) }
    if (k.tag === 'Venue') return { tag: 'Venue', address: String(k.venue) }
    return { tag: 'Other', name: String(k.tag) }
  }
  const payee = (p: Raw): Payee => p.tag === 'Stellar'
    ? { tag: 'Stellar', address: String(p.address) }
    : { tag: 'Cctp', domain: Number(p.to.domain), address: String(p.to.address) }
  return common(
    r,
    (r.pockets as Raw[]).map(p => pocket(p, kind(p.kind), { name: p.name, band: p.band, route: p.route })),
    (r.flights as Raw[]).map(f => flight(f, String(f.stage))),
    (r.obligations as Raw[]).map(o => obligation(o, payee(o.payee))),
  )
}

export function quoteFrom(value: Native): Quote {
  const r = value as Raw
  return { amount: big(r.amount), fee: big(r.fee), credit: big(r.credit), gain: big(r.gain), required: big(r.required), tip: big(r.tip), deadline: big(r.deadline) }
}

/** The total the hub counts, landed or on its way: Σ e over every pocket. */
export const counted = (st: HubState) => st.pockets.reduce((sum, p) => sum + p.e, 0n)

/** The least a transfer can carry: one unit of the other networks' USDC, which has 6 decimals to Stellar's 7. */
const UNIT = 10n

/** Where a pocket sits against its effective band. A sliver no transfer could carry counts as on target. */
export function standing(p: Pocket): { kind: 'short' | 'over' | 'in'; by: bigint } {
  const short = p.lo_eff - p.e
  if (short >= UNIT) return { kind: 'short', by: short }
  const over = p.e - p.hi_eff
  if (p.hi_eff !== UNBOUNDED && over >= UNIT) return { kind: 'over', by: over }
  return { kind: 'in', by: 0n }
}
