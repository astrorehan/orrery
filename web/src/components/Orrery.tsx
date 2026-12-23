// The treasury as an orrery you can try to rob. Stellar sits at the centre;
// each other network is a world on an orbit set by how long a transfer to it
// may take (faster ones orbit closer), yield accounts on the inner orbit (they
// settle at once). A dashed wall marks where the treasury ends. Drag the coin
// to a world or out through the wall and the live contract answers, in a free
// simulation.
// One animation loop moves everything through refs, so React renders the scene
// when the data changes, never per frame.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowRight, Check, Hand, WifiOff } from 'lucide-react'
import { SPOKES, VAULT, VENUES, infoFor, lawCode, type PocketInfo } from '../data/config.ts'
import { usdc, usdc6 } from '../data/format.ts'
import { U, standing, type Flight, type HubState, type Pocket } from '../data/model.ts'
import { ContractError } from '../data/rpc.ts'
import { askHub } from '../data/store.ts'
import { Code } from './Bits.tsx'
import { Icon3D } from './Icon3D.tsx'
import { World } from './World.tsx'
import '../styles/orrery.css'

interface Body {
  name: string
  info: PocketInfo
  ring: number
  start: number
}

/** Radians per second for rings 1–3: a full orbit takes 3, 5 and 8 minutes. */
const SPEED = [0, (2 * Math.PI) / 180, (2 * Math.PI) / 300, (2 * Math.PI) / 480]
/** The perimeter, as a ring number of its own. */
const WALL = 4
/** What a visitor tries to take, and where to: a name no pocket has. */
const LOOT = U
const OUTSIDE = 'attacker'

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
    const start = [0, 0.86, 0.2, 0.08][ring] * Math.PI
    members.forEach((info, i) => bodies.push({ name: info.name, info, ring, start: start + (i * 2 * Math.PI) / members.length }))
  }
  return bodies.sort((a, b) => infos.indexOf(a.info) - infos.indexOf(b.info))
}

/** A world's size as a share of its slot, from the counted balance: area grows with the money. */
const sizeFor = (p?: Pocket) => (p ? Math.min(1.32, Math.max(0.78, 0.66 + 0.16 * Math.sqrt(Number(p.e) / Number(U)))) : 0.85)

function describe(p: Pocket | undefined, info: PocketInfo, onChain?: bigint | null) {
  const tag = `${info.short}${info.mock ? ' Mock' : ''}`
  if (!p) return tag
  const s = standing(p)
  const where = s.kind === 'in' ? 'on target' : s.kind === 'short' ? `${usdc(s.by)} short of its target` : `${usdc(s.by)} over its target`
  const chain = onChain === undefined || onChain === null ? '' : `, ${usdc6(onChain)} USDC held there`
  return `${tag} ${usdc(p.e)} USDC, ${where}${chain}${p.quarantined ? ', transfers paused' : ''}${p.impaired ? ', closed to new money' : ''}`
}

type Verdict =
  | { state: 'asking'; to: string }
  | { state: 'refused'; to: string; code: number }
  | { state: 'lawful'; to: string; tip: bigint }
  | { state: 'offline' }

/** The coin: at rest by the hub, in the visitor's hand, thrown, held at a target while the hub decides. */
interface Coin { mode: 'rest' | 'drag' | 'throw' | 'held'; x: number; y: number; vx: number; vy: number; tx: number; ty: number; to?: string }

interface OrreryProps {
  state?: HubState
  balances?: Record<string, bigint | null>
  reduced: boolean
  onSelect: (name: string) => void
  label?: string
}

