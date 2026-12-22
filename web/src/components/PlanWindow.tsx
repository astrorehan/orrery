// The owner's one act: whom to pay, how much and when. One signature for as
// many as a transaction holds. What is for now is paid in the same one.

import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent } from 'react'
import { CalendarClock, PenLine, Plus, Send, X } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { Avatar } from './Avatar.tsx'
import { Tx } from './Bits.tsx'
import { Choice, Field, Problem, Submit } from './Form.tsx'
import { Icon3D } from './Icon3D.tsx'
import { Route } from './Route.tsx'
import { useAction } from './useAction.ts'
import { DESK, SPOKES } from '../data/config.ts'
import { AT_ONCE, NAME_MAX, PLAN_MAX, bytesIn, planPayouts, type Planned } from '../data/desk.ts'
import { duration, usdc, when } from '../data/format.ts'
import { KINDS } from '../data/kinds.ts'
import type { Payee } from '../data/model.ts'
import { batches, parseList, planOf } from '../data/payouts.ts'
import { canSign, usdcOf } from '../data/signer.ts'
import { refresh } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'
import { parseUsdc6 } from '../data/wallet.ts'
import { isStrkey } from '../data/xdr.ts'
import '../styles/plan.css'

interface Row { key: number; label: string; to: string; amount: string; /** The network of a 0x address, once it is picked. */ domain?: number }

/** Networks a payee can be on besides Stellar, and what a pasted list may call them. */
const NETWORKS = SPOKES.map(s => ({ domain: s.domain, label: s.label, names: [s.name, s.short, s.label] }))
const domainOf = (name?: string) => NETWORKS.find(n => n.names.some(x => x.toLowerCase() === name?.toLowerCase()))?.domain
const EVM = /^0x[0-9a-fA-F]{40}$/
/** Open payouts a treasury holds at most. */
const MOST_OPEN = 32
/** The most Circle may take to deliver a payout on another network, in stroops. */
const FORWARD_FEE = 1_000_000n

const EVERY = { once: 0, week: 7 * 86_400, fortnight: 14 * 86_400, month: 30 * 86_400 }
type Every = keyof typeof EVERY

let next = 1
const row = (label = '', to = '', amount = '', domain?: number): Row => ({ key: next++, label, to, amount, domain })

