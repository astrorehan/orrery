// The three laws as scenes: a magnet at the wall, a coin in flight against its
// clock, worlds pulled into their bands. They are pictures of the rules, not
// live data. The landing page plays two of them with its scroll: a transfer
// that helps, and one that takes. The docs show all three standing still.

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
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

/** Sets a flag the styles read, only when it changes. */
const flag = (el: HTMLElement, name: string, on: boolean) => { if (el.hasAttribute(name) !== on) el.toggleAttribute(name, on) }

/** A magnet comes for the coin; at the wall the hub says 101 and it goes home. */
function Perimeter() {
  const around = [...SPOKES, ...VENUES]
  return (
    <div className="scene scene-perimeter">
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
function playPerimeter(stage: HTMLElement, p: number) {
  const pull = part(p, 0.24, 0.5) * (1 - part(p, 0.6, 0.78))
  const near = part(p, 0.05, 0.38) - part(p, 0.62, 0.95) * 1.1
  flag(stage.querySelector('.scene')!, 'data-hit', p > 0.52)
  stage.querySelector<HTMLElement>('.scene-coin')!.style.transform = `translateX(${(pull * 21.5).toFixed(3)}cqw) rotate(${(pull * 40).toFixed(2)}deg)`
  stage.querySelector<HTMLElement>('.scene-magnet')!.style.transform = `translateX(${(near * -26).toFixed(3)}cqw) rotate(${(pull * -5).toFixed(2)}deg)`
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
const RAILS = [
  { info: VAULT, from: 0.94, to: 0.6 },
  { info: spoke('base', 1), from: 0.05, to: 0.42 },
  { info: spoke('polygon', 5), from: 0.13, to: 0.53 },
]
function Convergence() {
  return (
    <div className="scene scene-bands">
      <span className="bands">
        {RAILS.map(({ info, from }) => (
          <span key={info.name} className="rail" style={{ '--start': from } as CSSProperties}>
            <i className="rail-band" /><i className="rail-ghost" /><span className="rail-world"><World info={info} /></span>
          </span>
        ))}
      </span>
      <span className="distance num"><small>off by</small><span /></span>
    </div>
  )
}
/** The rails' share of the stage's width: `.bands` leaves 3% on each side. */
const RAIL = 94
function playConvergence(stage: HTMLElement, p: number) {
  let off = 0
  stage.querySelectorAll<HTMLElement>('.rail').forEach((rail, i) => {
    const { from, to } = RAILS[i]
    const at = from + (to - from) * part(p, 0.12 + i * 0.17, 0.42 + i * 0.17)
    off += Math.max(0, 0.3 - at, at - 0.7) * 10
    flag(rail, 'data-in', at >= 0.3 && at <= 0.7)
    rail.querySelector<HTMLElement>('.rail-world')!.style.transform = `translateX(${(at * RAIL).toFixed(3)}cqw)`
  })
  const distance = stage.querySelector<HTMLElement>('.distance')!
  const text = off.toFixed(2)
  flag(distance, 'data-zero', off === 0)
  if (distance.lastElementChild!.textContent !== text) distance.lastElementChild!.textContent = text
}

/** Each law's scene, what moves in it, and the moment that says the most when it stands still. */
const SCENES = {
  1: { Scene: Perimeter, play: playPerimeter, still: 0.57 },
  2: { Scene: () => <Conservation p={0.45} />, play: undefined, still: 0.45 },
  3: { Scene: Convergence, play: playConvergence, still: 0.72 },
} as const

export function LawScene({ law }: { law: keyof typeof SCENES }) {
  const stage = useRef<HTMLDivElement>(null)
  const { Scene, play, still } = SCENES[law]
  useLayoutEffect(() => play?.(stage.current!, still), [play, still])
  return <div className="scene-stage" aria-hidden="true" ref={stage}><Scene /></div>
}

/** What a stranger may do with the money between the networks, and may not. */
const ACTS = [
  { law: 3, name: 'What helps goes through.', line: 'A transfer has to bring the networks closer to the owner’s targets, by more than it costs.' },
  { law: 1, name: 'Anything else is refused.', line: 'It can go to the treasury’s own networks and nowhere else, so nobody can send it to themselves.' },
] as const

/**
 * Calls `show` with how far the page has scrolled through a tall element, 0–1,
 * eased a little. It is called per frame, so it moves things itself instead of
 * rendering, and only while that number changes.
 */
function useProgress(ref: RefObject<HTMLElement | null>, on: boolean, show: (progress: number) => void) {
  const shown = useRef(show)
  useLayoutEffect(() => { shown.current = show })
  useLayoutEffect(() => {
    if (!on) return
    let frame = 0
    let now = -1
    const step = () => {
      frame = 0
      // Leaving the page empties the ref a frame before this effect is cleaned up.
      if (!ref.current) return
      const box = ref.current.getBoundingClientRect()
      const to = clamp(-box.top / Math.max(1, box.height - window.innerHeight))
      if (to === now) return
      now = now < 0 ? to : now + (to - now) * 0.18
      if (Math.abs(to - now) < 0.0006) now = to
      shown.current(now)
      if (now !== to) frame = requestAnimationFrame(step)
    }
    const kick = () => { if (!frame) frame = requestAnimationFrame(step) }
    window.addEventListener('scroll', kick, { passive: true })
    window.addEventListener('resize', kick)
    step()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', kick)
      window.removeEventListener('resize', kick)
    }
  }, [ref, on])
}

/** `proofs` say, for each act, what the chain shows of it. */
export function Laws({ reduced, proofs }: { reduced: boolean; proofs: ReactNode[] }) {
  const root = useRef<HTMLElement>(null)
  // Only a new act renders; within one, the scene and its line are moved by hand.
  const [at, setAt] = useState(0)
  useProgress(root, !reduced, progress => {
    const p = progress * ACTS.length
    setAt(Math.min(ACTS.length - 1, Math.floor(p)))
    root.current!.querySelectorAll<HTMLElement>('.law-fill').forEach((fill, i) => { fill.style.transform = `scaleY(${clamp(p - i).toFixed(4)})` })
    root.current!.querySelectorAll<HTMLElement>('.scene-slot').forEach((slot, i) => SCENES[ACTS[i].law].play(slot, clamp(p - i)))
  })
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
              <li key={law} data-on={i === at || undefined}>
                <i className="law-fill" aria-hidden="true" />
                <button type="button" className="law-name" onClick={() => jump(i)}>{name}</button>
                <div className="law-more"><div><p>{line}</p>{proofs[i]}</div></div>
              </li>
            ))}
          </ol>
        </div>
        <div className="scene-stage" aria-hidden="true">
          {ACTS.map(({ law }, i) => {
            const { Scene } = SCENES[law]
            return <div key={law} className="scene-slot" data-on={i === at || undefined}><Scene /></div>
          })}
        </div>
      </div>
    </section>
  )
}
