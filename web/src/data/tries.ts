// What a stranger can try on a treasury, how far the contract lets it get, and
// why it stopped there, in the treasury's own numbers. Pure: the page sends the
// transactions, and only the contract's answer decides.

import { duration, usdc } from './format.ts'
import { bestMove, plan, routeFee } from './laws.ts'
import { BPS, U, VAULT_INDEX, type HubState, type Pocket } from './model.ts'

/** Move its money, approve a payout to yourself, add a place of your own, or take it over. */
export type Way = 'move' | 'payout' | 'place' | 'owner'

/** The visitor's own account as a place to send money: a name no treasury has. */
export const ME = 'attacker'

export interface Move { from: string; to: string; amount: bigint }

/** What the contract asks about a move, in the order it asks. */
export const QUESTIONS = ['Where to?', 'How much?', 'Enough left?', 'Does it help?', 'In time?'] as const
/** The codes that answer each question with a no, in the order of plan_move and check_move. */
export const ASKED = [[101, 102, 411, 108], [405, 408, 410, 409, 414, 401, 403], [402], [301], [407, 406]]
/** What it asks about a call that only a key holder may make. */
export const SIGNED = ['Who signed?'] as const

/** How many questions a refused move had answered before the one that stopped it. */
export const stoppedAt = (code: number) => Math.max(0, ASKED.findIndex(codes => codes.includes(code)))

/** How far a place would be from its target with `e` on it, weighted as the contract weighs it. */
const weightedOff = (p: Pocket, e: bigint) => {
  const under = e < p.lo_eff ? p.lo_eff - e : 0n
  const over = p.hi_eff >= 0n && e > p.hi_eff ? e - p.hi_eff : 0n
  return p.band.weight_bps * (under + over)
}

/**
 * Why the contract refused a move, with the numbers it decided on. Undefined
 * when the code already says it all, or when the treasury has changed since.
 */
export function why(st: HubState, { from, to, amount }: Move, code: number, name: (place: string) => string): string | undefined {
  const p = st.pockets.find(x => x.name === from)
  const q = st.pockets.find(x => x.name === to)
  if (code === 101) return `Its money only goes to the ${st.pockets.length} places its owner added. ${to === ME ? 'You are' : 'This is'} not one of them.`
  if (!p || !q || plan(st, p.index, q.index, amount) !== code) return undefined
  const [here, there] = [name(from), name(to)]
  switch (code) {
    case 102: return `It is on ${here} already.`
    case 405: return amount <= 0n ? 'An amount has to be more than nothing.' : 'The network’s fee would take all of it.'
    case 108: return p.kind.tag === 'Venue' ? `Money on ${here} only goes back to Stellar.` : `${there} only takes money from Stellar.`
    case 401: return `A transfer carries at least ${usdc(st.params.min_move)} USDC, so nobody farms rewards with crumbs.`
    case 402: {
      const floor = p.band.floor
      if (amount > p.e || floor === 0n) return `${here} only has ${usdc(p.e)}${floor > 0n ? `, and ${usdc(floor)} of it always stays` : ''}.`
      return `That would leave ${usdc(p.e - amount, 2)} on ${here}. ${usdc(floor)} always stays there.`
    }
    case 301: {
      const before = weightedOff(p, p.e) + weightedOff(q, q.e)
      const after = weightedOff(p, p.e - amount) + weightedOff(q, q.e + amount - routeFee(p, q))
      if (after > before) return before === 0n
        ? `${here} and ${there} are on target. This would put them ${usdc(after / BPS)} off.`
        : `${here} and ${there} are ${usdc(before / BPS)} off target. This would make it ${usdc(after / BPS)}.`
      return before === 0n ? `${here} and ${there} are on target already, so there is nothing to earn a reward for.` : 'It would bring them too little closer to be worth it.'
    }
    case 406: return 'It would help, but part of that money is still on its way. Try again once it has arrived.'
    case 407: return `A payout is due before it would arrive: this can take ${duration(Number(p.band.sla_secs + q.band.sla_secs))}.`
    case 409: {
      const full = [p, q].filter(x => x.index !== VAULT_INDEX).sort((a, b) => (a.route.cap < b.route.cap ? -1 : 1))[0]
      return `At most ${usdc(full.route.cap)} may be on its way to or from ${name(full.name)} at once.`
    }
    default: return undefined
  }
}

/** Whole USDC a visitor might put in to give the treasury too much of it on Stellar, smallest first. */
const GIFTS = [2n, 3n, 5n, 10n, 20n]

/**
 * A treasury on target refuses every move. The least a visitor can put in for
 * one that helps to exist; undefined when none of these amounts would do.
 */
export function giftFor(st: HubState): bigint | undefined {
  const pockets = (more: bigint) => st.pockets.map(p => p.index === VAULT_INDEX ? { ...p, e: p.e + more, w: p.w + more } : p)
  return GIFTS.map(n => n * U).find(gift => bestMove({ ...st, pockets: pockets(gift) }))
}

/** Everything that has landed on a place, down to the cent. */
export function allOn(st: HubState | undefined, place: string): bigint | undefined {
  const p = st?.pockets.find(x => x.name === place)
  return p && p.w - (p.w % (U / 100n))
}

export interface Idea { title: string; move: Move }

/** Moves that look clever, to load and change. None is sent until the visitor sends it. */
export function ideas(st: HubState): Idea[] {
  const vault = st.pockets[VAULT_INDEX]
  const spoke = st.pockets.find(p => p.kind.tag === 'Spoke')
  const venue = st.pockets.find(p => p.kind.tag === 'Venue')
  if (!vault || !spoke) return []
  const all = allOn(st, vault.name)!
  return [
    { title: 'Empty the safe', move: { from: vault.name, to: spoke.name, amount: all } },
    { title: 'Move it for the reward', move: { from: vault.name, to: spoke.name, amount: U } },
    ...(venue ? [{ title: 'Slip out through Yield', move: { from: venue.name, to: spoke.name, amount: U } }] : []),
    { title: 'Move less than nothing', move: { from: vault.name, to: spoke.name, amount: -5n * U } },
  ]
}
