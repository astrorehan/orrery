// A copy of ts/laws.ts (which mirrors contracts/hub/src/laws.rs), used to
// suggest the next lawful move. The hub decides: every suggestion shown on the
// site is confirmed with a quote_move simulation first.

import { BPS, PPM, UNBOUNDED, VAULT_INDEX, type Band, type Flight, type HubState, type Params, type Pocket, type Quote } from './model.ts'

export const MAX_FLIGHTS = 24

export interface Side {
  band: Band
  e: bigint
  w: bigint
  owed: bigint
  nextDue?: bigint
  backlog: bigint
}

const min = (a: bigint, b: bigint) => (a < b ? a : b)
const max = (a: bigint, b: bigint) => (a > b ? a : b)

export function wholeUnits(amount: bigint): bigint {
  const r = ((amount % 10n) + 10n) % 10n
  return amount - r
}

export function deviation(band: Band, e: bigint, owed: bigint): bigint {
  const lo = band.lo + owed
  const under = e < lo ? lo - e : 0n
  const over = band.hi !== UNBOUNDED && e > band.hi + owed ? e - (band.hi + owed) : 0n
  return under + over
}

const weighted = (band: Band, e: bigint, owed: bigint) => band.weight_bps * deviation(band, e, owed)

const requiredGain = (p: Params, fee: bigint) => max(p.kappa * fee, p.epsilon) * BPS

const tipFor = (p: Params, gain: bigint) => min((gain * p.tip_rate_ppm) / (BPS * PPM), p.tip_cap)

/** laws::check_move: the law code that refuses, or the verdict. Same order as the contract. */
export function checkMove(params: Params, feeLeft: bigint, now: bigint, p: Side, q: Side, credit: bigint, fee: bigint): { gain: bigint; required: bigint } | number {
  if (credit <= 0n || fee < 0n) return 405
  if (credit < params.min_move) return 401
  if (fee > feeLeft) return 403
  const pAfter = p.e - credit - fee
  if (pAfter < p.band.floor) return 402
  const qAfter = q.e + credit - min(credit, q.backlog)
  const before = weighted(p.band, p.e, p.owed) + weighted(q.band, q.e, q.owed)
  const after = weighted(p.band, pAfter, p.owed) + weighted(q.band, qAfter, q.owed)
  const gain = before - after
  const required = requiredGain(params, fee)
  if (gain < required) return 301
  if (q.nextDue !== undefined && now + p.band.sla_secs + q.band.sla_secs > q.nextDue) return 407
  if (p.w - credit - fee < p.band.floor) return 406
  return { gain, required }
}

/** laws.rs `owed_and_next_due`: what falls due by `now + lead`, and the first instalment still ahead. */
export function owedAndNextDue(dues: Iterable<[bigint, bigint, bigint, number]>, lead: bigint, now: bigint): [bigint, bigint | undefined] {
  let sum = 0n
  let next: bigint | undefined
  const horizon = now + lead
  for (const [due, amount, every, l] of dues) {
    const left = BigInt(Math.max(l, 1))
    const repeats = every > 0n && left > 1n
    if (due <= horizon) sum += amount * (repeats ? min((horizon - due) / every + 1n, left) : 1n)
    let ahead: bigint | undefined
    if (due > now) ahead = due
    else if (repeats) {
      const k = (now - due) / every + 1n
      if (k < left) ahead = due + k * every
    }
    if (ahead !== undefined && (next === undefined || ahead < next)) next = ahead
  }
  return [sum, next]
}

function vaultNextDue(st: HubState): bigint | undefined {
  return owedAndNextDue(st.obligations.map(o => [o.due, o.amount + o.max_fee, o.every, o.left]), 0n, st.now)[1]
}

function inFlightThrough(pocket: number, flights: Flight[]): bigint {
  let sum = 0n
  for (const f of flights) {
    const touches = f.stage === 'Push' || f.stage === 'Hop2' ? f.to === pocket : f.stage === 'Recall' ? f.from === pocket : f.from === pocket || f.to === pocket
    if (touches) sum += f.amount
  }
  return sum
}

/** Moves into and out of a venue stay on Stellar, and only the vault trades with one. */
const isVenue = (v: Pocket) => v.kind.tag === 'Venue'
const venueLeg = (p: Pocket, q: Pocket) => isVenue(p) || isVenue(q)

