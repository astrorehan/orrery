// The three laws as one pinned scene that the page's scroll plays: a magnet at
// the wall, a coin in flight against its clock, worlds pulled into their bands.
// The scenes are pictures of the rules, not live data; the counts beside them
// are. With motion off, or on a short screen, the three stand still in a row.

import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { ArrowRight } from 'lucide-react'
import { ClockFace } from '../lumen/components/ClockFace.tsx'
import { SPOKES, VAULT, VENUES } from '../data/config.ts'
import { Icon3D } from './Icon3D.tsx'
import { World } from './World.tsx'
import '../styles/laws.css'

const LAWS = [
  { law: 1, name: 'Nothing gets out.', line: 'A helper can send money to the treasury’s own networks, and nowhere else.' },
  { law: 2, name: 'Nothing gets lost.', line: 'Money on its way stays counted, with a deadline to arrive by.' },
  { law: 3, name: 'Nothing gets wasted.', line: 'A move has to bring the networks closer to the owner’s targets, by more than it costs.' },
] as const

const spoke = (name: string, i: number) => SPOKES.find(s => s.name === name) ?? SPOKES[i % SPOKES.length]
const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n))
/** Progress through a part of the scene, eased. */
const part = (p: number, from: number, to: number) => {
  const t = clamp((p - from) / (to - from))
  return t * t * (3 - 2 * t)
}

/** A magnet comes for the coin; at the wall the hub says 101 and it goes home. */
function Perimeter({ p }: { p: number }) {
  const near = part(p, 0.05, 0.38)
  const pull = part(p, 0.24, 0.5) * (1 - part(p, 0.6, 0.78))
  const away = part(p, 0.62, 0.95)
  const hit = p > 0.52
  const around = [...SPOKES, ...VENUES]
  return (
    <div className="scene scene-perimeter" data-hit={hit || undefined} style={{ '--near': near - away * 1.1, '--pull': pull } as CSSProperties}>
      <span className="dome" />
      <span className="scene-hub"><World info={VAULT} /></span>
      {around.map((info, i) => {
        const a = (i / around.length) * 2 * Math.PI + 0.45
        return <span key={info.name} className="scene-moon" style={{ left: 38 + 26.5 * Math.cos(a) + '%', top: 50 + 33 * Math.sin(a) + '%' }}><World info={info} /></span>
      })}
      <span className="scene-coin"><Icon3D name="dollar" size={64} /></span>
      <span className="scene-magnet"><Icon3D name="magnet" size={150} /></span>
      <span className="scene-stamp"><span className="code"><b>101</b>Refused</span></span>
    </div>
  )
}

/** 11 in, 11 out: the parts always add up, and the flight has a clock. */
function Conservation({ p }: { p: number }) {
  const t = part(p, 0.12, 0.8)
  const flying = t > 0.01 && t < 0.99
  const u = 1 - t
  // The same curve as the drawn path, in percent of the stage.
  const x = u * u * 17 + 2 * u * t * 50 + t * t * 83
  const y = u * u * 62 + 2 * u * t * -8 + t * t * 62
  return (
    <div className="scene scene-flight" style={{ '--t': t } as CSSProperties}>
      <svg className="flight-path" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M17 62Q50 -8 83 62" /><path className="done" pathLength="1" d="M17 62Q50 -8 83 62" /></svg>
      <span className="scene-from"><World info={VAULT} /></span>
      <span className="scene-to"><World info={spoke('arc', 0)} /></span>
      <span className="scene-clock"><ClockFace progress={t * 0.62} /></span>
      <span className="scene-coin" style={{ left: x + '%', top: y + '%' }}><Icon3D name="dollar" size={64} /></span>
      <span className="tally num">
        <b>{t > 0.01 ? 10 : 11}</b><i>+</i><b data-on={flying || undefined}>{flying ? 1 : 0}</b><i>+</i><b>{t >= 0.99 ? 1 : 0}</b><i>=</i><strong>11</strong>
      </span>
    </div>
  )
}

