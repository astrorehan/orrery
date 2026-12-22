// A pocket as a world: a glossy planet rendered with the icons (art/render.py)
// whose paper plate carries the chain's own mark. The hub is a safe. Decorative:
// whatever holds a world names the pocket in words.

import { Sprout } from 'lucide-react'
import type { CSSProperties } from 'react'
import type { PocketInfo } from '../data/config.ts'
import { chainMark } from './ChainLogo.tsx'
import arbitrum from '../assets/3d/world-arbitrum.webp'
import arc from '../assets/3d/world-arc.webp'
import base from '../assets/3d/world-base.webp'
import ethereum from '../assets/3d/world-ethereum.webp'
import hub from '../assets/3d/hub.webp'
import optimism from '../assets/3d/world-optimism.webp'
import planet from '../assets/3d/planet.webp'
import polygon from '../assets/3d/world-polygon.webp'
import '../styles/world.css'

const BY_DOMAIN: Record<number, string> = { 0: ethereum, 2: optimism, 3: arbitrum, 6: base, 7: polygon, 26: arc }

/** Without a `size`, a world fills whatever holds it. */
export function World({ info, size, className = '' }: { info: Pick<PocketInfo, 'kind' | 'domain'>; size?: number; className?: string }) {
  const venue = info.kind === 'venue'
  const src = info.kind === 'stellar' ? hub : venue ? planet : BY_DOMAIN[info.domain] ?? arbitrum
  const mark = info.kind === 'evm' ? chainMark(info) : undefined
  return (
    <span className={`world ${className}`.trim()} data-kind={info.kind} style={size ? { '--world': size + 'px' } as CSSProperties : undefined} aria-hidden="true">
      <img src={src} alt="" draggable={false} decoding="async" />
      {mark && <img className="world-mark" src={mark} alt="" draggable={false} />}
      {info.kind === 'evm' && !mark && <Sprout className="world-mark" />}
    </span>
  )
}
