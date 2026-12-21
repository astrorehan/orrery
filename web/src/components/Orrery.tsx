// The treasury as an orrery: the Stellar hub at the centre, each spoke on an
// orbit set by its rail's SLA (faster rails orbit closer), venues on the
// inner orbit (they settle at once), money in flight drawn between them. One animation loop moves everything through refs, so
// React renders the scene when the data changes, never per frame.

import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { SPOKES, VAULT, VENUES, infoFor, type PocketInfo } from '../data/config.ts'
import { usdc, usdc6 } from '../data/format.ts'
import { U, standing, type Flight, type HubState, type Pocket } from '../data/model.ts'
import { ChainLogo } from './ChainLogo.tsx'
import '../styles/orrery.css'

interface Body {
  name: string
  info: PocketInfo
  ring: number
  start: number
}

/** Radians per second for rings 1–3: a full orbit takes 4½, 7 and 11 minutes. */
const SPEED = [0, (2 * Math.PI) / 270, (2 * Math.PI) / 420, (2 * Math.PI) / 660]

const ringFor = (sla: number) => (sla <= 600 ? 1 : sla <= 1800 ? 2 : 3)

function layoutBodies(infos: PocketInfo[]): Body[] {
  const rings = new Map<number, PocketInfo[]>()
  for (const info of infos) {
    const ring = info.kind === 'venue' ? 1 : ringFor(info.sla)
    rings.set(ring, [...(rings.get(ring) ?? []), info])
  }
  const bodies: Body[] = []
  for (const [ring, members] of rings) {
    // Each ring starts at its own angle so the rings never line up.
    const start = [0, 0.3, 1.15, 0.12][ring] * Math.PI
    members.forEach((info, i) => bodies.push({ name: info.name, info, ring, start: start + (i * 2 * Math.PI) / members.length }))
  }
  return bodies.sort((a, b) => infos.indexOf(a.info) - infos.indexOf(b.info))
}

/** Planet size in px from the counted balance: area grows with the money. */
const sizeFor = (p?: Pocket) => (p ? Math.min(46, Math.max(16, 12 + 9 * Math.sqrt(Number(p.e) / Number(U)))) : 20)

/** The planet's name for assistive tech: its visible tag first, then the rest. */
function describe(p: Pocket | undefined, info: PocketInfo, onChain?: bigint | null) {
  const name = info.name
  const tag = `${name === VAULT.name ? 'Stellar' : info.short}${info.mock ? ' Mock' : ''}`
  if (!p) return `${tag}, ${info.label}`
  const s = standing(p)
  const where = s.kind === 'in' ? 'within its band' : s.kind === 'short' ? `${usdc(s.by)} below its band` : `${usdc(s.by)} above its band`
  const chain = onChain === undefined || onChain === null ? '' : `, ${usdc6(onChain)} USDC on chain`
  return `${tag} ${usdc(p.e)} USDC counted, ${where}${chain}${p.quarantined ? ', quarantined' : ''}${p.impaired ? ', impaired' : ''}. ${info.label}`
}

interface OrreryProps {
  state?: HubState
  balances?: Record<string, bigint | null>
  reduced: boolean
  onSelect: (name: string) => void
  label?: string
}