/** Worlds outside their bands slide in, and the distance falls to zero. */
function Convergence({ p }: { p: number }) {
  const rows = [
    { info: VAULT, from: 0.94, to: 0.6 },
    { info: spoke('base', 1), from: 0.05, to: 0.42 },
    { info: spoke('polygon', 5), from: 0.13, to: 0.53 },
  ]
  let off = 0
  return (
    <div className="scene scene-bands">
      <span className="bands">
        {rows.map(({ info, from, to }, i) => {
          const t = part(p, 0.12 + i * 0.17, 0.42 + i * 0.17)
          const at = from + (to - from) * t
          off += Math.max(0, 0.3 - at, at - 0.7) * 10
          return (
            <span key={info.name} className="rail" data-in={(at >= 0.3 && at <= 0.7) || undefined} style={{ '--at': at, '--start': from } as CSSProperties}>
              <i className="rail-band" /><i className="rail-ghost" /><span className="rail-world"><World info={info} /></span>
            </span>
          )
        })}
      </span>
      <span className="distance num" data-zero={off === 0 || undefined}><small>off by</small>{off.toFixed(2)}</span>
    </div>
  )
}

const SCENES = [Perimeter, Conservation, Convergence]

/** How far the page has scrolled through a tall element, 0–1, eased a little. */
function useProgress(ref: RefObject<HTMLElement | null>, on: boolean) {
  const [progress, setProgress] = useState(0)
  useEffect(() => {
    if (!on) return
    let frame = 0
    let now = -1
    const target = (el: HTMLElement) => {
      const box = el.getBoundingClientRect()
      return clamp(-box.top / Math.max(1, box.height - window.innerHeight))
    }
    const step = () => {
      // Leaving the page empties the ref a frame before this effect is cleaned up.
      if (!ref.current) return
      const to = target(ref.current)
      now = now < 0 ? to : now + (to - now) * 0.18
      if (Math.abs(to - now) < 0.0006) now = to
      setProgress(now)
      frame = now === to ? 0 : requestAnimationFrame(step)
    }
    const kick = () => { if (!frame) frame = requestAnimationFrame(step) }
    window.addEventListener('scroll', kick, { passive: true })
    window.addEventListener('resize', kick)
    kick()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', kick)
      window.removeEventListener('resize', kick)
    }
  }, [ref, on])
  return progress
}

export function Laws({ reduced, counts }: { reduced: boolean; counts: (string | undefined)[] }) {
  const root = useRef<HTMLElement>(null)
  const progress = useProgress(root, !reduced)
  const at = Math.min(2, Math.floor(progress * 3))

  const jump = (i: number) => {
    const box = root.current!.getBoundingClientRect()
    window.scrollTo({ top: window.scrollY + box.top + (box.height - window.innerHeight) * ((i + 0.62) / 3), behavior: 'smooth' })
  }

  if (reduced) {
    return (
      <section className="laws-still" aria-labelledby="laws-title">
        <h2 id="laws-title" className="sr-only">Three laws</h2>
        {LAWS.map(({ law, name, line }, i) => {
          const Scene = SCENES[i]
          return (
            <article key={law} className="law-still">
              <div className="scene-stage" aria-hidden="true"><Scene p={i === 1 ? 0.45 : 0.57} /></div>
              <h3>{name}</h3>
              <p>{line}</p>
              {counts[i] && <small>{counts[i]}</small>}
            </article>
          )
        })}
      </section>
    )
  }

  return (
    <section className="laws" ref={root} aria-labelledby="laws-title">
      <div className="laws-pin">
        <h2 id="laws-title" className="sr-only">Three laws</h2>
        <ol className="law-names">
          {LAWS.map(({ law, name, line }, i) => (
            <li key={law} data-on={i === at || undefined} style={{ '--done': clamp(progress * 3 - i) } as CSSProperties}>
              <button type="button" onClick={() => jump(i)}>
                <span className="law-no num" aria-hidden="true">{law}</span>
                <span className="law-name">{name}</span>
              </button>
              <div className="law-more">
                <div>
                  <p>{line}</p>
                  {counts[i] && <a className="more" href="#/docs/laws">{counts[i]}<ArrowRight size={16} aria-hidden="true" /></a>}
                </div>
              </div>
            </li>
          ))}
        </ol>
        <div className="scene-stage" aria-hidden="true">
          {SCENES.map((Scene, i) => <div key={i} className="scene-slot" data-on={i === at || undefined}><Scene p={clamp(progress * 3 - i)} /></div>)}
        </div>
      </div>
    </section>
  )
}
