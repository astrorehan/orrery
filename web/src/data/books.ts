// The hub's books against the chains. At rest the hub counts exactly what
// exists (property P2): a spoke as its USDC on its own chain at its last
// receipt, a venue as the venue's balance for the hub, and the vault as the
// hub's USDC less the tips it owes movers. Pure, so the Treasury page,
// `npm run books` and the tests agree.

export interface BookPocket { name: string; e: bigint; kind: { tag: string } }

export type BookState =
  /** On chain is exactly what the hub counts (for the vault: plus the tips it owes). */
  | 'match'
  /** A flight to or from the pocket is open: the two sides settle when it lands. */
  | 'flight'
  /** A spoke holds more than its last receipt said: money paid in since, counted at the next receipt. */
  | 'paid-in'
  /** The pocket's own balance is not known (its RPC did not answer). */
  | 'unknown'
  /** Anything else. At rest this should never happen. */
  | 'differs'

export interface BookLine {
  name: string
  /** What the hub counts, in stroops; for the vault, with the tips it owes. */
  counted: bigint
  onChain?: bigint
  /** onChain - counted. */
  diff: bigint
  state: BookState
}

/**
 * Each pocket against its own contract's balance. `onChain(name)` gives
 * stroops: the hub's USDC for the vault, a spoke's USDC on its chain (times
 * 10), a venue's balance for the hub; undefined when unknown.
 */
export function books(
  pockets: BookPocket[],
  flights: { from: number; to: number }[],
  tipsOwed: bigint,
  onChain: (pocket: BookPocket) => bigint | undefined,
): BookLine[] {
  return pockets.map((p, i) => {
    const counted = p.kind.tag === 'Vault' ? p.e + tipsOwed : p.e
    const chain = onChain(p)
    if (chain === undefined) return { name: p.name, counted, diff: 0n, state: 'unknown' }
    const diff = chain - counted
    const state: BookState = flights.some(f => f.from === i || f.to === i) ? 'flight'
      : diff === 0n ? 'match'
      : diff > 0n && p.kind.tag === 'Spoke' ? 'paid-in'
      : 'differs'
    return { name: p.name, counted, onChain: chain, diff, state }
  })
}