export function Orrery({ state, balances = {}, reduced, onSelect, label = 'The treasury: the Stellar hub and its spokes' }: OrreryProps) {
  const stage = useRef<HTMLDivElement>(null)
  const rings = useRef<SVGSVGElement>(null)
  const bodyRefs = useRef(new Map<string, HTMLElement>())
  const pathRefs = useRef(new Map<string, SVGPathElement>())
  const dotRefs = useRef(new Map<string, SVGCircleElement>())
  const angles = useRef(new Map<string, number>())
  const held = useRef(false)
  const live = useRef<{ flights: Flight[]; names: string[] }>({ flights: [], names: [] })

  const infos = useMemo(() => {
    const live = state?.pockets.filter(p => p.kind.tag !== 'Vault').map(p => infoFor(p.name, p.kind))
    return live?.length ? live : [...SPOKES, ...VENUES]
  }, [state])
  const nameKey = infos.map(info => `${info.name}:${info.kind}`).join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bodies = useMemo(() => layoutBodies(infos), [nameKey])
  const pockets = useMemo(() => new Map(state?.pockets.map(p => [p.name, p]) ?? []), [state])
  const flights = state?.flights ?? []
  live.current = { flights, names: state?.pockets.map(p => p.name) ?? [] }

  useEffect(() => {
    const el = stage.current!
    const svg = rings.current!
    let frame = 0
    let visible = true
    let width = el.clientWidth
    let height = el.clientHeight
    let last = performance.now()
    for (const body of bodies) if (!angles.current.has(body.name)) angles.current.set(body.name, body.start)

    const geometry = () => {
      const wide = width / Math.max(1, height) > 1.5
      // On a square stage the inner ring opens wider, so its planets pass below the hub's tag.
      const reach = wide ? [0, 0.2, 0.315, 0.43] : [0, 0.27, 0.36, 0.45]
      const tilt = wide ? 0.36 : 0.72
      return { cx: width / 2, cy: height / 2, rx: (r: number) => width * reach[r], ry: (r: number) => width * reach[r] * tilt }
    }
    let g = geometry()

    const place = (name: string) => {
      const body = bodies.find(b => b.name === name)
      if (!body) return { x: g.cx, y: g.cy, depth: 1 }
      const angle = angles.current.get(name)!
      return { x: g.cx + g.rx(body.ring) * Math.cos(angle), y: g.cy + g.ry(body.ring) * Math.sin(angle), depth: (Math.sin(angle) + 1) / 2 }
    }

    const drawRings = () => {
      g = geometry()
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
      svg.querySelectorAll<SVGEllipseElement>('ellipse').forEach(ellipse => {
        const ring = Number(ellipse.dataset.ring)
        ellipse.setAttribute('cx', String(g.cx))
        ellipse.setAttribute('cy', String(g.cy))
        ellipse.setAttribute('rx', String(g.rx(ring)))
        ellipse.setAttribute('ry', String(g.ry(ring)))
      })
    }

    const draw = (time: number) => {
      const dt = Math.min(0.1, (time - last) / 1000)
      last = time
      const moving = !reduced && !held.current
      if (moving) for (const body of bodies) angles.current.set(body.name, angles.current.get(body.name)! + SPEED[body.ring] * dt)
      for (const body of bodies) {
        const node = bodyRefs.current.get(body.name)
        if (!node) continue
        const { x, y, depth } = place(body.name)
        node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${(0.82 + 0.18 * depth).toFixed(3)})`
        const back = depth < 0.46
        node.style.zIndex = back ? '1' : '3'
        // On a phone, planets behind the hub show only their logo, so their tags do not pile up.
        if (node.classList.contains('is-back') !== back) node.classList.toggle('is-back', back)
        node.style.setProperty('--depth', depth.toFixed(2))
      }
      const { flights: open, names: order } = live.current
      for (const f of open) {
        const key = String(f.id)
        const path = pathRefs.current.get(key)
        if (!path) continue
        const a = place(f.stage === 'Hop2' ? VAULT.name : order[f.from])
        const b = place(f.stage === 'Hop1' ? VAULT.name : order[f.to])
        const mx = (a.x + b.x) / 2
        const my = (a.y + b.y) / 2 - Math.max(26, Math.abs(a.x - b.x) * 0.24)
        path.setAttribute('d', `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`)
        const dot = dotRefs.current.get(key)
        if (dot) {
          const t = reduced ? 0.5 : (time / 2400) % 1
          const u = 1 - t
          dot.setAttribute('cx', (u * u * a.x + 2 * u * t * mx + t * t * b.x).toFixed(1))
          dot.setAttribute('cy', (u * u * a.y + 2 * u * t * my + t * t * b.y).toFixed(1))
        }
      }
      if (visible && (!reduced || open.length)) frame = requestAnimationFrame(draw)
    }

    const resize = new ResizeObserver(() => {
      width = el.clientWidth
      height = el.clientHeight
      drawRings()
      draw(performance.now())
    })
    resize.observe(el)
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      cancelAnimationFrame(frame)
      if (visible) {
        last = performance.now()
        frame = requestAnimationFrame(draw)
      }
    })
    seen.observe(el)
    drawRings()
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      seen.disconnect()
    }
  }, [bodies, reduced, flights.length])

  const vault = pockets.get(VAULT.name)
  const hold = (value: boolean) => () => { held.current = value }

  return (
    <div className="orrery" ref={stage} role="group" aria-label={label}
      onPointerEnter={hold(true)} onPointerLeave={hold(false)} onFocus={hold(true)} onBlur={hold(false)}>
      <svg className="orrery-rings" ref={rings} aria-hidden="true">
        <ellipse data-ring="1" />
        <ellipse data-ring="2" className="dashed" />
        <ellipse data-ring="3" />
        {flights.map(f => {
          const key = String(f.id)
          return (
            <g key={key} className="orrery-flight">
              <path ref={node => { if (node) pathRefs.current.set(key, node); else pathRefs.current.delete(key) }} />
              <circle r="4" ref={node => { if (node) dotRefs.current.set(key, node); else dotRefs.current.delete(key) }} />
            </g>
          )
        })}
      </svg>
      <button type="button" className="orrery-hub" data-standing={vault ? standing(vault).kind : undefined}
        aria-label={describe(vault, VAULT)} onClick={() => onSelect(VAULT.name)}>
        <span className="orrery-tag" aria-hidden="true"><ChainLogo info={VAULT} size={17} /><b>Stellar</b> <span>{vault ? usdc(vault.e) : '—'}</span></span>
      </button>
      {bodies.map(body => {
        const p = pockets.get(body.name)
        const info = body.info
        return (
          <button type="button" key={body.name} className="orrery-body" data-kind={info.kind}
            data-standing={p ? standing(p).kind : undefined} data-quarantined={p?.quarantined || p?.impaired || undefined}
            style={{ '--size': sizeFor(p) + 'px' } as CSSProperties}
            ref={node => { if (node) bodyRefs.current.set(body.name, node); else bodyRefs.current.delete(body.name) }}
            aria-label={describe(p, info, balances[body.name])} onClick={() => onSelect(body.name)}>
            <span className="orrery-tag" aria-hidden="true"><ChainLogo info={info} size={15} /><b>{info.short}</b>{info.mock && <> <i>Mock</i></>} <span>{p ? usdc(p.e) : '—'}</span></span>
          </button>
        )
      })}
    </div>
  )
}
