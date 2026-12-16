// One picture per owner promise, from Lumen's parts: a paper mandate with a
// passkey seal, the clock face, a glowing orb, a ringed planet.
// Decorative: each card's text says the same thing in words.

import { Check, FingerprintPattern, KeyRound } from 'lucide-react'
import { ClockFace } from '../lumen/components/ClockFace.tsx'
import { Orb } from '../lumen/components/Glass.tsx'
import { SPOKES, VAULT, VENUES } from '../data/config.ts'
import { ChainLogo } from './ChainLogo.tsx'

const spoke = (name: string) => SPOKES.find(s => s.name === name) ?? SPOKES[0]

function Mandate() {
  const rows = [VAULT, spoke('arc'), spoke('base')]
  return (
    <span className="art-paper">
      <b>Mandate</b>
      {rows.map((info, i) => (
        <span key={info.name} className="art-paper-row">
          <ChainLogo info={info} size={16} />
          <i style={{ marginLeft: `${12 + i * 9}%`, width: `${40 - i * 6}%` }} />
        </span>
      ))}
      <span className="art-seal"><Orb tone="accent"><FingerprintPattern /></Orb></span>
    </span>
  )
}

function Payout() {
  return (
    <span className="art-due">
      <ClockFace progress={0.78} />
      <span className="art-due-coin"><ChainLogo info={spoke('base')} size={34} /><i><Check size={11} strokeWidth={3.4} /></i></span>
    </span>
  )
}

function Passkey() {
  return (
    <span className="art-passkey">
      <Orb tone="accent"><FingerprintPattern /></Orb>
      <span className="art-oldkey"><KeyRound size={17} /></span>
    </span>
  )
}

function Venue() {
  const venue = VENUES[0]
  return (
    <span className="art-venue">
      <span className="art-planet"><i /></span>
      {venue?.aprBps !== undefined && <span className="art-apr">{venue.aprBps / 100}% APR{venue.mock && <i>Mock</i>}</span>}
    </span>
  )
}

const ART = { mandate: Mandate, payout: Payout, passkey: Passkey, venue: Venue }
export type OwnerArtKind = keyof typeof ART

export function OwnerArt({ kind }: { kind: OwnerArtKind }) {
  const Art = ART[kind]
  return <span className="owner-art" aria-hidden="true"><Art /></span>
}
