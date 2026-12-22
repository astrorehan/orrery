// The three laws as scenes: a magnet at the wall, a coin in flight against its
// clock, worlds pulled into their bands. They are pictures of the rules, not
// live data. The landing page plays two of them with its scroll: a transfer
// that helps, and one that takes. The docs show all three standing still.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { ClockFace } from '../lumen/components/ClockFace.tsx'
import { SPOKES, VAULT, VENUES } from '../data/config.ts'
import { Icon3D } from './Icon3D.tsx'
import { World } from './World.tsx'
import '../styles/laws.css'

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

/** Each law's scene, and the moment that says the most when it stands still. */
const SCENES = { 1: [Perimeter, 0.57], 2: [Conservation, 0.45], 3: [Convergence, 0.72] } as const

export function LawScene({ law }: { law: keyof typeof SCENES }) {
  const [Scene, still] = SCENES[law]
  return <div className="scene-stage" aria-hidden="true"><Scene p={still} /></div>
}

/** What a stranger may do with the money between the networks, and may not. */
const ACTS = [
  { law: 3, name: 'What helps goes through.', line: 'A transfer has to bring the networks closer to the owner’s targets, by more than it costs.' },
  { law: 1, name: 'Anything else is refused.', line: 'It can go to the treasury’s own networks and nowhere else, so nobody can send it to themselves.' },
] as const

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

/** `proofs` say, for each act, what the chain shows of it. */
export function Laws({ reduced, proofs }: { reduced: boolean; proofs: ReactNode[] }) {
  const root = useRef<HTMLElement>(null)
  const progress = useProgress(root, !reduced) * ACTS.length
  const at = Math.min(ACTS.length - 1, Math.floor(progress))
  const title = <h2 id="laws-title" className="laws-title">Anyone may even the networks out, for a small reward.</h2>

  const jump = (i: number) => {
    const box = root.current!.getBoundingClientRect()
    window.scrollTo({ top: window.scrollY + box.top + (box.height - window.innerHeight) * ((i + 0.62) / ACTS.length), behavior: 'smooth' })
  }

  if (reduced) {
    return (
      <section className="laws-still" aria-labelledby="laws-title">
        {title}
        {ACTS.map(({ law, name, line }, i) => (
          <article key={law} className="law-still">
            <LawScene law={law} />
            <h3>{name}</h3>
            <p>{line}</p>
            {proofs[i]}
          </article>
        ))}
      </section>
    )
  }

  return (
    <section className="laws" ref={root} aria-labelledby="laws-title">
      <div className="laws-pin">
        <div className="laws-text">
          {title}
          <ol className="law-names">
            {ACTS.map(({ law, name, line }, i) => (
              <li key={law} data-on={i === at || undefined} style={{ '--done': clamp(progress - i) } as CSSProperties}>
                <button type="button" className="law-name" onClick={() => jump(i)}>{name}</button>
                <div className="law-more"><div><p>{line}</p>{proofs[i]}</div></div>
              </li>
            ))}
          </ol>
        </div>
        <div className="scene-stage" aria-hidden="true">
          {ACTS.map(({ law }, i) => {
            const [Scene] = SCENES[law]
            return <div key={law} className="scene-slot" data-on={i === at || undefined}><Scene p={clamp(progress - i)} /></div>
          })}
        </div>
      </div>
    </section>
  )
}
