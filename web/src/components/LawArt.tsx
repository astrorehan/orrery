// One picture per law, drawn from Lumen's parts: the grid stage with its
// dashed guides and plus marks, paper coins, the clock face, band rails.
// Decorative: each card's text says the same thing in words.

import type { CSSProperties } from 'react'
import { Ban, UserRound } from 'lucide-react'
import { ClockFace } from '../lumen/components/ClockFace.tsx'
import { SPOKES, VAULT, VENUES, type PocketInfo } from '../data/config.ts'
import { ChainLogo } from './ChainLogo.tsx'

const ARC = SPOKES.find(s => s.name === 'arc') ?? SPOKES[0]

/** The grid stage: guides through a frame, a plus at each corner. */
function Grid({ frame }: { frame: [number, number, number, number] }) {
  const [x0, y0, x1, y1] = frame
  const style = { '--x0': x0 + '%', '--y0': y0 + '%', '--x1': x1 + '%', '--y1': y1 + '%' } as CSSProperties
  return (
    <span className="art-grid" style={style}>
      <i className="h0" /><i className="h1" /><i className="v0" /><i className="v1" />
      <b style={{ left: x0 + '%', top: y0 + '%' }} /><b style={{ left: x1 + '%', top: y0 + '%' }} />
      <b style={{ left: x0 + '%', top: y1 + '%' }} /><b style={{ left: x1 + '%', top: y1 + '%' }} />
    </span>
  )
}

/** Perimeter: the registered pockets inside the frame; an outside address is refused at its edge. */
function Perimeter() {
  const pockets: PocketInfo[] = [VAULT, ...SPOKES, ...VENUES]
  return (
    <>
      <Grid frame={[8, 18, 72, 82]} />
      <span className="art-cluster">{pockets.map(p => <ChainLogo key={p.name} info={p} size={p === VAULT ? 40 : 30} />)}</span>
      <i className="art-reach" />
      <span className="art-refused"><Ban size={14} strokeWidth={2.4} />101</span>
      <span className="art-stranger"><UserRound size={20} /></span>
    </>
  )
}

/** Conservation: money leaves one pocket and is in flight, against a deadline, until it lands. */
function Conservation() {
  return (
    <>
      <Grid frame={[30, 12, 70, 88]} />
      <svg className="art-path" viewBox="0 0 360 200" preserveAspectRatio="none">
        <path d="M44 140C96 30 264 30 316 140" />
      </svg>
      <span className="art-coin from"><ChainLogo info={VAULT} size={40} /></span>
      <span className="art-coin to"><ChainLogo info={ARC} size={40} /></span>
      <span className="art-clock"><ClockFace progress={0.62} /></span>
    </>
  )
}

/** Convergence: every pocket is pulled into its band; none is pushed out. */
function Convergence() {
  const rows: [PocketInfo, number, number][] = [[VAULT, 0.12, 0.42], [ARC, 0.9, 0.62], [SPOKES[1] ?? ARC, 0.18, 0.36]]
  return (
    <>
      <Grid frame={[6, 14, 94, 86]} />
      <span className="art-bands">
        {rows.map(([info, from, to]) => (
          <span key={info.name} className="art-band" style={{ '--from': from, '--to': to, '--lo': Math.min(from, to), '--len': Math.abs(to - from) } as CSSProperties}>
            <ChainLogo info={info} size={26} />
            <span className="art-rail"><i className="range" /><i className="ghost" /><i className="trail" /><i className="mark" /></span>
          </span>
        ))}
      </span>
    </>
  )
}

const ART = { 1: Perimeter, 2: Conservation, 3: Convergence }

export function LawArt({ law }: { law: 1 | 2 | 3 }) {
  const Art = ART[law]
  return <span className={`law-art law-art-${law}`} aria-hidden="true"><Art /></span>
}
