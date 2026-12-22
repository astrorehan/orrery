// Where the money went (Flows) and what was held over time (Balances), both
// read from the treasury's own events. Flows adds up transfers, payouts,
// helpers' rewards and what was paid in from outside over a window; Balances
// draws the snapshots anyone can write to the ledger, then the live state.

import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { Icon3D, type IconName } from './Icon3D.tsx'
import { World } from './World.tsx'
import { chainLabel, infoFor, pocketInfo } from '../data/config.ts'
import { ago, dateUtc, short, usdc, weighted } from '../data/format.ts'
import { CUSTOMERS, MOVERS, PAYEES, balanceSeries, flows, groups, sum, type BalancePoint, type Edge, type Flows, type Group } from '../data/flows.ts'
import { U, type ChainEvent, type Flight, type HubState } from '../data/model.ts'
import '../styles/graph.css'

type View = 'flows' | 'balances'
type Span = 'day' | 'week' | 'all'
const SPANS: { id: Span; name: string; secs?: number }[] = [
  { id: 'day', name: '24 h', secs: 86_400 },
  { id: 'week', name: '7 d', secs: 7 * 86_400 },
  { id: 'all', name: 'All' },
]

/**
 * One color per kind of place, the same in both views. Checked with the
 * dataviz palette validator against the panel's surfaces (#1a41a3, #102c73,
 * #0a1c58): lightness band, chroma, colour-blind separation and contrast pass.
 */
export const SERIES: Record<Group, { name: string; color: string }> = {
  vault: { name: 'Stellar', color: '#4a9cf1' },
  venue: { name: 'Yield', color: '#cd8d18' },
  spoke: { name: 'Others', color: '#02b194' },
}
const ORDER: Group[] = ['vault', 'venue', 'spoke']
const OUTSIDE: Record<string, { name: string; icon: IconName }> = {
  [CUSTOMERS]: { name: 'Paid in', icon: 'coins' },
  [PAYEES]: { name: 'Paid out', icon: 'plane' },
  [MOVERS]: { name: 'Helpers', icon: 'robot' },
}

const nameOf = (id: string) => OUTSIDE[id]?.name ?? pocketInfo(id).short
const toUsdc = (stroops: bigint) => Number(stroops) / Number(U)

interface Props {
  state?: HubState
  events: ChainEvent[]
  history: boolean
  reduced: boolean
  onSelect: (pocket: string) => void
}

