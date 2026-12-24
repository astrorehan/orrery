// What the owner decides about networks: which ones to use, how much stays on
// each, and what helpers earn for keeping it that way.

import { useState, type FormEvent } from 'react'
import { Check, House, Plus } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { Field, Problem, Submit } from './Form.tsx'
import { Picker } from './Picker.tsx'
import { useAction } from './useAction.ts'
import { World } from './World.tsx'
import { infoFor } from '../data/config.ts'
import { duration, usdc, usdcPlain } from '../data/format.ts'
import type { HubState, Pocket } from '../data/model.ts'
import { addNetwork, setReward, setTarget, unused } from '../data/networks.ts'
import { refresh } from '../data/store.ts'
import { A_TRANSFER, stroopsFrom, targetFrom } from '../data/targets.ts'

/** The two amounts a network lives between, as typed. */
function useTarget(st: HubState, first: [string, string]) {
  const [[lo, hi], set] = useState(first)
  const [tried, setTried] = useState(false)
  const read = targetFrom(lo, hi, st.params.min_move)
  return {
    target: read.target,
    /** Say what is wrong with fields left empty, too. */
    try: () => setTried(true),
    fields: (
      <div className="form-row">
        <Field label="Keep at least" unit="USDC" inputMode="decimal" placeholder="10.00" value={lo} onChange={e => set([e.target.value, hi])} problem={tried || lo.trim() ? read.lo : undefined} autoFocus />
        <Field label="Bring home above" unit="USDC" inputMode="decimal" placeholder={read.target && !hi.trim() ? usdcPlain(read.target.hi) : '20.00'} value={hi} onChange={e => set([lo, e.target.value])} problem={read.hi} />
      </div>
    ),
  }
}

export function AddNetwork({ id, state, onClose }: { id: string; state: HubState; onClose: () => void }) {
  const nets = unused(state)
  const [name, setName] = useState((nets.find(n => n.name === 'arc') ?? nets[0]).name)
  const net = nets.find(n => n.name === name)!
  const target = useTarget(state, ['', ''])
  const action = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
    target.try()
    const t = target.target
    if (!t) return
    void action.run(say => addNetwork(id, state.owner, net, t.lo, t.hi, say)).then(ok => { if (ok) { refresh(id); onClose() } })
  }
  return (
    <GlassWindow title="Add a network" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <Picker label="Keep some USDC on" value={name} onPick={setName} disabled={!!action.busy} options={nets.map(n => ({ id: n.name, label: n.short, title: n.label, picture: <World info={n} size={50} /> }))} />
        {target.fields}
        <p className="form-note">Transfers there take up to {duration(net.sla)}. Payouts always leave from Stellar: what they need comes home first. A network stays on the list for good, but you can bring everything home.</p>
        <div className="form-foot"><Submit icon={Plus} busy={action.busy}>Add {net.short}</Submit></div>
        <Problem>{action.error}</Problem>
      </form>
    </GlassWindow>
  )
}

/** A network's target, for the owner to change, in the network's own window. */
export function TargetForm({ id, state, pocket, onDone }: { id: string; state: HubState; pocket: Pocket; onDone: () => void }) {
  const { lo, hi } = pocket.band
  const target = useTarget(state, [usdcPlain(lo), hi < 0n ? '' : usdcPlain(hi)])
  const action = useAction()
  const save = (lo: bigint, hi: bigint) => void action.run(say => setTarget(id, state, pocket.name, lo, hi, say)).then(ok => { if (ok) { refresh(id); onDone() } })
  const t = target.target
  return (
    <form className="form target-form" onSubmit={e => { e.preventDefault(); target.try(); if (t) save(t.lo, t.hi) }}>
      {target.fields}
      <div className="form-foot">
        <Submit icon={Check} busy={action.busy} disabled={!!t && t.lo === lo && t.hi === hi}>Save</Submit>
        {!action.busy && hi !== 0n && <button type="button" className="glass-button lm-rim head-action" onClick={() => save(0n, 0n)}><House size={17} aria-hidden="true" />Bring everything home</button>}
      </div>
      <Problem>{action.error}</Problem>
    </form>
  )
}

/** What helpers can earn in a day. The project's own helper works for nothing too. */
export function RewardForm({ id, state }: { id: string; state: HubState }) {
  const now = state.params.tip_budget
  const [aDay, setADay] = useState(now ? usdcPlain(now) : '')
  const action = useAction()
  const next = aDay.trim() ? stroopsFrom(aDay) : 0n
  return (
    <form className="form reward-form" onSubmit={e => { e.preventDefault(); if (next !== undefined && next !== now) void action.run(say => setReward(id, state, next, say)).then(() => refresh(id)) }}>
      <Field label="Rewards for helpers, at most a day" note={now ? `${usdc(state.budget.tip_left)} left today` : undefined} unit="USDC" inputMode="decimal" placeholder="0.50" value={aDay} onChange={e => setADay(e.target.value)} problem={next === undefined ? 'An amount, or nothing' : undefined} />
      <p className="form-note">Paid from the pot: at most {usdcPlain(A_TRANSFER)} for one transfer, and only when it arrives on time. More than before counts from tomorrow. With none, Orrery’s own helper still makes the transfers.</p>
      <div className="form-foot"><Submit icon={Check} busy={action.busy} disabled={next === undefined || next === now}>Save</Submit></div>
      <Problem>{action.error}</Problem>
    </form>
  )
}

/** Whether a vault is up, in the words of a card or its window. */
export function setupText(state: HubState, p: Pocket, up?: boolean): string | undefined {
  if (p.kind.tag !== 'Spoke' || up !== false) return undefined
  return state.vault_balance >= state.params.min_move
    ? `Its vault on ${infoFor(p.name, p.kind).short} is being set up. That takes a minute or two.`
    : 'Its vault is set up once there is money to send.'
}