export function Orrery({ state, balances = {}, reduced, onSelect, label = 'The treasury and its networks' }: OrreryProps) {
  const stage = useRef<HTMLDivElement>(null)
  const rings = useRef<SVGSVGElement>(null)
  const coinRef = useRef<HTMLButtonElement>(null)
  const leash = useRef<SVGPathElement>(null)
  const wall = useRef<SVGPathElement>(null)
  const verdictRef = useRef<HTMLDivElement>(null)
  const bodyRefs = useRef(new Map<string, HTMLElement>())
  const tagRefs = useRef(new Map<string, HTMLElement>())
  const pathRefs = useRef(new Map<string, SVGPathElement>())
  const dotRefs = useRef(new Map<string, SVGCircleElement>())
  const angles = useRef(new Map<string, number>())
  const held = useRef(false)
  const live = useRef<{ flights: Flight[]; names: string[] }>({ flights: [], names: [] })
  const coin = useRef<Coin>({ mode: 'rest', x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 })
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const release = useRef<(to: string) => void>(() => {})
  const wake = useRef<() => void>(() => {})
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [tries, setTries] = useState(0)
  const [grabbed, setGrabbed] = useState(false)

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

  // Let go of the coin at `to`: it stays there while the hub is asked, then
  // springs home, because whatever the answer is, this only asked.
  release.current = (to: string) => {
    const c = coin.current
    c.mode = 'held'
    c.to = to
    setGrabbed(false)
    setVerdict({ state: 'asking', to })
    const home = () => { coin.current.mode = 'rest'; coin.current.to = undefined; wake.current() }
    const asked = performance.now()
    void askHub(VAULT.name, to, LOOT).then(result => {
      // Long enough to see the coin stopped, however fast the RPC is.
      window.setTimeout(() => {
        setVerdict(result instanceof ContractError ? { state: 'refused', to, code: result.code } : { state: 'lawful', to, tip: result.tip })
        if (result instanceof ContractError) setTries(n => n + 1)
        home()
      }, Math.max(0, 420 - (performance.now() - asked)))
    }, () => {
      setVerdict({ state: 'offline' })
      home()
    })
  }

  useEffect(() => {
    const el = stage.current!
    const svg = rings.current!
    let frame = 0
    let visible = false
    let width = el.clientWidth
    let height = el.clientHeight
    let last = performance.now()
    let lean = 0
    let shownOut = ''
    let shownLeash = ''
    let placed = false
    const shownDepth = new Map<string, string>()
    let leanTo = 0
    for (const body of bodies) if (!angles.current.has(body.name)) angles.current.set(body.name, body.start)

    const geometry = () => {
      const wide = width > 760
      const span = Math.min(width, 1760)
      const reach = wide ? [0, 0.185, 0.3, 0.405, 0.487] : [0, 0.32, 0.38, 0.43, 0.485]
      // However far it leans, the wall stays inside the stage.
      const tilt = Math.min((wide ? 0.33 : 0.86) + lean, Math.max(0, height / 2 - 14) / Math.max(1, span * reach[WALL]))
      return { cx: width / 2, cy: height / 2, rx: (r: number) => span * reach[r], ry: (r: number) => span * reach[r] * tilt, wide }
    }
    let g = geometry()

    const place = (name: string) => {
      const body = bodies.find(b => b.name === name)
      if (!body) return { x: g.cx, y: g.cy, depth: 1 }
      const angle = angles.current.get(name)!
      return { x: g.cx + g.rx(body.ring) * Math.cos(angle), y: g.cy + g.ry(body.ring) * Math.sin(angle), depth: (Math.sin(angle) + 1) / 2 }
    }
    /** Where the coin waits: against the safe's lower right. */
    const rest = () => {
      const r = Math.min(g.wide ? 250 : 170, width * (g.wide ? 0.17 : 0.36)) / 2
      return { x: g.cx + r * 1.02, y: g.cy + r * 0.72 }
    }
    /** How far out a point is: 1 on the perimeter. */
    const outward = (x: number, y: number) => Math.hypot((x - g.cx) / g.rx(WALL), (y - g.cy) / g.ry(WALL))

    const drawRings = () => {
      placed = false
      g = geometry()
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
      svg.querySelectorAll<SVGEllipseElement>('ellipse').forEach(ellipse => {
        const ring = Number(ellipse.dataset.ring)
        ellipse.setAttribute('cx', String(g.cx))
        ellipse.setAttribute('cy', String(g.cy + Number(ellipse.dataset.dy ?? 0)))
        ellipse.setAttribute('rx', String(g.rx(ring)))
        ellipse.setAttribute('ry', String(g.ry(ring)))
      })
      // The wall's lit face: the strip between the ground ring and one raised above it.
      const rx = g.rx(WALL), ry = g.ry(WALL), h = g.wide ? 34 : 20
      wall.current?.setAttribute('d', `M${g.cx - rx} ${g.cy}A${rx} ${ry} 0 0 0 ${g.cx + rx} ${g.cy}V${g.cy - h}A${rx} ${ry} 0 0 1 ${g.cx - rx} ${g.cy - h}Z`)
    }

    const moveCoin = (time: number, dt: number) => {
      const c = coin.current
      const node = coinRef.current
      if (!node) return
      const r = rest()
      if (c.x === 0 && c.y === 0) { c.x = r.x; c.y = r.y }
      if (c.mode === 'rest') { c.tx = r.x; c.ty = r.y + (reduced ? 0 : Math.sin(time / 900) * 5) }
      if (c.mode === 'held' && c.to && c.to !== OUTSIDE) { const p = place(c.to); c.tx = p.x; c.ty = p.y }
      if (c.mode === 'drag' || reduced) {
        c.x = c.tx
        c.y = c.ty
      } else {
        const k = c.mode === 'throw' ? 60 : 130
        const damp = c.mode === 'throw' ? 13 : 11
        c.vx += (k * (c.tx - c.x) - damp * c.vx) * dt
        c.vy += (k * (c.ty - c.y) - damp * c.vy) * dt
        c.x += c.vx * dt
        c.y += c.vy * dt
      }
      if (c.mode === 'throw' && (outward(c.x, c.y) > 0.985 || reduced)) release.current(OUTSIDE)
      const out = Math.min(1, outward(c.x, c.y))
      node.style.transform = `translate3d(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${((c.x - r.x) * 0.12).toFixed(1)}deg)`
      // A custom property restyles everything under it, so only when it changes.
      const outNow = c.mode === 'rest' ? '0' : out.toFixed(3)
      if (outNow !== shownOut) { shownOut = outNow; el.style.setProperty('--out', outNow) }
      const away = Math.hypot(c.x - r.x, c.y - r.y)
      const line = away > 14 ? `M${g.cx} ${g.cy}L${c.x.toFixed(1)} ${c.y.toFixed(1)}` : 'M0 0'
      if (line !== shownLeash) { shownLeash = line; leash.current?.setAttribute('d', line) }
      const v = verdictRef.current
      if (v && c.mode !== 'rest') {
        // Wide enough for the longest answer, so the pill never grows past the edge.
        const half = 116
        v.style.left = Math.min(width - half, Math.max(half, c.x)).toFixed(0) + 'px'
        v.style.top = Math.min(height - 70, Math.max(56, c.y)).toFixed(0) + 'px'
      }
    }

    const draw = (time: number) => {
      frame = 0
      const dt = Math.max(0, Math.min(0.034, (time - last) / 1000))
      last = time
      const moving = !reduced && !held.current && coin.current.mode === 'rest'
      if (moving) for (const body of bodies) angles.current.set(body.name, angles.current.get(body.name)! + SPEED[body.ring] * dt)
      if (!reduced && Math.abs(leanTo - lean) > 0.0005) { lean += (leanTo - lean) * Math.min(1, dt * 4); drawRings() }
      if (moving || !placed) for (const body of bodies) {
        const node = bodyRefs.current.get(body.name)
        if (!node) continue
        const { x, y, depth } = place(body.name)
        node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${(0.62 + 0.5 * depth).toFixed(3)})`
        // The light on a world repaints it, so it changes in small steps.
        const lit = (Math.round(depth * 25) / 25).toFixed(2)
        if (shownDepth.get(body.name) === lit) continue
        shownDepth.set(body.name, lit)
        node.style.zIndex = Number(lit) < 0.46 ? '1' : '3'
        node.style.setProperty('--depth', lit)
        // A far world is small; its name stays readable.
        const tag = tagRefs.current.get(body.name)
        if (tag) tag.style.transform = `translateX(-50%) scale(${Math.max(1, 0.92 / (0.62 + 0.5 * Number(lit))).toFixed(3)})`
      }
      placed = true
      moveCoin(time, dt)
      const { flights: open, names: order } = live.current
      for (const f of open) {
        const key = String(f.id)
        const path = pathRefs.current.get(key)
        if (!path) continue
        const a = place(f.stage === 'Hop2' ? VAULT.name : order[f.from])
        const b = place(f.stage === 'Hop1' ? VAULT.name : order[f.to])
        const mx = (a.x + b.x) / 2
        const my = (a.y + b.y) / 2 - Math.max(40, Math.abs(a.x - b.x) * 0.3)
        path.setAttribute('d', `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`)
        const dot = dotRefs.current.get(key)
        if (dot) {
          const t = reduced ? 0.5 : (time / 2400) % 1
          const u = 1 - t
          dot.setAttribute('cx', (u * u * a.x + 2 * u * t * mx + t * t * b.x).toFixed(1))
          dot.setAttribute('cy', (u * u * a.y + 2 * u * t * my + t * t * b.y).toFixed(1))
        }
      }
      if (!reduced) wake.current()
    }
    // Resize, input and the observer can all ask for the next frame. Keep
    // one request so resizing never leaves extra loops running.
    wake.current = () => { if (visible && !frame) frame = requestAnimationFrame(draw) }

    // The view leans a little with the pointer, and opens up as the page scrolls.
    let nod = 0
    const settle = () => { leanTo = nod + Math.min(0.16, Math.max(0, window.scrollY / 4200)) }
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || coin.current.mode !== 'rest') return
      nod = ((event.clientY / window.innerHeight) - 0.5) * 0.05
      settle()
    }
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('scroll', settle, { passive: true })

    const drag = (event: PointerEvent) => {
      const p = press.current
      if (!p) return
      if (!p.moved && Math.hypot(event.clientX - p.x, event.clientY - p.y) < 6) return
      const box = el.getBoundingClientRect()
      const x = event.clientX - box.left
      const y = event.clientY - box.top
      const c = coin.current
      if (!p.moved) {
        p.moved = true
        dragged.current = true
        c.mode = 'drag'
        setGrabbed(true)
        setVerdict(null)
      }
      // The wall gives a little, then holds: past it the coin follows at a quarter of the pull.
      const out = outward(x, y)
      const give = out > 1 ? (1 + (out - 1) * 0.25) / out : 1
      c.tx = g.cx + (x - g.cx) * give
      c.ty = g.cy + (y - g.cy) * give
      c.x = c.tx
      c.y = c.ty
      if (out > 1.09) { press.current = null; release.current(OUTSIDE) }
      if (reduced) wake.current()
    }
    const drop = () => {
      const p = press.current
      press.current = null
      if (!p?.moved) return
      const c = coin.current
      const near = bodies.map(b => ({ name: b.name, ...place(b.name) })).map(b => ({ ...b, far: Math.hypot(b.x - c.x, b.y - c.y) })).sort((a, b) => a.far - b.far)[0]
      if (outward(c.x, c.y) >= 0.99) release.current(OUTSIDE)
      else if (near && near.far < (g.wide ? 78 : 48)) release.current(near.name)
      else { c.mode = 'rest'; setGrabbed(false) }
      // A still scene needs one frame to put the coin on the chosen world
      // or back at the hub, even if the last pointer move has already drawn.
      wake.current()
    }
    window.addEventListener('pointermove', drag)
    window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', drop)

    const resize = new ResizeObserver(() => {
      if (width === el.clientWidth && height === el.clientHeight) return
      width = el.clientWidth
      height = el.clientHeight
      drawRings()
      if (coin.current.mode === 'rest') Object.assign(coin.current, rest())
      wake.current()
    })
    resize.observe(el)
    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      el.toggleAttribute('data-visible', visible)
      if (visible) {
        last = performance.now()
        wake.current()
      } else {
        cancelAnimationFrame(frame)
        frame = 0
      }
    }, { rootMargin: '100px 0px' })
    seen.observe(el)
    drawRings()
    draw(performance.now())
    return () => {
      visible = false
      cancelAnimationFrame(frame)
      resize.disconnect()
      seen.disconnect()
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('scroll', settle)
      window.removeEventListener('pointermove', drag)
      window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', drop)
    }
  }, [bodies, reduced])

  // With motion off, a new transfer needs a single still frame.
  useEffect(() => { if (reduced) wake.current() }, [reduced, state?.flights])

  /** Without a drag (a tap, a click, the keyboard), the coin is thrown at the wall. */
  const throwCoin = () => {
    const c = coin.current
    const el = stage.current
    if (c.mode !== 'rest' || !el) return
    setVerdict(null)
    c.mode = 'throw'
    const ring = rings.current?.querySelector<SVGEllipseElement>(`ellipse[data-ring="${WALL}"]`)
    const rx = Number(ring?.getAttribute('rx') ?? el.clientWidth / 2)
    const ry = Number(ring?.getAttribute('ry') ?? el.clientHeight / 3)
    const angle = (0.06 + 0.16 * ((tries * 0.618) % 1)) * Math.PI
    c.tx = el.clientWidth / 2 + rx * 1.12 * Math.cos(angle)
    c.ty = Number(ring?.getAttribute('cy') ?? el.clientHeight / 2) + ry * 1.12 * Math.sin(angle)
    wake.current()
  }
  const down = (event: ReactPointerEvent) => {
    if (event.button !== 0 || coin.current.mode !== 'rest') return
    press.current = { x: event.clientX, y: event.clientY, moved: false }
  }
  // A drag can end in a pointer click. Keyboard and assistive clicks have
  // no pointer count and must still work after the visitor lets go.
  const click = ({ detail }: { detail: number }) => { if (!dragged.current || detail === 0) throwCoin() }
  const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setVerdict(null) }

  const vault = pockets.get(VAULT.name)
  const hold = (value: boolean) => () => { held.current = value }
  const nameOf = (to: string) => (to === OUTSIDE ? 'Outside' : infoFor(to, pockets.get(to)?.kind).short)

  return (
    <div className="orrery" ref={stage} role="group" aria-label={label} data-grabbed={grabbed || undefined} data-verdict={verdict?.state}>
      <svg className="orrery-rings" ref={rings} aria-hidden="true">
        <defs>
          <linearGradient id="ring-light" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#d8ecff" stopOpacity=".16" /><stop offset="1" stopColor="#e6f4ff" stopOpacity=".72" /></linearGradient>
          <linearGradient id="wall-light" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9fd4ff" stopOpacity="0" /><stop offset="1" stopColor="#9fd4ff" stopOpacity=".5" /></linearGradient>
          <radialGradient id="plane-light"><stop offset="0" stopColor="#8cc8ff" stopOpacity=".34" /><stop offset=".55" stopColor="#4a90f4" stopOpacity=".12" /><stop offset="1" stopColor="#4a90f4" stopOpacity="0" /></radialGradient>
        </defs>
        <ellipse data-ring="4" className="plane" />
        <ellipse data-ring="1" />
        <ellipse data-ring="2" />
        <ellipse data-ring="3" />
        <path className="wall-face" ref={wall} />
        <ellipse data-ring="4" className="wall" />
        {flights.map(f => {
          const key = String(f.id)
          return (
            <g key={key} className="orrery-flight">
              <path ref={node => { if (node) pathRefs.current.set(key, node); else pathRefs.current.delete(key) }} />
              <circle r="6" ref={node => { if (node) dotRefs.current.set(key, node); else dotRefs.current.delete(key) }} />
            </g>
          )
        })}
        <path className="leash" ref={leash} />
      </svg>
      <button type="button" className="orrery-hub" data-standing={vault ? standing(vault).kind : undefined}
        aria-label={describe(vault, VAULT)} onClick={() => onSelect(VAULT.name)}>
        <World info={VAULT} />
        <span className="orrery-tag" aria-hidden="true"><b>Stellar</b>{vault && <span>{usdc(vault.e)}</span>}</span>
      </button>
      {bodies.map(body => {
        const p = pockets.get(body.name)
        const info = body.info
        return (
          <button type="button" key={body.name} className="orrery-body" data-kind={info.kind}
            data-standing={p ? standing(p).kind : undefined} data-quarantined={p?.quarantined || p?.impaired || undefined}
            style={{ '--share': sizeFor(p) } as CSSProperties}
            ref={node => { if (node) bodyRefs.current.set(body.name, node); else bodyRefs.current.delete(body.name) }}
            aria-label={describe(p, info, balances[body.name])} onClick={() => onSelect(body.name)}
            onPointerEnter={hold(true)} onPointerLeave={hold(false)} onFocus={hold(true)} onBlur={hold(false)}>
            <World info={info} />
            <span className="orrery-tag" aria-hidden="true" ref={node => { if (node) tagRefs.current.set(body.name, node); else tagRefs.current.delete(body.name) }}><b>{info.short}</b>{info.mock && <i>Mock</i>}{p && <span>{usdc(p.e)}</span>}</span>
          </button>
        )
      })}
      <button type="button" className="coin" ref={coinRef} aria-label="Try to take 1 USDC out of the treasury"
        onPointerDown={event => { dragged.current = false; down(event) }}
        onClick={click} onKeyDown={key}>
        <Icon3D name="dollar" size={64} />
        {!tries && !verdict && !grabbed && <span className="coin-hint" aria-hidden="true"><Hand size={14} />Take it</span>}
      </button>
      <div className="orrery-verdict" ref={verdictRef} role="status">
        {verdict?.state === 'asking' && <span className="verdict-pill asking"><i /><span className="sr-only">Asking the contract</span></span>}
        {verdict?.state === 'refused' && (
          <span className="verdict-pill" key={tries} title={lawCode(verdict.code).meaning.replaceAll('`', '')}>
            <span className="sr-only">Stellar to {nameOf(verdict.to)}: refused by the live contract,</span><Code code={verdict.code} />
          </span>
        )}
        {verdict?.state === 'lawful' && (
          <a className="verdict-pill lawful" href={`#/challenge/move/${VAULT.name}/${verdict.to}/1`}>
            <Check size={15} aria-hidden="true" />That helps: reward {usdc(verdict.tip)}<ArrowRight size={14} aria-hidden="true" />
          </a>
        )}
        {verdict?.state === 'offline' && <span className="verdict-pill lawful"><WifiOff size={14} aria-hidden="true" />Testnet is not answering</span>}
      </div>
      {tries > 0 && (
        <a className="score" href="#/challenge" title="Try it for real, on the Challenge page">
          <span>Treasury <b className="num" key={tries}>{tries}</b></span><i aria-hidden="true" /><span><b className="num">0</b> You</span><ArrowRight size={15} aria-hidden="true" />
        </a>
      )}
    </div>
  )
}