export function TreasuryGraph({ state, events, history, reduced, onSelect }: Props) {
  const [view, setView] = useState<View>('flows')
  const [span, setSpan] = useState<Span>('all')
  const [table, setTable] = useState(false)
  const now = state ? Number(state.now) : Math.floor(Date.now() / 1000)
  const secs = SPANS.find(s => s.id === span)?.secs
  const from = secs === undefined ? undefined : now - secs
  // A window's start moves with the ledger clock; minutes are precise enough.
  const fromKey = from === undefined ? undefined : Math.floor(from / 60) * 60
  const f = useMemo(() => view === 'flows' ? flows(events, state, fromKey) : undefined, [view, events, state, fromKey])
  const series = useMemo(() => view === 'balances' ? balanceSeries(events, state) : [], [view, events, state])
  const shown = useMemo(() => windowed(series, fromKey), [series, fromKey])

  return (
    <section className="panel graph-panel" aria-labelledby="graph-title">
      <div className="panel-head">
        <h2 id="graph-title" className="graph-title"><Icon3D name="graph" size={36} />Where it went</h2>
        <div className="lm-filter" role="group" aria-label="View">
          <button type="button" aria-pressed={view === 'flows'} onClick={() => setView('flows')}>Flows</button>
          <button type="button" aria-pressed={view === 'balances'} onClick={() => setView('balances')}>Balances</button>
        </div>
      </div>
      <div className="graph-bar">
        <div className="lm-filter graph-small" role="group" aria-label="Window">
          {SPANS.map(s => <button key={s.id} type="button" aria-pressed={span === s.id} onClick={() => setSpan(s.id)}>{s.name}</button>)}
        </div>
        {f ? <FlowTotals flows={f} /> : <BalanceTotals points={shown} />}
        <div className="lm-filter graph-small graph-table-toggle">
          <button type="button" aria-pressed={table} onClick={() => setTable(!table)}>Table</button>
        </div>
      </div>
      {f
        ? table ? <FlowTable flows={f} /> : <FlowMap state={state} flows={f} reduced={reduced} history={history} onSelect={onSelect} />
        : table ? <BalanceTable points={shown} /> : <BalanceChart points={shown} history={history} />}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

function Total({ label, value, title }: { label: string; value: string; title?: string }) {
  return <span className="graph-total" title={title}><small>{label}</small><b className="num">{value}</b></span>
}

function FlowTotals({ flows: f }: { flows: Flows }) {
  const earned = f.earned.size ? sum(f.earned.values()) : undefined
  return (
    <div className="graph-totals">
      <Total label="In" value={usdc(sum(f.paidIn.values()))} title="Paid in from outside the treasury, in USDC" />
      <Total label="Out" value={usdc(sum(f.paidOut.values()) + f.payoutFees)} title="Payouts, with the most their network fees can be, in USDC" />
      <Total label="Moved" value={usdc(f.moved)} title={`${f.moves} transfers between its networks, in USDC`} />
      {earned !== undefined && <Total label="Interest" value={(earned >= 0n ? '+' : '') + usdc(earned)} title="Earned by the yield account in this window, in USDC" />}
    </div>
  )
}

function BalanceTotals({ points }: { points: BalancePoint[] }) {
  const last = points[points.length - 1]
  const first = points[0]
  if (!last) return <div className="graph-totals" />
  const total = (p: BalancePoint) => p.vault + p.venue + p.spoke
  const change = total(last) - total(first)
  return (
    <div className="graph-totals">
      <Total label="Total" value={usdc(total(last))} title="Counted now, in USDC" />
      {points.length > 1 && <Total label="Change" value={(change >= 0n ? '+' : '') + usdc(change)} title="Since the first point in this window, in USDC" />}
      <Total label="Off target" value={weighted(last.d)} title="How far the balances are from the owner's targets now" />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Flows: networks as nodes, money as edges
// ---------------------------------------------------------------------------

interface Node { id: string; x: number; y: number; r: number; group?: Group }

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

/**
 * The treasury as it is: the vault in the middle, the spokes on an arc above it,
 * money in from the left and out to the right. Labels sit on the side no edge
 * comes from: above the spokes, below everything else.
 */
function layout(state: HubState | undefined, w: number, h: number): Map<string, Node> {
  const nodes = new Map<string, Node>()
  if (!state || !w) return nodes
  const narrow = w < 640
  const kinds = groups(state)
  const spokes = state.pockets.filter(p => kinds.get(p.name) === 'spoke')
  const venues = state.pockets.filter(p => kinds.get(p.name) === 'venue')
  const vault = state.pockets.find(p => kinds.get(p.name) === 'vault')
  const inset = narrow ? 32 : Math.max(76, w * 0.1)
  const middle = h * (narrow ? 0.56 : 0.6)
  spokes.forEach((p, i) => {
    // -1 at the left end of the arc, 1 at the right end.
    const t = spokes.length <= 1 ? 0 : (2 * i) / (spokes.length - 1) - 1
    nodes.set(p.name, { id: p.name, x: w / 2 + t * (w / 2 - inset), y: h * 0.17 + t * t * h * (narrow ? 0.1 : 0.12), r: narrow ? 21 : 32, group: 'spoke' })
  })
  nodes.set(CUSTOMERS, { id: CUSTOMERS, x: inset, y: middle + h * 0.06, r: narrow ? 22 : 30 })
  if (vault) nodes.set(vault.name, { id: vault.name, x: w / 2, y: middle, r: narrow ? 36 : 52, group: 'vault' })
  nodes.set(PAYEES, { id: PAYEES, x: w - inset, y: middle + h * 0.06, r: narrow ? 22 : 28 })
  const bottom = [...venues.map(p => p.name), MOVERS]
  const spread = Math.min(w - 2 * inset, narrow ? w * 0.62 : w * 0.46)
  bottom.forEach((id, i) => {
    const x = bottom.length === 1 ? w / 2 : w / 2 - spread / 2 + (i * spread) / (bottom.length - 1)
    nodes.set(id, { id, x, y: h * 0.86, r: id === MOVERS ? (narrow ? 20 : 25) : (narrow ? 24 : 32), group: kinds.get(id) })
  })
  return nodes
}

interface Curve { d: string; mid: { x: number; y: number }; label: { x: number; y: number } }

/** A quadratic curve from one node's rim to the other's, bowed aside when money went both ways. */
function curve(a: Node, b: Node, bow: number, labelAt = 0.5): Curve {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy) || 1
  const nx = -dy / len
  const ny = dx / len
  const c = { x: (a.x + b.x) / 2 + nx * bow, y: (a.y + b.y) / 2 + ny * bow }
  const from = toward(a, c, a.r + 4)
  const to = toward(b, c, b.r + 10)
  const at = (t: number) => ({
    x: (1 - t) ** 2 * from.x + 2 * (1 - t) * t * c.x + t ** 2 * to.x,
    y: (1 - t) ** 2 * from.y + 2 * (1 - t) * t * c.y + t ** 2 * to.y,
  })
  return { d: `M${from.x.toFixed(1)},${from.y.toFixed(1)} Q${c.x.toFixed(1)},${c.y.toFixed(1)} ${to.x.toFixed(1)},${to.y.toFixed(1)}`, mid: at(0.5), label: at(labelAt) }
}

function toward(n: { x: number; y: number }, c: { x: number; y: number }, r: number) {
  const dx = c.x - n.x
  const dy = c.y - n.y
  const len = Math.hypot(dx, dy) || 1
  return { x: n.x + (dx / len) * r, y: n.y + (dy / len) * r }
}

/** The pockets a flight is travelling between right now. */
function flightEnds(f: Flight, state: HubState): [string, string] | undefined {
  const vault = state.pockets.find(p => p.kind.tag === 'Vault')?.name ?? 'vault'
  const from = state.pockets[f.from]?.name
  const to = state.pockets[f.to]?.name
  if (!from || !to) return undefined
  switch (f.stage) {
    case 'Push': case 'Hop2': return [vault, to]
    case 'Recall': case 'Hop1': return [from, vault]
  }
}

type Hover = { key: string; x: number; y: number; body: ReactNode }

function FlowMap({ state, flows: f, reduced, history, onSelect }: { state?: HubState; flows: Flows; reduced: boolean; history: boolean; onSelect: (pocket: string) => void }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const [hover, setHover] = useState<Hover | null>(null)
  const nodes = useMemo(() => layout(state, w, h), [state, w, h])
  const narrow = w < 640
  const max = f.edges.reduce((m, e) => (e.amount > m ? e.amount : m), 0n)
  const width = (amount: bigint) => (max > 0n ? 1.6 + 7.4 * Math.sqrt(Number(amount) / Number(max)) : 1.6)
  const pairs = new Set(f.edges.map(e => `${e.from}>${e.to}`))
  const drawn = f.edges.flatMap(e => {
    const a = nodes.get(e.from)
    const b = nodes.get(e.to)
    if (!a || !b) return []
    // Two ways between the same pockets: each bows to its own side.
    const bow = pairs.has(`${e.to}>${e.from}`) ? (narrow ? 15 : 22) : 0
    // The two amounts of a pair sit apart; on a phone, a spoke's sits near it, where the fan is widest.
    const labelAt = bow ? (narrow ? 0.7 : 0.6) : narrow && b.group === 'spoke' ? (a.id !== CUSTOMERS ? 0.66 : Math.abs(b.x - a.x) < 20 ? 0.25 : 0.5) : 0.5
    return [{ edge: e, key: `${e.from}>${e.to}`, c: curve(a, b, bow, labelAt), w: width(e.amount) }]
  })
  const live = (state?.flights ?? []).flatMap(fl => {
    const ends = state && flightEnds(fl, state)
    const a = ends && nodes.get(ends[0])
    const b = ends && nodes.get(ends[1])
    if (!ends || !a || !b) return []
    const bow = pairs.has(`${ends[0]}>${ends[1]}`) && pairs.has(`${ends[1]}>${ends[0]}`) ? (narrow ? 15 : 22) : 0
    return [{ flight: fl, c: curve(a, b, bow) }]
  })
  const into = (id: string) => sum(f.edges.filter(e => e.to === id).map(e => e.amount))
  const outOf = (id: string) => sum(f.edges.filter(e => e.from === id).map(e => e.amount))

  const show = (key: string, x: number, y: number, body: ReactNode) => setHover({ key, x, y, body })
  const edgeTip = (e: Edge) => (
    <>
      <b>{nameOf(e.from)} → {nameOf(e.to)}</b>
      <span className="num">{usdc(e.amount)} USDC</span>
      <small>{e.count} {e.to === PAYEES ? (e.count === 1 ? 'payout' : 'payouts') : e.from === CUSTOMERS ? (e.count === 1 ? 'payment' : 'payments') : e.to === MOVERS ? (e.count === 1 ? 'reward' : 'rewards') : (e.count === 1 ? 'transfer' : 'transfers')} · last {ago(Math.max(0, Number(state?.now ?? 0) - e.last))}</small>
    </>
  )
  const nodeTip = (id: string) => {
    if (id === CUSTOMERS) return (
      <>
        <b>Paid in</b>
        {f.paidIn.size ? [...f.paidIn].map(([pocket, amount]) => <span key={pocket} className="num">{usdc(amount)} USDC into {nameOf(pocket)}</span>) : <span>Nothing paid in</span>}
        <small>{f.direct > 0n ? `${usdc(f.direct)} of it on Stellar; the rest from each network’s reports` : 'From each network’s reports'}</small>
      </>
    )
    if (id === PAYEES) return (
      <>
        <b>Paid out</b>
        {f.paidOut.size ? [...f.paidOut].map(([payee, amount]) => <span key={payee} className="num">{usdc(amount)} to {payeeName(payee)}</span>) : <span>No payouts</span>}
        {f.payoutFees > 0n && <small className="num">and up to {usdc(f.payoutFees)} of network fees</small>}
      </>
    )
    if (id === MOVERS) return (<><b>Helpers</b><span className="num">{usdc(f.tips)} USDC of rewards paid</span></>)
    const p = state?.pockets.find(x => x.name === id)
    return (
      <>
        <b>{infoFor(id, p?.kind).short}</b>
        {p && <span className="num">{usdc(p.e)} USDC</span>}
        <small className="num">In {usdc(into(id))} · out {usdc(outOf(id))}{f.earned.has(id) ? ` · interest ${usdc(f.earned.get(id)!)}` : ''}</small>
      </>
    )
  }

  const label = !state ? 'Reading testnet…'
    : `Flows: ${f.edges.length ? f.edges.slice(0, 6).map(e => `${nameOf(e.from)} to ${nameOf(e.to)} ${usdc(e.amount)} USDC`).join('; ') : 'none in this window'}. The table view lists every flow.`
  return (
    <div className="graph-map" ref={ref} role="group" aria-label={label} onPointerLeave={() => setHover(null)}>
      <svg className="graph-edges" width={w} height={h} viewBox={`0 0 ${w || 1} ${h || 1}`} aria-hidden="true">
        <defs>
          <marker id="graph-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" fill="#d6e9ff" />
          </marker>
          <marker id="graph-arrow-hot" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" fill="#fff" />
          </marker>
        </defs>
        {drawn.map(({ key, c, w: sw }) => (
          <path key={key} d={c.d} className="graph-edge" data-hot={hover?.key === key || undefined} strokeWidth={sw}
            markerEnd={`url(#${hover?.key === key ? 'graph-arrow-hot' : 'graph-arrow'})`} />
        ))}
        {drawn.map(({ key, c, edge }) => (
          <path key={'hit' + key} d={c.d} className="graph-hit"
            onPointerEnter={() => show(key, c.mid.x, c.mid.y, edgeTip(edge))}
            onPointerMove={() => hover?.key !== key && show(key, c.mid.x, c.mid.y, edgeTip(edge))} />
        ))}
        {live.map(({ flight, c }) => reduced
          ? <circle key={String(flight.id)} className="graph-flight" r="5" cx={c.mid.x} cy={c.mid.y} />
          : (
            <circle key={String(flight.id)} className="graph-flight" r="5">
              <animateMotion dur="2.4s" repeatCount="indefinite" path={c.d} />
            </circle>
          ))}
      </svg>
      {drawn.map(({ key, c, edge }) => (
        <span key={'l' + key} className="graph-amount num" data-hot={hover?.key === key || undefined} style={{ left: c.label.x, top: c.label.y }} aria-hidden="true">{usdc(edge.amount)}</span>
      ))}
      {[...nodes.values()].map(n => {
        const outside = OUTSIDE[n.id]
        const p = state?.pockets.find(x => x.name === n.id)
        const info = infoFor(n.id, p?.kind)
        const style = { left: n.x, top: n.y, '--r': n.r + 'px' } as CSSProperties
        const mark = outside ? <Icon3D name={outside.icon} size={n.r * 2} /> : <World info={info} size={n.r * 2} />
        const amount = outside
          ? (n.id === CUSTOMERS ? sum(f.paidIn.values()) : n.id === PAYEES ? sum(f.paidOut.values()) + f.payoutFees : f.tips)
          : p?.e ?? 0n
        const name = outside ? outside.name : narrow && n.group === 'spoke' ? TAGS[info.short] ?? info.short : info.short
        const text = (
          <span className={`graph-label${n.group === 'spoke' ? ' graph-label-above' : n.group === 'vault' ? ' graph-label-vault' : ''}`}>
            <b>{n.group && (n.group !== 'spoke' || !narrow) && <i className="graph-dot" style={{ background: SERIES[n.group].color }} />}{name}</b>{' '}
            <small className="num">{usdc(amount)}</small>
          </span>
        )
        const enter = () => show(n.id, n.x, n.y - n.r, nodeTip(n.id))
        return outside ? (
          <div key={n.id} className="graph-node graph-outside" data-quiet={amount === 0n || undefined} style={style} onPointerEnter={enter}>
            {mark}{text}
          </div>
        ) : (
          <button key={n.id} type="button" className="graph-node" style={style} onPointerEnter={enter} onFocus={enter} onBlur={() => setHover(null)}
            onClick={() => onSelect(n.id)} aria-label={`${name}, ${usdc(amount)} USDC. Open it.`}>
            {mark}{text}
          </button>
        )
      })}
      {state && history && !f.edges.length && <p className="graph-empty">No money moved in this window.</p>}
      {!state && <p className="graph-empty">Reading testnet…</p>}
      {hover && <Tip x={hover.x} y={hover.y} w={w}>{hover.body}</Tip>}
    </div>
  )
}

/** A network's name, short enough for six in a row on a phone. */
const TAGS: Record<string, string> = { Arbitrum: 'Arb', Ethereum: 'Eth', Polygon: 'Poly' }

function payeeName(key: string): string {
  const cctp = /^(\d+):(.*)$/.exec(key)
  if (cctp) return `${short(cctp[2], 6, 4)} on ${chainLabel(Number(cctp[1])).replace(/ (testnet|Sepolia|Amoy)$/i, '')}`
  return short(key, 4, 4)
}

function Tip({ x, y, w, side, children }: { x: number; y: number; w: number; side?: boolean; children: ReactNode }) {
  if (side) {
    // Beside the crosshair, on whichever side has room, so the points stay visible.
    const right = x + 250 < w
    return <div className="graph-tip graph-tip-side" role="status" style={right ? { left: x + 14, top: y } : { right: w - x + 14, top: y }}>{children}</div>
  }
  // Above the point, kept inside the frame.
  const left = Math.min(Math.max(x, 110), Math.max(110, w - 110))
  return <div className="graph-tip" role="status" style={{ left, top: y }}>{children}</div>
}

function FlowTable({ flows: f }: { flows: Flows }) {
  if (!f.edges.length) return <p className="empty">No money moved in this window.</p>
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Flows table">
      <table className="table">
        <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">USDC</th><th scope="col">Count</th><th scope="col">Latest</th></tr></thead>
        <tbody>
          {f.edges.map(e => (
            <tr key={`${e.from}>${e.to}`}>
              <th scope="row">{nameOf(e.from)}</th>
              <td style={{ textAlign: 'left' }}>{nameOf(e.to)}</td>
              <td className="num">{usdc(e.amount)}</td>
              <td className="num">{e.count}</td>
              <td>{dateUtc(e.last)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Balances: the snapshots as stacked areas, and the distance from target below them
// ---------------------------------------------------------------------------

/** The points inside the window, starting with the last one before it so the lines reach its edge. */
function windowed(points: BalancePoint[], from?: number): BalancePoint[] {
  if (from === undefined) return points
  const first = points.findIndex(p => p.t >= from)
  if (first < 0) return points.slice(-1)
  return points.slice(Math.max(0, first - 1))
}

const hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
const md = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const STEPS = [900, 1800, 3600, 7200, 10_800, 21_600, 43_200, 86_400, 172_800, 604_800]

function timeTicks(t0: number, t1: number, room: number): { t: number; text: string }[] {
  const most = Math.max(2, Math.floor(room / 72))
  const step = STEPS.find(s => (t1 - t0) / s <= most) ?? STEPS[STEPS.length - 1]
  const ticks: { t: number; text: string }[] = []
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push({ t, text: step >= 86_400 ? md.format(t * 1000) : hm.format(t * 1000) })
  return ticks
}

function niceMax(v: number, steps = 4): { max: number; step: number } {
  if (v <= 0) return { max: 1, step: 1 / steps }
  const raw = v / steps
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * pow).find(s => s >= raw) ?? 10 * pow
  return { max: Math.ceil(v / step) * step, step }
}

const numberText = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(2).replace(/\.?0+$/, ''))

function BalanceChart({ points, history }: { points: BalancePoint[]; history: boolean }) {
  const [ref, { w }] = useSize<HTMLDivElement>()
  const [at, setAt] = useState<number | null>(null)
  const narrow = w < 640
  const H1 = narrow ? 210 : 260
  const GAP = 40
  const H2 = narrow ? 84 : 104
  const pad = { l: 44, r: narrow ? 14 : 100, t: 14, b: 26 }
  const height = pad.t + H1 + GAP + H2 + pad.b
  const plotW = Math.max(1, w - pad.l - pad.r)

  if (!points.length) return <div className="graph-chart" ref={ref}><p className="graph-empty">{history ? 'No snapshot yet.' : 'Reading testnet…'}</p></div>

  const t0 = points[0].t
  const t1 = points[points.length - 1].t
  const spanT = Math.max(1, t1 - t0)
  const x = (t: number) => pad.l + (points.length === 1 ? plotW / 2 : ((t - t0) / spanT) * plotW)
  const totals = points.map(p => toUsdc(p.vault + p.venue + p.spoke))
  const top = niceMax(Math.max(...totals) * 1.05)
  const y = (v: number) => pad.t + H1 - (v / top.max) * H1
  const ds = points.map(p => toUsdc(p.d / 10_000n))
  const dTop = niceMax(Math.max(...ds) * 1.05, 2)
  const y2 = (v: number) => pad.t + H1 + GAP + H2 - (v / dTop.max) * H2

  // Stacked from the bottom: vault, venue, spokes.
  const levels = points.map(p => {
    const v = toUsdc(p.vault)
    const n = v + toUsdc(p.venue)
    return [v, n, n + toUsdc(p.spoke)]
  })
  const line = (k: number) => levels.map((l, i) => `${i ? 'L' : 'M'}${x(points[i].t).toFixed(1)},${y(l[k]).toFixed(1)}`).join(' ')
  const area = (k: number) => {
    const upper = levels.map((l, i) => `${i ? 'L' : 'M'}${x(points[i].t).toFixed(1)},${y(l[k]).toFixed(1)}`).join(' ')
    const lower = levels.map((l, i) => `L${x(points[i].t).toFixed(1)},${y(k ? l[k - 1] : 0).toFixed(1)}`).reverse().join(' ')
    return `${upper} ${lower} Z`
  }
  const dLine = ds.map((d, i) => `${i ? 'L' : 'M'}${x(points[i].t).toFixed(1)},${y2(d).toFixed(1)}`).join(' ')
  const dArea = `${dLine} L${x(t1).toFixed(1)},${y2(0).toFixed(1)} L${x(t0).toFixed(1)},${y2(0).toFixed(1)} Z`
  const ticks = points.length > 1 ? timeTicks(t0, t1, plotW) : []
  const yTicks: number[] = []
  for (let v = 0; v <= top.max + 1e-9; v += top.step) yTicks.push(v)
  const dots = points.length <= 40

  // Direct labels at the right end, each in the middle of its band, nudged apart.
  const last = levels[levels.length - 1]
  const lastPoint = points[points.length - 1]
  const ends = ORDER.map((g, k) => ({ g, y: y(((k ? last[k - 1] : 0) + last[k]) / 2), v: lastPoint[g] }))
  for (let i = 1; i < ends.length; i++) if (ends[i - 1].y - ends[i].y < 16) ends[i].y = ends[i - 1].y - 16

  const pick = (clientX: number, el: Element) => {
    const box = el.getBoundingClientRect()
    const px = clientX - box.left
    let best = 0
    for (let i = 1; i < points.length; i++) if (Math.abs(x(points[i].t) - px) < Math.abs(x(points[best].t) - px)) best = i
    setAt(best)
  }
  const onKey = (e: KeyboardEvent<SVGRectElement>) => {
    if (e.key === 'ArrowLeft') setAt(i => Math.max(0, (i ?? points.length) - 1))
    else if (e.key === 'ArrowRight') setAt(i => Math.min(points.length - 1, (i ?? -1) + 1))
    else if (e.key === 'Escape') setAt(null)
    else return
    e.preventDefault()
  }
  const p = at === null ? undefined : points[at]

  return (
    <div className="graph-chart" ref={ref}>
      <div className="graph-legend" aria-hidden="true">
        {ORDER.map(g => <span key={g}><i style={{ background: SERIES[g].color }} />{SERIES[g].name}</span>)}
        <span className="graph-legend-d"><i />Off target</span>
      </div>
      {w > 0 && (
        <svg width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img"
          aria-label={`USDC held at ${points.length} snapshots, from ${dateUtc(t0)} to ${dateUtc(t1)}: now ${numberText(totals[totals.length - 1])} USDC, ${numberText(ds[ds.length - 1])} off target. The table view lists every point.`}>
          {yTicks.map(v => (
            <g key={v}>
              <line x1={pad.l} x2={pad.l + plotW} y1={y(v)} y2={y(v)} className="graph-grid" />
              <text x={pad.l - 8} y={y(v) + 4} className="graph-axis" textAnchor="end">{numberText(v)}</text>
            </g>
          ))}
          <text x={pad.l} y={pad.t + H1 + GAP - 12} className="graph-axis graph-axis-title">Off target</text>
          {[0, dTop.max].map(v => (
            <g key={'d' + v}>
              <line x1={pad.l} x2={pad.l + plotW} y1={y2(v)} y2={y2(v)} className="graph-grid" />
              <text x={pad.l - 8} y={y2(v) + 4} className="graph-axis" textAnchor="end">{numberText(v)}</text>
            </g>
          ))}
          {ticks.map(tk => <text key={tk.t} x={x(tk.t)} y={height - 6} className="graph-axis" textAnchor="middle">{tk.text}</text>)}
          {ORDER.map((g, k) => <path key={'a' + g} d={area(k)} fill={SERIES[g].color} className="graph-wash" />)}
          {ORDER.map((g, k) => <path key={'l' + g} d={line(k)} stroke={SERIES[g].color} className="graph-line" />)}
          <path d={dArea} className="graph-wash graph-d-wash" />
          <path d={dLine} className="graph-line graph-d-line" />
          {dots && points.map((pt, i) => (
            <g key={pt.t}>
              {ORDER.map((g, k) => <circle key={g} cx={x(pt.t)} cy={y(levels[i][k])} r="4" fill={SERIES[g].color} className="graph-mark" />)}
              <circle cx={x(pt.t)} cy={y2(ds[i])} r="4" className="graph-mark graph-d-mark" />
            </g>
          ))}
          {!narrow && ends.map(e => (
            <text key={e.g} x={pad.l + plotW + 12} y={e.y + 4} className="graph-end">
              {SERIES[e.g].name} <tspan className="num">{usdc(e.v)}</tspan>
            </text>
          ))}
          {p && (
            <line x1={x(p.t)} x2={x(p.t)} y1={pad.t} y2={pad.t + H1 + GAP + H2} className="graph-cross" />
          )}
          {p && ORDER.map((g, k) => <circle key={'h' + g} cx={x(p.t)} cy={y(levels[at!][k])} r="5" fill={SERIES[g].color} className="graph-mark" />)}
          {p && <circle cx={x(p.t)} cy={y2(ds[at!])} r="5" className="graph-mark graph-d-mark" />}
          <rect x={pad.l - 12} y={0} width={plotW + 24} height={height} className="graph-overlay" tabIndex={0}
            aria-label="Move through the snapshots with the arrow keys"
            onPointerMove={(e: PointerEvent<SVGRectElement>) => pick(e.clientX, e.currentTarget.ownerSVGElement ?? e.currentTarget)}
            onPointerLeave={() => setAt(null)} onKeyDown={onKey} onFocus={() => setAt(i => i ?? points.length - 1)} onBlur={() => setAt(null)} />
        </svg>
      )}
      {p && (
        <Tip x={x(p.t)} y={pad.t + 30} w={w} side>
          <b>{p.live ? 'Now' : dateUtc(p.t)}</b>
          <span className="num graph-tip-total">{usdc(p.vault + p.venue + p.spoke)} USDC</span>
          {ORDER.map(g => <span key={g} className="graph-tip-row"><i style={{ background: SERIES[g].color }} />{SERIES[g].name}<b className="num">{usdc(p[g])}</b></span>)}
          <span className="graph-tip-row"><i className="graph-tip-d" />Off target<b className="num">{weighted(p.d)}</b></span>
        </Tip>
      )}
      {points.length < 3 && <p className="graph-note">A snapshot is written to the ledger every 30 minutes; the line grows with them.</p>}
    </div>
  )
}

function BalanceTable({ points }: { points: BalancePoint[] }) {
  if (!points.length) return <p className="empty">No snapshot yet.</p>
  const rows = [...points].reverse().slice(0, 80)
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Balances table">
      <table className="table">
        <thead><tr><th scope="col">Time (UTC)</th>{ORDER.map(g => <th key={g} scope="col">{SERIES[g].name}</th>)}<th scope="col">Total</th><th scope="col">Off target</th></tr></thead>
        <tbody>
          {rows.map(p => (
            <tr key={p.t}>
              <th scope="row">{p.live ? 'Now' : dateUtc(p.t)}</th>
              {ORDER.map(g => <td key={g} className="num">{usdc(p[g])}</td>)}
              <td className="num">{usdc(p.vault + p.venue + p.spoke)}</td>
              <td className="num">{weighted(p.d)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