/** The visitor's local time as a date field wants it, an hour from now and on the half hour. */
function soon(notice: number) {
  const at = new Date(Date.now() + Math.max(3600, notice + 300) * 1000)
  at.setMinutes(Math.ceil(at.getMinutes() / 30) * 30, 0, 0)
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function PlanWindow({ onClose }: { onClose: () => void }) {
  const { id, card, state, me, events } = useVisit()
  const notice = Number(state?.notice ?? 0n)
  // The first plan starts with the labels its kind usually has.
  const [rows, setRows] = useState<Row[]>(() => (state?.obligations.length || events.some(e => e.name === 'paid') ? [''] : KINDS[card?.kind ?? 'cash'].plan).map(label => row(label)))
  const [timing, setTiming] = useState<'now' | 'date'>('now')
  const [date, setDate] = useState(() => soon(notice))
  const [every, setEvery] = useState<Every>('once')
  const [count, setCount] = useState('3')
  const [tried, setTried] = useState(false)
  /** Payouts of a pasted list there was no room for. */
  const [cut, setCut] = useState(0)
  const [done, setDone] = useState<{ paid: number; planned: number; first: Planned; hash: string }>()
  const action = useAction()
  const mute = useReady(rows)

  const at = timing === 'date' ? Math.floor(new Date(date).getTime() / 1000) : 0
  const typed = every === 'once' ? 1 : Number(count)
  const wrongCount = every !== 'once' && !(Number.isInteger(typed) && typed >= 2 && typed <= 10_000) ? '2 or more times' : undefined
  const times = wrongCount ? 1 : typed
  const change = (key: number, patch: Partial<Row>) => { action.clear(); setRows(list => list.map(r => (r.key === key ? { ...r, ...patch } : r))) }
  /** The first network picked is everybody's who has none yet. */
  const pick = (key: number, domain: number) => { action.clear(); setRows(list => list.map(r => (r.key === key || r.domain === undefined ? { ...r, domain } : r))) }

  const payeeOf = (r: Row): Payee | undefined => {
    const to = r.to.trim()
    if (isStrkey(to, 'G') || isStrkey(to, 'C')) return { tag: 'Stellar', address: to }
    return EVM.test(to) && r.domain !== undefined ? { tag: 'Cctp', domain: r.domain, address: to } : undefined
  }
  const problemOf = (r: Row): string | undefined => {
    const to = r.to.trim()
    if (to === id || to === DESK) return 'That is the treasury itself'
    if (!to) return tried ? 'Who gets it?' : undefined
    if (!payeeOf(r)) return !EVM.test(to) ? 'Not an address: on Stellar it starts with G, elsewhere with 0x' : tried ? 'Pick the network' : undefined
    if (bytesIn(r.label.trim()) > NAME_MAX) return 'That label is too long'
    if (!parseUsdc6(r.amount)) return r.amount.trim() || tried ? 'How much?' : undefined
    return undefined
  }

  const total = rows.reduce((sum, r) => sum + (parseUsdc6(r.amount) ?? 0n) * 10n, 0n)
  const fees = rows.reduce((sum, r) => sum + (payeeOf(r)?.tag === 'Cctp' ? FORWARD_FEE : 0n), 0n)
  const whole = (total + fees) * BigInt(times)
  const plan = state && planOf(state)
  const left = plan ? plan.pot - plan.promised - whole : 0n
  const wrongDate = timing === 'date' && (!at || at < Date.now() / 1000 + notice)
    ? notice ? `This treasury gives ${duration(notice)} notice. Pick a later time.` : 'Pick a time that is still ahead.' : undefined
  const room = MOST_OPEN - (state?.obligations.length ?? 0)
  // Payouts for now are also sent in the transaction, so fewer of them fit in one.
  const share = (to?: Payee) => 1 / (timing === 'now' && !notice ? AT_ONCE[to?.tag ?? 'Stellar'] : PLAN_MAX)
  const signatures = batches(rows, r => share(payeeOf(r))).length

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setTried(true)
    const wrong = rows.findIndex(r => !payeeOf(r) || !parseUsdc6(r.amount) || problemOf(r))
    if (wrong >= 0) e.currentTarget.querySelectorAll<HTMLInputElement>('.plan-row')[wrong].querySelector('input')?.focus()
    if (!state || wrongDate || wrongCount || wrong >= 0) return
    const list: Planned[] = rows.map(r => {
      const payee = payeeOf(r)!
      return { label: r.label.trim(), payee, amount: parseUsdc6(r.amount)! * 10n, maxFee: payee.tag === 'Cctp' ? FORWARD_FEE : 0n, due: BigInt(at), every: BigInt(EVERY[every]), count: times }
    })
    let paid = 0
    let planned = 0
    let hash = ''
    await action.run(async onStage => {
      for (const batch of batches(list, p => share(p.payee))) {
        const sent = await planPayouts(id, state.owner, batch, onStage)
        paid += sent.events.filter(e => e.name === 'paid').length
        planned += sent.events.filter(e => e.name === 'obligation').length
        hash = sent.hash
        // What has gone through is off the form, should a later batch fail.
        setRows(all => all.slice(batch.length))
      }
      setDone({ paid, planned: planned - paid, first: list[0], hash })
    })
    refresh(id)
  }

  /** A list copied from a spreadsheet fills the rows, and takes the labels already there for those it gives none. */
  function paste(e: ClipboardEvent) {
    const list = parseList(e.clipboardData.getData('text'), NETWORKS.flatMap(n => n.names))
    if (!list.length) return
    e.preventDefault()
    action.clear()
    const filled = rows.filter(r => r.to.trim() || r.amount.trim())
    const blank = rows.filter(r => !filled.includes(r))
    const all = [...filled, ...list.map((l, i) => row(l.label || blank[i]?.label, l.to, l.amount, domainOf(l.on)))]
    setRows(all.slice(0, room))
    setCut(Math.max(0, all.length - room))
  }

  if (done) {
    const many = done.paid + done.planned
    return (
      <GlassWindow title="Payouts" onClose={onClose}>
        <div className="done">
          <Route state="done" label={done.paid ? 'Sent from the pot' : 'On the plan'} from={<Icon3D name={KINDS[card?.kind ?? 'cash'].icon} size={92} />}
            to={done.paid ? <Avatar name={done.first.label} seed={done.first.payee.address} on={done.first.payee} /> : <Icon3D name="calendar" size={92} />} />
          <h3>{done.paid ? done.planned ? `${done.paid} sent, ${done.planned} on the plan.` : done.paid > 1 ? `${done.paid} payouts sent.` : `${usdc(done.first.amount)} USDC sent.` : many > 1 ? `${many} payouts are on the plan.` : 'It is on the plan.'}</h3>
          <p>{done.planned > 0 && timing === 'now' && !notice ? 'What is on the plan waits for the pot, or for the payee to accept USDC.' : done.paid ? 'Everyone with the link sees it.' : 'Everyone with the link sees it. When it is due, anyone can press Send.'} <Tx hash={done.hash}>Transaction</Tx></p>
          <div className="form-foot"><button type="button" className="glass-button lm-rim" onClick={onClose}>Done</button></div>
        </div>
      </GlassWindow>
    )
  }

  return (
    <GlassWindow title="Plan payouts" onClose={onClose} className="wide">
      <form className="form plan-form" onSubmit={submit} onPaste={paste} noValidate>
        <ul className="plan-rows">
          {rows.map((r, i) => {
            const problem = problemOf(r)
            const address = r.to.trim()
            return (
              <li key={r.key} className="plan-row" data-wrong={problem && (tried || r.to.trim()) ? '' : undefined}>
                <Field label="What for" value={r.label} onChange={e => change(r.key, { label: e.target.value })} placeholder="1st place" disabled={!!action.busy} autoFocus={i === 0} />
                <Field label="To" note={!address && me ? <button type="button" className="to-me" onClick={() => change(r.key, { to: me })}>me</button> : undefined}
                  value={r.to} onChange={e => change(r.key, { to: e.target.value })} placeholder="G… or 0x…" spellCheck={false} disabled={!!action.busy} />
                <Field label="Amount" unit="USDC" inputMode="decimal" value={r.amount} onChange={e => change(r.key, { amount: e.target.value })} placeholder="0.00" disabled={!!action.busy} />
                <button type="button" className="plan-drop" aria-label={`Remove payout ${i + 1}`} title="Remove" disabled={rows.length < 2 || !!action.busy} onClick={() => setRows(list => list.filter(x => x.key !== r.key))}><X size={17} /></button>
                {EVM.test(address) && <NetworkField value={r.domain} onPick={domain => pick(r.key, domain)} disabled={!!action.busy} />}
                {problem ? (tried || address) && <small className="field-problem">{problem}</small>
                  : mute.has(address) && <small className="field-problem warn">This account does not accept USDC yet. It gets paid once it does.</small>}
              </li>
            )
          })}
        </ul>
        <button type="button" className="more plan-add" disabled={rows.length >= room || !!action.busy} onClick={() => setRows(list => [...list, row()])}><Plus size={17} aria-hidden="true" />Add a payout <small>or paste a list</small></button>
        {cut > 0 && <p className="form-problem">The last {cut} of that list did not fit: a treasury holds {MOST_OPEN} open payouts at a time.</p>}

        <div className="plan-when">
          <Choice label="When" value={timing} onPick={setTiming} options={[{ id: 'now', name: notice ? `In ${duration(notice)}` : 'Now', icon: Send }, { id: 'date', name: 'On a date', icon: CalendarClock }]} />
          <Choice label="How often" value={every} onPick={setEvery} options={[{ id: 'once', name: 'Once' }, { id: 'week', name: 'Weekly' }, { id: 'fortnight', name: 'Every 2 weeks' }, { id: 'month', name: 'Every 30 days' }]} />
          <div className="plan-times">
            {timing === 'date' && <Field label={every === 'once' ? 'Date' : 'First on'} type="datetime-local" value={date} onChange={e => setDate(e.target.value)} problem={wrongDate} disabled={!!action.busy} />}
            {every !== 'once' && <Field label="How many times" inputMode="numeric" value={count} onChange={e => setCount(e.target.value)} problem={wrongCount} disabled={!!action.busy} />}
          </div>
        </div>

        <div className="plan-sum" data-short={left < 0n || undefined}>
          <p><span>Total{times > 1 && ` for ${times} times`}</span><b className="num">{usdc(whole)}<small>USDC</small></b></p>
          <p>{left < 0n
            ? <>The pot is {usdc(-left)} short of all that is planned. A payout waits until its money is there.</>
            : <>After this, {usdc(left)} in the pot is still free.</>}{fees > 0n && <> Includes up to {usdc(fees * BigInt(times))} for delivery on other networks.</>}</p>
        </div>

        <div className="form-foot">
          <Submit icon={timing === 'now' && !notice ? Send : PenLine} busy={action.busy} disabled={!canSign || !state}>{timing === 'now' && !notice && every === 'once' ? 'Send now' : 'Put on the plan'}</Submit>
          <p className="form-note">{timing === 'date' && !wrongDate ? <>Due {when(at)}. </> : null}{signatures > 1 ? `${signatures} signatures: one transaction cannot hold them all.` : 'One signature for the whole list.'}</p>
        </div>
        <Problem>{action.error}</Problem>
      </form>
    </GlassWindow>
  )
}

function NetworkField({ value, onPick, disabled }: { value?: number; onPick: (domain: number) => void; disabled: boolean }) {
  const id = useId()
  return (
    <span className="field plan-network">
      <label htmlFor={id}>On which network</label>
      <span className="field-box"><select id={id} value={value ?? ''} onChange={e => onPick(Number(e.target.value))} disabled={disabled}>
        {value === undefined && <option value="">Pick a network</option>}
        {NETWORKS.map(n => <option key={n.domain} value={n.domain}>{n.label}</option>)}
      </select></span>
    </span>
  )
}

/** The Stellar addresses among the rows that cannot be paid in USDC yet. */
function useReady(rows: Row[]): Set<string> {
  const [mute, setMute] = useState(new Set<string>())
  const asked = useRef(new Set<string>())
  const list = rows.map(r => r.to.trim()).filter(to => isStrkey(to, 'G')).join()
  useEffect(() => {
    for (const to of list.split(',').filter(Boolean)) {
      if (asked.current.has(to)) continue
      asked.current.add(to)
      usdcOf(to).then(held => { if (held === undefined) setMute(old => new Set(old).add(to)) }, () => asked.current.delete(to))
    }
  }, [list])
  return mute
}
