// A network's target as a bar, and everything the treasury knows about one
// network. The contract calls it a pocket, and its target a band.

import { useState, type CSSProperties } from 'react'
import { ArrowLeftRight, ChevronLeft, ChevronRight, Link2, RotateCcw, Target } from 'lucide-react'
import { GlassWindow, IconButton } from '../lumen/components/Glass.tsx'
import { HUB, infoFor, pocketInfo, stellarAccount, stellarTx, txUrl } from '../data/config.ts'
import { ago, duration, short, usdc, usdc6 } from '../data/format.ts'
import { UNBOUNDED, standing, type HubState, type Pocket } from '../data/model.ts'
import { reopen } from '../data/networks.ts'
import { refresh } from '../data/store.ts'
import { External } from './Bits.tsx'
import { Problem } from './Form.tsx'
import { Loading } from './Loading.tsx'
import { TargetForm, setupText } from './NetworkForms.tsx'
import { useAction } from './useAction.ts'
import { World } from './World.tsx'

/**
 * Position on the bar, 0–1: below the band takes the first 30%, the band the
 * next 40%, and anything above it the rest, so every band reads the same.
 */
export function bandPosition(p: Pocket, value: bigint): number {
  const v = Number(value)
  const lo = Number(p.lo_eff)
  const open = p.hi_eff === UNBOUNDED
  const hi = open ? Infinity : Number(p.hi_eff)
  if (v <= lo) return lo > 0 ? Math.max(0, (v / lo) * 0.3) : 0.3
  if (open) return 0.3 + 0.7 * (1 - Math.exp(-(v - lo) / Math.max(lo, 1)))
  if (v <= hi) return 0.3 + (0.4 * (v - lo)) / Math.max(1, hi - lo)
  return Math.min(1, 0.7 + 0.3 * (1 - Math.exp(-(v - hi) / Math.max(hi - lo, hi * 0.25, 1))))
}

export function BandBar({ pocket }: { pocket: Pocket }) {
  const s = standing(pocket)
  const open = pocket.hi_eff === UNBOUNDED
  const at = bandPosition(pocket, pocket.e)
  const floor = pocket.band.floor > 0n ? bandPosition(pocket, pocket.band.floor) : undefined
  return (
    <span className="band" data-standing={s.kind} aria-hidden="true"
      style={{ '--at': at, '--hi': open ? 1 : 0.7 } as CSSProperties}>
      <i className="band-range" />
      {floor !== undefined && <i className="band-floor" style={{ '--floor': floor } as CSSProperties} />}
      <i className="band-mark" />
    </span>
  )
}

export const bandText = (p: Pocket) =>
  `${usdc(p.lo_eff)}–${p.hi_eff === UNBOUNDED ? 'no limit' : usdc(p.hi_eff)}`

export function standingText(p: Pocket) {
  if (p.quarantined) return 'Paused'
  if (p.impaired) return 'Closed to new money'
  const s = standing(p)
  return s.kind === 'in' ? 'On target' : s.kind === 'short' ? `${usdc(s.by)} short` : `${usdc(s.by)} over`
}

