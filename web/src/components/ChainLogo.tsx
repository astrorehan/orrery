import { Sprout } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { PocketInfo } from '../data/config.ts'
import arbitrum from '../assets/chains/arbitrum.svg'
import arc from '../assets/chains/arc.svg'
import avalanche from '../assets/chains/avalanche.svg'
import base from '../assets/chains/base.svg'
import ethereum from '../assets/chains/ethereum.svg'
import optimism from '../assets/chains/optimism.svg'
import polygon from '../assets/chains/polygon.svg'
import stellar from '../assets/chains/stellar.svg'

// Network marks from web3icons (MIT). Each is its owner's trademark and
// only names the chain a pocket lives on.
const BY_DOMAIN: Record<number, string> = { 0: ethereum, 1: avalanche, 2: optimism, 3: arbitrum, 6: base, 7: polygon, 26: arc, 27: stellar }

/** A pocket's chain mark on a paper disc; a venue gets Lumen's sprout instead. */
export function ChainLogo({ info, size = 18 }: { info: Pick<PocketInfo, 'kind' | 'domain'>; size?: number }) {
  const style = { '--logo': size + 'px' } as CSSProperties
  if (info.kind === 'venue') return <span className="chain-logo venue" style={style} aria-hidden="true"><Sprout /></span>
  const src = info.kind === 'stellar' ? stellar : BY_DOMAIN[info.domain]
  if (!src) return null
  return <span className="chain-logo" style={style} aria-hidden="true"><img src={src} alt="" /></span>
}
