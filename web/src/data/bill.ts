// One shared bill, one owner-approved payout. All amounts are in stroops.
// Split whole cents. A giver can also put in less, or cover several shares.

import type { Card, Planned } from './desk.ts'
import { CENT, usdcExact } from './format.ts'
import { PEOPLE_MAX } from './kinds.ts'
import { counted, partyKey, type HubState, type Payee } from './model.ts'

/** The most the site approves for delivery to another network. */
export const FORWARD_FEE = 1_000_000n

/** A remainder of r cents makes exactly r shares a cent larger. */
function divide(total: bigint, count: number) {
  const cents = total / CENT
  const low = cents / BigInt(count) * CENT
  const extra = Number(cents % BigInt(count))
  return { count, low, high: extra ? low + CENT : low, extra }
}

/** When the owner paid the bill already, they take the first share off
 *  before asking the others. The owner takes the first odd cent too. */
export function splitBill(total: bigint, people: number, reimburse: boolean, fee = 0n) {
  if (!Number.isInteger(people) || people < 2 || people > PEOPLE_MAX ||
      total <= 0n || total % CENT || fee < 0n || fee % CENT || (reimburse && fee)) return
  const group = divide(total + fee, people)
  if (!group.low) return
  const own = reimburse ? group.high : 0n
  const amount = total - own
  const goal = amount + fee
  return { total, people, own, amount, fee, goal, shares: divide(goal, reimburse ? people - 1 : people) }
}

export type Bill = NonNullable<ReturnType<typeof splitBill>>

export function billCard(name: string, bill: Bill): Card {
  const { total, people, own, fee, goal, shares } = bill
  const about = `${usdcExact(total)} USDC split ${people} ways.` +
    (own ? ` The owner’s share is ${usdcExact(own)}.` : fee ? ` Plus up to ${usdcExact(fee)} for delivery.` : '')
  return { name, about, kind: 'pool', goal, shares: shares.count }
}

/** A future date lets a group approve before collecting. With due = 0 the
 *  desk would try to pay from the empty treasury in the same transaction. */
export function billPayout(label: string, bill: Bill, payee: Payee, now: bigint): Planned {
  return { label, payee, amount: bill.amount, maxFee: bill.fee, due: now + 60n, every: 0n, count: 1 }
}

/** Only the first, single payment of a fresh bill treasury gets a collection
 *  link. If the owner changes the plan, fall back to the ordinary receipt. */
export function collection(card?: Card, state?: HubState) {
  if (!card?.shares || !Number.isInteger(card.shares) || card.shares < 1 || card.shares > PEOPLE_MAX ||
      card.kind !== 'pool' || !state || state.obligations.length !== 1 ||
      state.pockets.length !== 1 || card.goal % CENT || card.goal < BigInt(card.shares) * CENT) return
  const [o] = state.obligations
  if (o.id !== 1n || o.left !== 1 || o.every || o.amount + o.max_fee !== card.goal) return
  const shares = divide(card.goal, card.shares)
  const pot = counted(state)
  const gap = pot < card.goal ? card.goal - pot : 0n
  // Give the extra cents to the first contributors. Smaller deposits and
  // incoming delivery fees can leave a fraction of a cent at the end.
  const next = pot < shares.high * BigInt(shares.extra) ? shares.high : shares.low
  const limit = (gap + 9n) / 10n * 10n
  return { o, shares, pot, gap, limit, ask: limit < next ? limit : next, goal: card.goal }
}

export type Collection = NonNullable<ReturnType<typeof collection>>

/** Compare the open form with a fresh reading before sending. A contribution
 *  still goes to the shared pot, so two simultaneous gifts can overlap. */
export function checkContribution(shown: Collection, current: Collection | undefined, amount: bigint) {
  if (!current || current.o.id !== shown.o.id || current.goal !== shown.goal || current.shares.count !== shown.shares.count ||
      current.o.amount !== shown.o.amount || current.o.due !== shown.o.due || partyKey(current.o.payee) !== partyKey(shown.o.payee)) {
    return 'The plan changed. Check the bill again.'
  }
  if (!current.gap) return 'The pot already covers the bill.'
  if (amount > current.limit) return `Only ${usdcExact(current.limit)} USDC is still needed.`
  if (amount === shown.ask && current.ask !== shown.ask) return 'Another contribution changed the split. Check the new share.'
}
