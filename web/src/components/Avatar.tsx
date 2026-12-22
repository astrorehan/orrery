// A person as a coloured disc with their initial. The colour comes from the
// address, so two people of one name still look different.

import type { CSSProperties } from 'react'
import { UserRound } from 'lucide-react'
import { ChainLogo } from './ChainLogo.tsx'
import type { Payee } from '../data/model.ts'
import '../styles/avatar.css'

/** Lumen's blues, and the gold and green of the icons. */
const HUES = [['#8fd0ff', '#2f7bf0'], ['#a9b4ff', '#5266ea'], ['#8df0ff', '#1b93dc'], ['#ffe08a', '#e79a12'], ['#8df0b8', '#17a45c'], ['#ffb3a8', '#ee4a3f']]

function hue(seed: string) {
  let n = 0
  for (const c of seed) n = (n * 31 + c.charCodeAt(0)) >>> 0
  return HUES[n % HUES.length]
}

export function Avatar({ name, seed, size, on }: {
  name?: string
  /** What the colour comes from; an address, when there is one. */
  seed: string
  /** Without it, the disc fills what holds it. */
  size?: number
  /** The network the person is on, when it is not Stellar. */
  on?: Payee
}) {
  const [from, to] = hue(seed)
  const initial = [...(name ?? '').trim()][0]
  return (
    <span className="avatar" style={{ '--avatar': size ? size + 'px' : undefined, '--from': from, '--to': to } as CSSProperties} aria-hidden="true">
      {initial ? initial.toUpperCase() : <UserRound />}
      {on?.tag === 'Cctp' && <ChainLogo info={{ kind: 'evm', domain: on.domain }} size={Math.round((size ?? 40) * 0.46)} />}
    </span>
  )
}
