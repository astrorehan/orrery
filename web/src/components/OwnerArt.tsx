// One glossy picture per owner promise (Icon3D), on Lumen's grid stage.
// Decorative: each card's text says the same thing in words.

import { VENUES } from '../data/config.ts'
import { Icon3D, type IconName } from './Icon3D.tsx'

export type OwnerArtKind = Extract<IconName, 'mandate' | 'calendar' | 'invoice' | 'guardian' | 'passkey' | 'planet'>

export function OwnerArt({ kind }: { kind: OwnerArtKind }) {
  const venue = kind === 'planet' ? VENUES[0] : undefined
  return (
    <span className="owner-art" aria-hidden="true">
      <Icon3D name={kind} size={112} />
      {venue?.aprBps !== undefined && <span className="art-apr">{venue.aprBps / 100}% APR{venue.mock && <i>Mock</i>}</span>}
    </span>
  )
}
