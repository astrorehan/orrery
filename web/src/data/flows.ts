// The Treasury Graph's numbers, from the hub's own events: where money went
// in a window of time (flows), and the books at each checkpoint (balances).
// Pure functions of events and state, so the page and the tests agree.

import { big, type ChainEvent, type HubState } from './model.ts'

/** Parties outside the treasury, drawn as nodes next to the pockets. */
export const CUSTOMERS = 'customers'
export const PAYEES = 'payees'
export const MOVERS = 'movers'

export type Group = 'vault' | 'venue' | 'spoke'

export interface Edge {
  from: string
  to: string
  amount: bigint
  /** Moves, payments or receipts behind the amount. */
  count: number
  /** Unix seconds of the latest one. */
  last: number
}

export interface Flows {
  edges: Edge[]
  /** Money that reached the treasury from outside, per pocket it reached. */
  paidIn: Map<string, bigint>
  /** Of that, USDC sent straight to the vault (no CCTP, no hub event): funding, donations, a retired hub's last payout. */
  direct: bigint
  /** Payouts, per payee (a Stellar address, or "domain:address" for CCTP). */
  paidOut: Map<string, bigint>
  /** What CCTP payouts may spend on fees: the hub burns amount + max_fee. */
  payoutFees: bigint
  tips: bigint
  /** Money moved between pockets (a spoke-to-spoke move counts once). */
  moved: bigint
  moves: number
  /** Interest a venue earned in the window, when the books allow working it out. */
  earned: Map<string, bigint>
}

const time = (e: ChainEvent) => Date.parse(e.closedAt) / 1000

/** A USDC `transfer` event's amount: an i128, or a map with `amount` when the payee is muxed. */
export const transferAmount = (e: ChainEvent) => big(e.data.amount ?? e.data.value)

export const sum = (values: Iterable<bigint>) => {
  let total = 0n
  for (const v of values) total += v
  return total
}

/** Which group each pocket belongs to, from the live state. */
export function groups(state: HubState | undefined): Map<string, Group> {
  const map = new Map<string, Group>()
  for (const p of state?.pockets ?? []) map.set(p.name, p.kind.tag === 'Vault' ? 'vault' : p.kind.tag === 'Venue' ? 'venue' : 'spoke')
  return map
}

/** A payee as one key: the Stellar address, or "domain:address" on another chain. */
function payeeKey(value: unknown): string {
  const [tag, body] = (value as [string, Record<string, unknown> | string]) ?? []
  if (tag === 'Stellar') return String(body)
  if (tag === 'Cctp' && body && typeof body === 'object') {
    const address = body.address instanceof Uint8Array
      ? '0x' + Array.from(body.address, b => b.toString(16).padStart(2, '0')).join('').replace(/^0{24}/, '')
      : String(body.address ?? '')
    return `${Number(body.domain)}:${address}`
  }
  return 'payee'
}

/**
 * Money that reached each spoke from outside the treasury, one entry per
 * fresh receipt: the change in its balance, less what the hub pushed to it,
 * plus what it sent home. Invoices paid with pay() show up here (and so does
 * any CCTP fee the hub budgeted for a push but was not charged).
 */
export function spokeInflows(events: ChainEvent[]): { pocket: string; amount: bigint; at: number }[] {
  const last = new Map<string, { bal: bigint; inMin: bigint; out: bigint }>()
  const found: { pocket: string; amount: bigint; at: number }[] = []
  for (const e of events) {
    if (e.name !== 'receipt' || !e.data.fresh) continue
    const pocket = String(e.topics[0])
    const now = { bal: big(e.data.bal), inMin: big(e.data.in_min_total), out: big(e.data.out_total) }
    const before = last.get(pocket) ?? { bal: 0n, inMin: 0n, out: 0n }
    last.set(pocket, now)
    const amount = now.bal - before.bal - (now.inMin - before.inMin) + (now.out - before.out)
    if (amount > 0n) found.push({ pocket, amount, at: time(e) })
  }
  return found
}

/**
 * Where money went from `since` (unix seconds; undefined for the hub's whole
 * life) until now. A move between two spokes passes through the vault, so it
 * is drawn as two legs: spoke → vault → spoke.
 */
