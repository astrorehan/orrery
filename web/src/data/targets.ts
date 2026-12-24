// What an owner chooses for a network, as the contract's numbers. Pure, so
// web/test/targets.test.ts checks them against the contract's own rules.

import { usdc } from './format.ts'
import { BPS, U, type Band, type Params, type Pocket } from './model.ts'
import { parseUsdc6 } from './wallet.ts'

/**
 * A network weighs half as much as Stellar. Payouts leave from Stellar, so a
 * payout ahead always outweighs a network's target, and money comes home for
 * it even when that leaves the network short.
 */
export const HALF = BPS / 2n

/** The most that travels to or from a network at once: a whole target, twice over, and never less than 100 USDC. */
export const mostOnItsWay = (hi: bigint) => (2n * hi > 100n * U ? 2n * hi : 100n * U)

/** The rules' bands with one network's target changed. */
export const withTarget = (pockets: Pick<Pocket, 'name' | 'band'>[], name: string, lo: bigint, hi: bigint): Band[] =>
  pockets.map(p => (p.name === name ? { ...p.band, lo, hi, floor: p.band.floor < lo ? p.band.floor : lo } : p.band))

/** One transfer earns 1% of the good it does, at most this. */
export const A_TRANSFER = U / 20n
const ONE_PERCENT = 10_000n

/** The rules with this much a day for helpers; none turns rewards off. */
export const withReward = (params: Params, aDay: bigint): Params => ({
  ...params,
  tip_budget: aDay,
  tip_rate_ppm: aDay > 0n ? ONE_PERCENT : 0n,
  tip_cap: aDay < A_TRANSFER ? aDay : A_TRANSFER,
})

export interface Target { lo: bigint; hi: bigint }

/** `"2.5"` in stroops, zero included; undefined for anything else. */
export function stroopsFrom(text: string): bigint | undefined {
  if (/^\s*(0+([.,]0*)?|[.,]0+)\s*$/.test(text)) return 0n
  const units = parseUsdc6(text)
  return units === undefined ? undefined : units * 10n
}

/**
 * A target as typed: at least `lo`, home above `hi`. Left empty, `hi` is
 * twice `lo`. Otherwise, what is wrong with which field. `least` is the
 * smallest transfer the treasury makes: it would never fill a smaller target.
 */
export function targetFrom(loText: string, hiText: string, least: bigint): { target?: Target; lo?: string; hi?: string } {
  const lo = stroopsFrom(loText)
  if (lo === undefined) return { lo: 'An amount, or 0' }
  if (lo > 0n && lo < least) return { lo: `0, or at least ${usdc(least)}` }
  const hi = hiText.trim() ? stroopsFrom(hiText) : 2n * lo
  if (hi === undefined) return { hi: 'An amount, or nothing' }
  if (hi < lo) return { hi: 'Not less than what stays there' }
  return { target: { lo, hi } }
}