export function PocketWindow({ id, state, owner, name, balance, up, now, onClose, onPick }: {
  id: string
  state?: HubState
  /** The visitor is the owner. */
  owner: boolean
  name: string
  balance?: bigint | null
  /** Whether its vault is up, when that is known. */
  up?: boolean
  now: number
  onClose: () => void
  onPick: (name: string) => void
}) {
  const pockets = state?.pockets ?? []
  const index = pockets.findIndex(p => p.name === name)
  const p = pockets[index]
  const info = infoFor(name, pockets[index]?.kind)
  if (!state || !p) {
    return (
      <GlassWindow title={info.label} onClose={onClose} className="pocket-window">
        {pockets.length ? <p className="empty">This treasury has no network called “{name}”.</p> : <Loading>Reading testnet…</Loading>}
      </GlassWindow>
    )
  }
  const spoke = p.kind.tag === 'Spoke'
  const venue = p.kind.tag === 'Venue'
  const s = standing(p)
  const prev = pockets[(index - 1 + pockets.length) % pockets.length]
  const next = pockets[(index + 1) % pockets.length]
  const setup = setupText(state, p, up)
  const lastReport = Number(p.book.last_report)
  const rows: [string, string][] = [
    ['Arrived', `${usdc(p.w)} USDC`],
    ...(spoke && balance !== undefined && balance !== null ? [['Held there', `${usdc6(balance)} USDC`] as [string, string]] : []),
    ...(p.band.floor > 0n || id === HUB.contractId ? [['Always kept', `${usdc(p.band.floor)} USDC`] as [string, string]] : []),
    ...(spoke ? [
      ['Transfers arrive within', duration(Number(p.band.sla_secs))] as [string, string],
      ['Most on its way', `${usdc(p.route.cap)} USDC`] as [string, string],
      ['Most it costs, there / back', `${usdc(p.route.max_fee_out)} / ${usdc(p.route.max_fee_home)}`] as [string, string],
      ['Last report', p.book.seq > 0n ? `#${p.book.seq}${lastReport ? `, ${ago(now - lastReport)}` : ''}` : 'None yet'] as [string, string],
    ] : []),
    ...(venue ? [
      ['Interest', info.aprBps !== undefined ? `${info.aprBps / 100}% a year${info.mock ? ', mock' : ''}` : 'Its own'] as [string, string],
      ['Transfers arrive', 'At once'] as [string, string],
      ['Reached from', 'Stellar only'] as [string, string],
      ['Most per transfer', `${usdc(p.route.cap)} USDC`] as [string, string],
    ] : []),
    ...(p.owed > 0n ? [['Promised soon', `${usdc(p.owed)} USDC`] as [string, string]] : []),
    ...(p.suspense > 0n ? [['Late, not counted', `${usdc(p.suspense)} USDC`] as [string, string]] : []),
    ...(p.backlog > 0n ? [['Late, still counted', `${usdc(p.backlog)} USDC`] as [string, string]] : []),
  ]

  return (
    <GlassWindow title={info.label} onClose={onClose} className="pocket-window">
      <div className="pocket-hero" data-standing={p.quarantined ? 'quarantined' : s.kind}>
        <World key={name} info={info} size={104} />
        <p><strong className="num">{usdc(p.e)}</strong> USDC</p>
        <span className={`lm-chip ${s.kind === 'in' && !p.quarantined && !p.impaired ? 'lm-chip-positive' : 'lm-chip-paper'}`}>{standingText(p)}</span>
      </div>
      <BandBar pocket={p} />
      <p className="band-scale" aria-hidden="true"><span>0</span><span>{usdc(p.lo_eff)}</span><span>{p.hi_eff === UNBOUNDED ? '' : usdc(p.hi_eff)}</span><span /></p>
      {setup && <p className="pocket-note">{setup}</p>}
      {p.quarantined && <p className="pocket-note">Something went wrong with a transfer here, so no new one starts until the owner has looked.</p>}
      {p.impaired && <p className="pocket-note">It lost money, so nothing new goes in until the owner has looked. Taking money out still works.</p>}
      {venue && info.mock && <p className="pocket-note">A mock for testnet: it pays a fixed rate from a reserve.</p>}
      <dl className="facts">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="num">{v}</dd></div>)}
      </dl>
      <p className="pocket-links">
        {spoke
          ? <External href={`${info.explorer}/address/${info.address}`}>Contract {short(info.address, 6, 4)}</External>
          : p.kind.tag === 'Venue'
            ? <External href={stellarAccount(p.kind.address)}>Contract {short(p.kind.address, 4, 4)}</External>
            : <External href={stellarAccount(id)}>Contract {short(id, 4, 4)}</External>}
        {info.deployTx && (spoke || id === HUB.contractId) && <External href={spoke ? txUrl(info.deployTx, name) : stellarTx(info.deployTx)}>Deployed</External>}
        {info.reserveTx && <External href={stellarTx(info.reserveTx)}>Reserve funded</External>}
        {info.registerTx && <External href={stellarTx(info.registerTx)}>Added</External>}
      </p>
      {id !== HUB.contractId ? owner && spoke && <OwnerActions key={name} id={id} state={state} pocket={p} /> : p.kind.tag !== 'Vault' && (
        <p className="pocket-actions">
          <a className="glass-button lm-rim head-action" href={`#/challenge/move/vault/${name}/1`}><ArrowLeftRight size={17} aria-hidden="true" />Move money here</a>
          {spoke && info.chainId && <a className="glass-button lm-rim head-action" href={`#/pay?to=${name}`}><Link2 size={17} aria-hidden="true" />Payment link</a>}
        </p>
      )}
      <nav className="lm-window-nav" aria-label="Other networks">
        <IconButton label={`Previous: ${pocketInfo(prev.name).label}`} onClick={() => onPick(prev.name)}><ChevronLeft size={19} /></IconButton>
        <span>{index + 1} / {pockets.length}</span>
        <IconButton label={`Next: ${pocketInfo(next.name).label}`} onClick={() => onPick(next.name)}><ChevronRight size={19} /></IconButton>
      </nav>
    </GlassWindow>
  )
}

/** With a guardian, both keys sign a change of the rules, so the target stays as it is here. */
function OwnerActions({ id, state, pocket }: { id: string; state: HubState; pocket: Pocket }) {
  const [editing, setEditing] = useState(false)
  const action = useAction()
  if (editing) return <TargetForm id={id} state={state} pocket={pocket} onDone={() => setEditing(false)} />
  return (
    <>
      <p className="pocket-actions">
        {pocket.quarantined && <button type="button" className="glass-button lm-rim head-action" disabled={!!action.busy} onClick={() => void action.run(say => reopen(id, state.owner, pocket.name, say)).then(() => refresh(id))}><RotateCcw size={17} aria-hidden="true" />{action.busy ?? 'Start transfers again'}</button>}
        {!state.guardian && <button type="button" className="glass-button lm-rim head-action" onClick={() => setEditing(true)}><Target size={17} aria-hidden="true" />Change the target</button>}
      </p>
      <Problem>{action.error}</Problem>
    </>
  )
}