export function flows(events: ChainEvent[], state: HubState | undefined, since?: number): Flows {
  const kinds = groups(state)
  const vault = state?.pockets.find(p => p.kind.tag === 'Vault')?.name ?? 'vault'
  const edges = new Map<string, Edge>()
  const add = (from: string, to: string, amount: bigint, at: number) => {
    if (amount <= 0n) return
    const key = `${from}>${to}`
    const edge = edges.get(key)
    if (edge) {
      edge.amount += amount
      edge.count++
      edge.last = Math.max(edge.last, at)
    } else edges.set(key, { from, to, amount, count: 1, last: at })
  }
  const inWindow = (e: ChainEvent) => since === undefined || time(e) >= since
  const redirected = new Set(events.filter(e => e.name === 'redirected').map(e => String(e.topics[0])))
  const paidIn = new Map<string, bigint>()
  const paidOut = new Map<string, bigint>()
  let tips = 0n
  let moved = 0n
  let moves = 0
  let payoutFees = 0n
  let direct = 0n
  // A venue paying back a withdrawal is a move, already counted as one.
  const venues = new Set((state?.pockets ?? []).flatMap(p => (p.kind.tag === 'Venue' ? [p.kind.address] : [])))

  for (const e of events) {
    if (!inWindow(e)) continue
    const at = time(e)
    const d = e.data
    switch (e.name) {
      case 'moved': {
        const from = String(d.from)
        const to = String(d.to)
        const amount = big(d.amount)
        moved += amount
        moves++
        if (kinds.get(from) === 'spoke' && kinds.get(to) === 'spoke') {
          add(from, vault, amount, at)
          if (!redirected.has(String(d.id))) add(vault, to, amount, at)
        } else add(from, to, amount, at)
        break
      }
      case 'evacuated':
        add(String(e.topics[0]), vault, big(d.amount), at)
        break
      case 'inflow':
        add(CUSTOMERS, vault, big(d.amount), at)
        paidIn.set(vault, (paidIn.get(vault) ?? 0n) + big(d.amount))
        break
      case 'paid': {
        const key = payeeKey(d.payee)
        // A payout to another chain burns its fee budget too.
        const fee = Array.isArray(d.payee) && d.payee[0] === 'Cctp' ? big(d.max_fee) : 0n
        add(vault, PAYEES, big(d.amount) + fee, at)
        paidOut.set(key, (paidOut.get(key) ?? 0n) + big(d.amount))
        payoutFees += fee
        break
      }
      case 'tip_claimed':
        add(vault, MOVERS, big(d.amount), at)
        tips += big(d.amount)
        break
      case 'transfer': {
        if (venues.has(String(e.topics[0]))) break
        const amount = transferAmount(e)
        add(CUSTOMERS, vault, amount, at)
        paidIn.set(vault, (paidIn.get(vault) ?? 0n) + amount)
        direct += amount
        break
      }
    }
  }
  for (const r of spokeInflows(events)) {
    if (since !== undefined && r.at < since) continue
    add(CUSTOMERS, r.pocket, r.amount, r.at)
    paidIn.set(r.pocket, (paidIn.get(r.pocket) ?? 0n) + r.amount)
  }
  return {
    edges: [...edges.values()].sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0)),
    paidIn,
    direct,
    paidOut,
    payoutFees,
    tips,
    moved,
    moves,
    earned: earned(events, state, since),
  }
}

/**
 * Interest each venue earned since `since`: its value now, less its value at
 * the last checkpoint before the window (or nothing, if the window starts
 * before the venue was registered), less the money moved in since then.
 * Unknown when neither is in the events.
 */
export function earned(events: ChainEvent[], state: HubState | undefined, since?: number): Map<string, bigint> {
  const out = new Map<string, bigint>()
  for (const p of state?.pockets ?? []) {
    if (p.kind.tag !== 'Venue') continue
    let start = -1
    let base = 0n
    // The whole life of the hub starts from the venue's registration, at zero.
    for (let i = 0; since !== undefined && i < events.length; i++) {
      const e = events[i]
      if (time(e) > since) break
      if (e.name === 'checkpoint') {
        const mark = (e.data.pockets as { pocket: unknown; e: unknown }[] | undefined)?.find(m => String(m.pocket) === p.name)
        if (mark) {
          start = i
          base = big(mark.e)
        }
      }
    }
    if (start < 0) {
      // No checkpoint before the window: only a window that starts before the
      // venue existed has a known starting value, zero.
      const born = events.findIndex(e => e.name === 'pocket' && String(e.topics[0]) === p.name)
      if (born < 0 || (since !== undefined && time(events[born]) < since)) continue
      start = born
    }
    let net = 0n
    for (let i = start + 1; i < events.length; i++) {
      const e = events[i]
      if (e.name !== 'moved') continue
      if (String(e.data.to) === p.name) net += big(e.data.amount)
      if (String(e.data.from) === p.name) net -= big(e.data.amount)
    }
    out.set(p.name, p.e - base - net)
  }
  return out
}

export interface Mark { name: string; e: bigint; lo: bigint; hi: bigint }

export interface BalancePoint {
  /** Unix seconds. */
  t: number
  vault: bigint
  venue: bigint
  spoke: bigint
  d: bigint
  pockets: Mark[]
  /** The live state, not a checkpoint. */
  live?: boolean
  tx?: string
}

function point(t: number, pockets: Mark[], d: bigint, kinds: Map<string, Group>): BalancePoint {
  const by: Record<Group, bigint> = { vault: 0n, venue: 0n, spoke: 0n }
  for (const m of pockets) by[kinds.get(m.name) ?? 'spoke'] += m.e
  return { t, ...by, d, pockets }
}

/** The books at every checkpoint, then the live state as the last point. */
export function balanceSeries(events: ChainEvent[], state: HubState | undefined): BalancePoint[] {
  const kinds = groups(state)
  const points: BalancePoint[] = []
  for (const e of events) {
    if (e.name !== 'checkpoint') continue
    const marks = ((e.data.pockets as Record<string, unknown>[] | undefined) ?? []).map(m => ({
      name: String(m.pocket), e: big(m.e), lo: big(m.lo), hi: big(m.hi),
    }))
    points.push({ ...point(time(e), marks, big(e.data.d), kinds), tx: e.txHash })
  }
  if (state) {
    const marks = state.pockets.map(p => ({ name: p.name, e: p.e, lo: p.lo_eff, hi: p.hi_eff }))
    const now = Number(state.now)
    if (!points.length || now > points[points.length - 1].t) points.push({ ...point(now, marks, state.d, kinds), live: true })
  }
  return points
}
