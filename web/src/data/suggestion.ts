// A local proposal can change when a payout gets close even if no balance
// changed. Re-evaluate on each state. Reuse a simulation only while the
// proposal and the two balances shown to the visitor still match.
import { bestMove } from './laws.ts'
import type { HubState, Pocket, Quote } from './model.ts'

const terms = (q: Quote) => [q.amount, q.credit, q.fee, q.gain, q.required, q.tip].join('/')
const inputs = (p: Pocket) => [p.name, p.e, p.w, p.backlog, p.lo_eff, p.hi_eff, p.band.sla_secs].join('/')

export function suggestion(state: HubState) {
  const best = bestMove(state)
  if (!best) return
  const from = state.pockets[best.from]
  const to = state.pockets[best.to]
  const key = [inputs(from), inputs(to), terms(best.quote)].join('|')
  return { from, to, key, expected: best.quote }
}

export type Suggestion = NonNullable<ReturnType<typeof suggestion>>

/** The destination's first credits can clear an overdue balance. Show the
 *  change in the contract's count, including the maximum fee, as in checkMove. */
export function projection({ from, to, expected }: Suggestion, confirmed: Quote) {
  if (terms(confirmed) !== terms(expected)) return
  const credit = confirmed.credit > to.backlog ? confirmed.credit - to.backlog : 0n
  return [
    { network: from, after: from.e - confirmed.amount },
    { network: to, after: to.e + credit },
  ]
}