function routeFee(p: Pocket, q: Pocket): bigint {
  if (venueLeg(p, q)) return 0n
  if (p.kind.tag === 'Vault') return q.route.max_fee_out
  if (q.kind.tag === 'Vault') return p.route.max_fee_home
  return p.route.max_fee_home + q.route.max_fee_out
}

function side(st: HubState, v: Pocket): Side {
  return { band: v.band, e: v.e, w: v.w, owed: v.owed, nextDue: v.index === VAULT_INDEX ? vaultNextDue(st) : undefined, backlog: v.backlog }
}

/** plan_move on the public state: the quote, or the law code that refuses. */
export function plan(st: HubState, from: number, to: number, amount: bigint): Quote | number {
  const n = st.pockets.length
  if (from >= n || to >= n || from < 0 || to < 0) return 101
  if (from === to) return 102
  if (st.frozen) return 411
  const p = st.pockets[from]
  const q = st.pockets[to]
  const venue = venueLeg(p, q)
  if (venue && p.index !== VAULT_INDEX && q.index !== VAULT_INDEX) return 108
  const fee = routeFee(p, q)
  const a = wholeUnits(amount)
  if (a <= 0n) return 405
  if (p.quarantined || q.quarantined) return 408
  if (!venue && st.flights.length >= MAX_FLIGHTS) return 410
  for (const v of [p, q]) {
    if (v.index !== VAULT_INDEX && inFlightThrough(v.index, st.flights) + a > v.route.cap) return 409
  }
  if (q.impaired) return 414
  const credit = a - fee
  const v = checkMove(st.params, st.budget.fee_left, st.now, side(st, p), side(st, q), credit, fee)
  if (typeof v === 'number') return v
  return {
    amount: a,
    fee,
    credit,
    gain: v.gain,
    required: v.required,
    tip: min(tipFor(st.params, v.gain), st.budget.tip_left),
    deadline: st.now + p.band.sla_secs + q.band.sla_secs,
  }
}

export interface Candidate {
  from: number
  to: number
  quote: Quote
}

/**
 * The greedy policy: for every ordered pair, try the amounts that close a gap
 * exactly, and keep the accepted move with the largest gain. Deterministic.
 */
export function bestMove(st: HubState): Candidate | undefined {
  let best: Candidate | undefined
  for (const p of st.pockets) {
    for (const q of st.pockets) {
      if (p.index === q.index) continue
      const fee = routeFee(p, q)
      const surplus = p.hi_eff === UNBOUNDED ? 0n : p.e - p.hi_eff
      const spare = p.w - p.band.floor
      const deficit = q.lo_eff - q.e
      const room = q.hi_eff === UNBOUNDED ? 1n << 100n : q.hi_eff - q.e
      // The most the route caps let through now (moves into and out of venues are capped too).
      let capped = 1n << 100n
      for (const v of [p, q]) if (v.index !== VAULT_INDEX) capped = min(capped, v.route.cap - inFlightThrough(v.index, st.flights))
      const amounts: bigint[] = []
      for (const credit of [deficit, room, surplus, spare - fee, min(deficit, spare - fee), min(surplus, room), st.params.min_move]) {
        if (credit > 0n) amounts.push(min(credit + fee + q.backlog, capped), min(credit + fee, capped))
      }
      for (const raw of amounts) {
        const a = wholeUnits(max(min(raw, max(spare, 0n)), 0n))
        const r = plan(st, p.index, q.index, a)
        if (typeof r !== 'number' && (!best || r.gain > best.quote.gain)) best = { from: p.index, to: q.index, quote: r }
      }
    }
  }
  return best
}

/**
 * A move that the given law code refuses in this state, for the challenge's
 * ready-made attacks. Tries the pairs and amounts that usually hit the code.
 */
export function findRefused(st: HubState, code: number): { from: number; to: number; amount: bigint } | undefined {
  const sizes = [st.params.min_move * 5n, st.params.min_move * 10n, st.params.min_move * 2n]
  for (const p of st.pockets) {
    for (const q of st.pockets) {
      if (p.index === q.index) continue
      for (const amount of sizes) if (plan(st, p.index, q.index, amount) === code) return { from: p.index, to: q.index, amount }
    }
  }
  return undefined
}
