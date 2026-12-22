// Measured on chain: how long flights took to land on each rail, how many
// landed on time, and what the laws refused. Pure functions of the hub's
// events, shared by the Treasury page and `npm run stats` (ts/stats.ts).

import type { ChainEvent } from './model.ts'

export interface Rail {
  /** The spoke at the far end ("arc"), or both ends of a spoke-to-spoke move ("arc>base"). */
  rail: string
  /** Out of the vault, home to it, or from one spoke to another through it. */
  way: 'out' | 'home' | 'across'
  landed: number
  onTime: number
  /** Seconds from each move to its landing, smallest first. */
  seconds: number[]
}

export interface Measured {
  /** Accepted moves (flights and moves settled at once). */
  moves: number
  /** Moves into or out of a venue: they land in the transaction that makes them. */
  atOnce: number
  rails: Rail[]
  /** Moves refused on chain, by law: 1 Perimeter, 3 Convergence, 4 Capacity. */
  refused: Map<number, number>
  /** Flights that landed after their deadline (no tip), and rails the breaker quarantined. */
  late: number
  quarantines: number
  /** Payouts paid (each instalment counts), and payouts the guardian vetoed. */
  paid: number
  vetoed: number
  /**
   * Seconds from each instalment's due time to its payment, smallest first.
   * Only hubs from v3 on put the due time in the event.
   */
  paidAfter: number[]
  /** Unix seconds of the first and last event counted. */
  from?: number
  to?: number
}

const time = (e: ChainEvent) => Date.parse(e.closedAt) / 1000

/** The middle value of a sorted list (the lower one of the two middles). */
export const median = (sorted: number[]) => (sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : undefined)

export function measured(events: ChainEvent[], vault = 'vault'): Measured {
  const moves = new Map<string, { from: string; to: string; at: number; tx: string }>()
  const rails = new Map<string, Rail>()
  const refused = new Map<number, number>()
  let atOnce = 0
  let late = 0
  let quarantines = 0
  let paid = 0
  let vetoed = 0
  const paidAfter: number[] = []
  for (const e of events) {
    switch (e.name) {
      case 'moved':
        moves.set(String(e.data.id), { from: String(e.data.from), to: String(e.data.to), at: time(e), tx: e.txHash })
        break
      case 'landed': {
        const move = moves.get(String(e.topics[0]))
        if (!e.data.on_time) late++
        // A flight whose move came before these events cannot be timed.
        if (!move) break
        if (move.tx === e.txHash) {
          atOnce++
          break
        }
        const way = move.from === vault ? 'out' : move.to === vault ? 'home' : 'across'
        const rail = way === 'out' ? move.to : way === 'home' ? move.from : `${move.from}>${move.to}`
        const key = `${way}:${rail}`
        const r = rails.get(key) ?? { rail, way, landed: 0, onTime: 0, seconds: [] }
        r.landed++
        if (e.data.on_time) r.onTime++
        r.seconds.push(Math.max(0, Math.round(time(e) - move.at)))
        rails.set(key, r)
        break
      }
      case 'rejected': {
        const law = Math.floor(Number(e.topics[1]) / 100)
        refused.set(law, (refused.get(law) ?? 0) + 1)
        break
      }
      case 'quarantined':
        quarantines++
        break
      case 'paid': {
        paid++
        const due = e.data.due === undefined ? NaN : Number(e.data.due)
        if (due > 0) paidAfter.push(Math.max(0, Math.round(time(e) - due)))
        break
      }
      case 'vetoed':
        vetoed++
        break
    }
  }
  for (const r of rails.values()) r.seconds.sort((a, b) => a - b)
  paidAfter.sort((a, b) => a - b)
  const order = { out: 0, home: 1, across: 2 }
  return {
    moves: moves.size,
    atOnce,
    rails: [...rails.values()].sort((a, b) => order[a.way] - order[b.way] || (median(a.seconds) ?? 0) - (median(b.seconds) ?? 0)),
    refused,
    late,
    quarantines,
    paid,
    vetoed,
    paidAfter,
    from: events.length ? time(events[0]) : undefined,
    to: events.length ? time(events[events.length - 1]) : undefined,
  }
}

/** Every hub's numbers as one: lists of seconds merged, counts added. */
export function combine(all: Measured[]): Measured {
  const rails = new Map<string, Rail>()
  const refused = new Map<number, number>()
  const out: Measured = { moves: 0, atOnce: 0, rails: [], refused, late: 0, quarantines: 0, paid: 0, vetoed: 0, paidAfter: [] }
  for (const m of all) {
    out.moves += m.moves
    out.atOnce += m.atOnce
    out.late += m.late
    out.quarantines += m.quarantines
    out.paid += m.paid
    out.vetoed += m.vetoed
    out.paidAfter = [...out.paidAfter, ...m.paidAfter].sort((a, b) => a - b)
    for (const [law, n] of m.refused) refused.set(law, (refused.get(law) ?? 0) + n)
    for (const r of m.rails) {
      const key = `${r.way}:${r.rail}`
      const into = rails.get(key) ?? { rail: r.rail, way: r.way, landed: 0, onTime: 0, seconds: [] }
      into.landed += r.landed
      into.onTime += r.onTime
      into.seconds = [...into.seconds, ...r.seconds].sort((a, b) => a - b)
      rails.set(key, into)
    }
    if (m.from !== undefined) out.from = Math.min(out.from ?? m.from, m.from)
    if (m.to !== undefined) out.to = Math.max(out.to ?? m.to, m.to)
  }
  const order = { out: 0, home: 1, across: 2 }
  out.rails = [...rails.values()].sort((a, b) => order[a.way] - order[b.way] || (median(a.seconds) ?? 0) - (median(b.seconds) ?? 0))
  return out
}
