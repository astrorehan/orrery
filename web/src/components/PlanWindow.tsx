// The owner's one act: whom to pay, how much and when. One signature for as
// many as a transaction holds. What is for now is paid in the same one.

import { useEffect, useId, useRef, useState, type ClipboardEvent, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { CalendarClock, ClipboardPaste, PenLine, Plus, Send, X } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { Avatar } from './Avatar.tsx'
import { Tx } from './Bits.tsx'
import { Choice, Field, Problem, Submit } from './Form.tsx'
import { Icon3D } from './Icon3D.tsx'
import { give } from './PassOn.tsx'
import { Route } from './Route.tsx'
import { linkTo } from './ShareWindow.tsx'
import { useAction } from './useAction.ts'
import { useUnready } from './useUnready.ts'
import { FORWARD_FEE } from '../data/bill.ts'
import { DESK, SPOKES } from '../data/config.ts'
import { AT_ONCE, NAME_MAX, PLAN_MAX, bytesIn, planPayouts, readLabels, type Planned } from '../data/desk.ts'
import { begun, keepPlan, type Begun } from '../data/draft.ts'
import { centUp, duration, short, usdc, when, zone } from '../data/format.ts'
import { KINDS } from '../data/kinds.ts'
import type { Payee } from '../data/model.ts'
import { EVM, answers, batches, comesHomeIn, newest, parseList, planOf, type PastedList } from '../data/payouts.ts'
import { treasuryHref } from '../data/route.ts'
import { canSign } from '../data/signer.ts'
import { refresh } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'
import { parseUsdc6 } from '../data/wallet.ts'
import { isStrkey } from '../data/xdr.ts'
import '../styles/plan.css'

interface Row extends Begun {
  key: number
  /** From a pasted list: what it lacks is said at once. */
  listed?: boolean
}
/** What a row lacks, and in which of its fields. */
interface Lack { at: 'label' | 'to' | 'amount' | 'network'; text: string }

/** Networks a payee can be on besides Stellar, and what a pasted list may call them. */
const NETWORKS = SPOKES.map(s => ({ domain: s.domain, label: s.label, names: [s.name, s.short, s.label] }))
const NAMES = NETWORKS.flatMap(n => n.names)
const domainOf = (name?: string) => NETWORKS.find(n => n.names.some(x => x.toLowerCase() === name?.toLowerCase()))?.domain
/** Open payouts a treasury holds at most. */
const MOST_OPEN = 32

const EVERY = { once: 0, week: 7 * 86_400, fortnight: 14 * 86_400, month: 30 * 86_400 }
type Every = keyof typeof EVERY
const OFTEN: Record<Every, string> = { once: 'Once', week: 'Weekly', fortnight: 'Every 2 weeks', month: 'Every 30 days' }

let next = 1
const row = (label = ''): Row => ({ key: next++, label, to: '', amount: '' })
const stroops = (amount = '') => (parseUsdc6(amount) ?? 0n) * 10n
const sumOf = (list: { amount: string }[]) => list.reduce((sum, r) => sum + stroops(r.amount), 0n)
const payouts = (n: number) => `${n} payout${n === 1 ? '' : 's'}`

function localInput(epochSecs: number) {
  const at = new Date(epochSecs * 1000)
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

/** The visitor's local time as a date field wants it, an hour from now and on the half hour. */
function soon(notice: number) {
  const at = new Date(Date.now() + Math.max(3600, notice + 300) * 1000)
  at.setMinutes(Math.ceil(at.getMinutes() / 30) * 30, 0, 0)
  return localInput(Math.floor(at.getTime() / 1000))
}

/** Round up to the next whole minute so a quick preset is always still ahead. */
const inSeconds = (secs: number) => localInput(Math.ceil((Date.now() / 1000 + secs) / 60) * 60)

export function PlanWindow({ onClose }: { onClose: () => void }) {
  const { id, card, state, me, events } = useVisit('history')
  const notice = Number(state?.notice ?? 0n)
  /** The first plan starts with the labels its kind usually has. */
  const blank = () => (state?.obligations.length || events.some(e => e.name === 'paid') ? [''] : KINDS[card?.kind ?? 'cash'].plan).map(label => row(label))
  const [start, setStart] = useState<{ rows: Row[]; kept: boolean }>(() => {
    const kept = begun(id).map(r => ({ ...row(), ...r }))
    return { rows: kept.length ? kept : blank(), kept: kept.length > 0 }
  })
  const [rows, setRows] = useState(start.rows)
  const [timing, setTiming] = useState<'now' | 'date'>(start.rows[0].firstBill ? 'date' : 'now')
  const [date, setDate] = useState(() => soon(notice))
  const [every, setEvery] = useState<Every>('once')
  const [count, setCount] = useState('3')
  const [tried, setTried] = useState(false)
  /** The newest row, which takes the focus. */
  const [added, setAdded] = useState(() => rows[0].key)
  /** The box to paste a list into is open. */
  const [box, setBox] = useState(false)
  /** A pasted list that waits to hear whether it takes the place of what is typed. */
  const [list, setList] = useState<PastedList>()
  /** What the last list came to, to hold against the original. */
  const [read, setRead] = useState<{ n: number; sum: bigint; total?: bigint; left: string[]; cut: number }>()
  /** What became of a question for an address, or of the answer to one. */
  const [told, setTold] = useState<string>()
  const [done, setDone] = useState<{ paid: number; planned: number; first: Planned; hash: string; asked: boolean }>()
  const action = useAction()
  const mute = useUnready(rows.map(r => r.to))
  useEffect(() => { if (rows !== start.rows) keepPlan(id, rows) }, [id, rows, start])
  const form = useId()
  const fields = useRef<HTMLFormElement>(null)

  const at = timing === 'date' ? Math.floor(new Date(date).getTime() / 1000) : 0
  const typed = every === 'once' ? 1 : Number(count)
  const wrongCount = every !== 'once' && !(Number.isInteger(typed) && typed >= 2 && typed <= 10_000) ? '2 or more times' : undefined
  const times = wrongCount ? 1 : typed
  const change = (key: number, patch: Partial<Row>) => { action.clear(); setRows(all => all.map(r => (r.key === key ? { ...r, ...patch } : r))) }
  /** Rows with an address on another network, and no network yet. */
  const lost = rows.filter(r => EVM.test(r.to.trim()) && r.domain === undefined)

  const payeeOf = (r: Row): Payee | undefined => {
    const to = r.to.trim()
    if (isStrkey(to, 'G') || isStrkey(to, 'C')) return { tag: 'Stellar', address: to }
    return EVM.test(to) && r.domain !== undefined ? { tag: 'Cctp', domain: r.domain, address: to } : undefined
  }
  const lackOf = (r: Row): Lack | undefined => {
    const to = r.to.trim()
    const ask = tried || r.listed
    if (to === id || to === DESK) return { at: 'to', text: 'That is the treasury itself' }
    if (!to) return ask ? { at: 'to', text: 'Who gets it?' } : undefined
    if (!payeeOf(r)) return !EVM.test(to) ? { at: 'to', text: 'Not an address: on Stellar it starts with G, elsewhere with 0x' } : ask ? { at: 'network', text: 'Pick the network' } : undefined
    if (bytesIn(r.label.trim()) > NAME_MAX) return { at: 'label', text: 'That label is too long' }
    if (!parseUsdc6(r.amount)) return r.amount.trim() || ask ? { at: 'amount', text: 'How much?' } : undefined
    return undefined
  }

  const total = sumOf(rows)
  const fees = rows.reduce((sum, r) => sum + (payeeOf(r)?.tag === 'Cctp' ? FORWARD_FEE : 0n), 0n)
  const whole = (total + fees) * BigInt(times)
  const plan = state && planOf(state)
  const left = plan ? plan.pot - plan.promised - whole : 0n
  const wrongDate = timing === 'date' && (!at || at < Date.now() / 1000 + notice)
    ? notice ? `This treasury gives ${duration(notice)} notice. Pick a later time.` : 'Pick a time that is still ahead.' : undefined
  /** Money on another network has to come home before a payout can leave: seconds that takes. */
  const wait = state && timing === 'now' && !notice ? comesHomeIn(state, total + fees) : 0
  const atOnce = timing === 'now' && !notice && !wait
  const room = MOST_OPEN - (state?.obligations.length ?? 0)
  // Payouts for now are also sent in the transaction, so fewer of them fit in one.
  const share = (to?: Payee) => 1 / (atOnce ? AT_ONCE[to?.tag ?? 'Stellar'] : PLAN_MAX)
  const signatures = batches(rows, r => share(payeeOf(r))).length

  const sendsNow = atOnce && every === 'once'
  const first = timing === 'date' ? at : Date.now() / 1000 + notice + wait
  const last = when(first + (times - 1) * EVERY[every])

  async function submit(e: FormEvent) {
    e.preventDefault()
    flushSync(() => setTried(true))
    if (!state || wrongDate || wrongCount || rows.some(r => !payeeOf(r) || !parseUsdc6(r.amount) || lackOf(r))) {
      fields.current!.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      return
    }
    const plan: Planned[] = rows.map(r => {
      const payee = payeeOf(r)!
      return { label: r.label.trim(), payee, amount: parseUsdc6(r.amount)! * 10n, maxFee: payee.tag === 'Cctp' ? FORWARD_FEE : 0n, due: BigInt(wait ? Math.floor(Date.now() / 1000) + wait : at), every: BigInt(EVERY[every]), count: times }
    })
    const asked = rows.some(r => r.asked)
    let paid = 0
    let planned = 0
    let hash = ''
    await action.run(async onStage => {
      // A lost reply can leave a draft after an approval. The desk keeps
      // its label even when the payout has already left the plan.
      if (rows[0].firstBill && (newest(state.obligations, events) || (await readLabels(id, ['1']))[0])) {
        keepPlan(id, rows.slice(1))
        window.location.hash = `${treasuryHref(id)}?payout=1`
        return
      }
      for (const batch of batches(plan, p => share(p.payee))) {
        const sent = await planPayouts(id, state.owner, batch, onStage)
        paid += sent.events.filter(e => e.name === 'paid').length
        planned += sent.events.filter(e => e.name === 'obligation').length
        hash = sent.hash
        // What has gone through is off the form, should a later batch fail.
        setRows(all => all.slice(batch.length))
      }
      setDone({ paid, planned: planned - paid, first: plan[0], hash, asked })
    })
    refresh(id)
  }

  const filled = rows.filter(r => r.to.trim() || r.amount.trim() || r.asked)

  function startOver() {
    const fresh = blank()
    keepPlan(id, [])
    setStart({ rows: fresh, kept: false })
    setRows(fresh)
    setAdded(fresh[0].key)
  }

  /** Puts a list below the rows in `keep`. Whom it gives no label takes one of `labels`, in order. */
  function fill({ entries, total: says, left: over }: PastedList, keep: Row[], labels: Row[]) {
    const all = [...keep, ...entries.map((entry, i): Row => ({ ...row(entry.label || labels[i]?.label), to: entry.to, amount: entry.amount, domain: domainOf(entry.on), listed: true }))]
    setRows(all.slice(0, room))
    setAdded(all[keep.length].key)
    setTold(undefined)
    setRead({ n: entries.length, sum: sumOf(entries), total: says === undefined ? undefined : stroops(says), left: over, cut: Math.max(0, all.length - room) })
    setList(undefined)
  }
  /** Somebody whose address is not known yet is asked for it with a link (GetPaid.tsx). */
  async function ask(r: Row) {
    // A name can come back next month: the link is about a payout after those there are now.
    const after = newest(state?.obligations ?? [], events)
    const url = `${linkTo(id)}?get=${encodeURIComponent(r.label.trim())}${after ? `&after=${after}` : ''}`
    const way = await give({ url })
    if (way === 'dropped') return
    change(r.key, { asked: true })
    const link = `The link for ${r.label.trim() || 'them'}`
    setTold(`${way === 'copied' ? `${link} is copied. Send it to them` : way === 'failed' ? `${link}: ${url} Send it to them` : `${link} is sent`}, and paste what comes back anywhere here.`)
  }
  /** Reads a list copied from a spreadsheet or a chat. False when it is none. */
  function take(text: string): boolean {
    // What somebody sent back goes where it was asked.
    const back = answers(text, rows)
    if (back) {
      flushSync(() => {
        action.clear()
        setBox(false)
        setRows(all => all.map((r, i) => { const a = back.find(b => b.at === i); return a ? { ...r, to: a.to, domain: domainOf(a.on) } : r }))
        setTold(`${back.map(a => rows[a.at].label.trim()).join(', ')}: ${back.length > 1 ? 'the addresses are in' : rows[back[0].at].to.trim() ? 'the address is changed' : 'the address is in'}.`)
      })
      const amounts = [...fields.current!.querySelectorAll<HTMLInputElement>('.plan-row input[inputmode="decimal"]')]
      back.map(a => amounts[a.at]).find(input => !input.value)?.focus()
      return true
    }
    const found = parseList(text, NAMES)
    if (!found.entries.length) return false
    action.clear()
    setBox(false)
    setTold(undefined)
    if (!filled.length) fill(found, [], rows)
    else if (found.entries.some(entry => entry.amount)) setList(found)
    else {
      // Without one amount it is no sheet, but an answer whose payout is not here.
      fill(found, filled, rows.filter(r => !filled.includes(r)))
      setTold(`${found.entries.map(entry => `“${entry.label || short(entry.to)}”`).join(', ')} ${found.entries.length > 1 ? 'were' : 'was'} not in this plan. Now added at the end.`)
    }
    return true
  }
  const paste = (e: ClipboardEvent) => { if (take(e.clipboardData.getData('text'))) e.preventDefault() }

  if (done) {
    const many = done.paid + done.planned
    return (
      <GlassWindow title="Payouts" onClose={onClose}>
        <div className="done">
          <Route state="done" label={done.paid ? 'Sent from the pot' : 'On the plan'} from={<Icon3D name={KINDS[card?.kind ?? 'cash'].icon} size={92} />}
            to={done.paid ? <Avatar name={done.first.label} seed={done.first.payee.address} on={done.first.payee} /> : <Icon3D name="calendar" size={92} />} />
          <h3>{done.paid ? done.planned ? `${done.paid} sent, ${done.planned} on the plan.` : done.paid > 1 ? `${done.paid} payouts sent.` : `${usdc(done.first.amount)} USDC sent.` : many > 1 ? `${many} payouts are on the plan.` : 'It is on the plan.'}</h3>
          <p>{done.planned > 0 && !done.first.due && !notice ? 'What is on the plan waits for the pot, or for the payee to accept USDC.' : done.paid ? 'Everyone with the link sees it.' : 'Everyone with the link sees it. When it is due, anyone can press Send.'}{done.asked && ' The link you sent now shows them where the money is.'} <Tx hash={done.hash}>Transaction</Tx></p>
          <div className="form-foot"><button type="button" className="glass-button lm-rim" onClick={onClose} autoFocus>Done</button></div>
        </div>
      </GlassWindow>
    )
  }

  return (
    <GlassWindow title="Plan payouts" onClose={onClose} className="wide">
      <form ref={fields} className="form plan-form" onSubmit={submit} onPaste={paste} noValidate>
        <ul className="plan-rows">
          {rows.map((r, i) => {
            const lack = lackOf(r)
            const address = r.to.trim()
            const about = `${form}-${r.key}`
            const bad = (at: Lack['at']) => lack?.at === at && { 'aria-invalid': true, 'aria-describedby': about }
            const whose = r.label.trim() || `payout ${i + 1}`
            const named = (field: string) => (rows.length > 1 ? `${field}, ${whose}` : undefined)
            return (
              <li key={r.key} className="plan-row">
                <Field label="What for" aria-label={rows.length > 1 ? `What for, payout ${i + 1}` : undefined} value={r.label} onChange={e => change(r.key, { label: e.target.value })} placeholder="1st place" disabled={!!action.busy} autoFocus={r.key === added} {...bad('label')} />
                <Field label="To" aria-label={named('To')} value={r.to} onChange={e => change(r.key, { to: e.target.value })} placeholder="G… or 0x…" spellCheck={false} disabled={!!action.busy} {...bad('to')}
                  tool={!address && !action.busy && (
                    <>
                      {me && <button type="button" className="to-me" aria-label={named('To me')} onClick={() => change(r.key, { to: me })}>me</button>}
                      <button type="button" className="ask-them" aria-label={named(`Ask ${r.asked ? 'again' : 'them'} for their address`)} title="A link that asks them for their address" onClick={() => void ask(r)}>{r.asked ? 'ask again' : 'ask them'}</button>
                    </>
                  )} />
                <Field label="Amount" aria-label={named('Amount')} unit="USDC" inputMode="decimal" value={r.amount} onChange={e => change(r.key, { amount: e.target.value })} placeholder="0.00" disabled={!!action.busy} {...bad('amount')} />
                <button type="button" className="plan-drop" aria-label={`Remove ${whose}`} title="Remove" disabled={rows.length < 2 || !!action.busy} onClick={() => setRows(all => all.filter(x => x.key !== r.key))}><X size={17} /></button>
                {EVM.test(address) && (
                  <NetworkField name={named('On which network')} value={r.domain} onPick={domain => change(r.key, { domain })} disabled={!!action.busy} bad={bad('network')}
                    others={lost.length} onAll={() => setRows(all => all.map(x => (lost.includes(x) ? { ...x, domain: r.domain } : x)))} />
                )}
                {lack ? <small id={about} className="field-problem">{lack.text}</small>
                  : mute.has(address) && <small className="field-problem warn">This account does not accept USDC yet. It gets paid once it does.</small>}
              </li>
            )
          })}
        </ul>

        {list ? (
          <div className="plan-list" role="group" aria-label="Your list">
            <p><b>{payouts(list.entries.length)}, {usdc(sumOf(list.entries))} USDC</b> in your list.</p>
            <span>
              <button type="button" onClick={() => fill(list, [], rows)} autoFocus>Replace the {filled.length} here</button>
              <button type="button" onClick={() => fill(list, filled, rows.filter(r => !filled.includes(r)))}>Add them</button>
            </span>
          </div>
        ) : told ? <p className="plan-read" role="status">{told}</p> : read ? (
          <p className="plan-read" role="status" data-off={(read.total !== undefined && read.total !== read.sum) || read.cut > 0 || undefined}>
            {read.total === undefined || read.total === read.sum
              ? `${payouts(read.n)} from your list, ${read.sum ? `${usdc(read.sum)} USDC` : 'with no amount'}${read.total === undefined ? '' : ', as its total says'}.`
              : `${payouts(read.n)} from your list come to ${usdc(read.sum)} USDC, but its total says ${usdc(read.total)}.`}
            {read.cut > 0 && ` The last ${read.cut} did not fit: a treasury holds ${MOST_OPEN} open payouts at a time.`}
            {read.left.length > 0 && ` Left out: ${read.left.slice(0, 3).map(line => `“${line.length > 40 ? `${line.slice(0, 40)}…` : line}”`).join(', ')}${read.left.length > 3 ? ` and ${read.left.length - 3} more` : ''}.`}
          </p>
        ) : start.kept && !action.busy && <p className="plan-read">Your unfinished plan, kept in this browser. <button type="button" className="to-me" onClick={startOver}>start over</button></p>}
        {box && <ListBox take={take} />}
        <div className="plan-more">
          <button type="button" className="more" disabled={rows.length >= room || !!action.busy} onClick={() => { const fresh = row(); setAdded(fresh.key); setRows(all => [...all, fresh]) }}><Plus size={17} aria-hidden="true" />Add a payout</button>
          <button type="button" className="more" aria-expanded={box} disabled={!!action.busy} onClick={() => setBox(!box)}><ClipboardPaste size={16} aria-hidden="true" />Paste a list</button>
        </div>

        <div className="plan-when">
          <Choice label="When" value={timing} onPick={setTiming} options={[{ id: 'now', name: notice ? `In ${duration(notice)}` : 'Now', icon: Send }, { id: 'date', name: 'On a date', icon: CalendarClock }]} />
          <Choice label="How often" value={every} onPick={setEvery} options={(Object.keys(OFTEN) as Every[]).map(e => ({ id: e, name: OFTEN[e] }))} />
          <div className="plan-times">
            {timing === 'date' && (
              <div className="plan-date-group">
                <Field label={every === 'once' ? 'Date' : 'First on'} note={`Your time, ${zone(at || undefined)}`} type="datetime-local" value={date} onChange={e => setDate(e.target.value)} problem={wrongDate} disabled={!!action.busy} />
                <div className="plan-presets" role="group" aria-label="Quick times">
                  {notice === 0 ? <>
                    <button type="button" className="to-me" disabled={!!action.busy} onClick={() => setDate(inSeconds(120))}>In 2 min</button>
                    <button type="button" className="to-me" disabled={!!action.busy} onClick={() => setDate(inSeconds(300))}>In 5 min</button>
                  </> : <button type="button" className="to-me" disabled={!!action.busy} onClick={() => setDate(inSeconds(notice + 120))}>Soonest</button>}
                  <button type="button" className="to-me" disabled={!!action.busy} onClick={() => setDate(soon(notice))}>In 1 hour</button>
                </div>
              </div>
            )}
            {every !== 'once' && <Field label="How many times" inputMode="numeric" value={count} onChange={e => setCount(e.target.value)} problem={wrongCount} disabled={!!action.busy} />}
          </div>
        </div>

        <div className="plan-sum" data-short={left < 0n || undefined}>
          <p><span>Total{times > 1 && ` for ${times} times`}</span><b className="num">{usdc(whole)}<small>USDC</small></b></p>
          <p>{left < 0n
            ? <>The pot is {usdc(centUp(-left))} short of all that is planned. A payout waits until its money is there.</>
            : <>After this, {usdc(left)} in the pot is still free.</>}{fees > 0n && <> Includes up to {usdc(fees * BigInt(times))} for delivery on other networks.</>}</p>
        </div>

        <div className="form-foot">
          <Submit icon={sendsNow ? Send : PenLine} busy={action.busy} disabled={!canSign || !state || !!list}>{sendsNow ? rows.length > 1 ? `Send ${rows.length} payouts now` : 'Send now' : `Approve ${payouts(rows.length * times)}`}</Submit>
          <p className="form-note">
            {wait > 0 && `Part of the money is on another network and comes home first: this can go in ${duration(wait)}. `}
            {every !== 'once' ? `${atOnce ? 'The first goes now' : `The first is due ${when(first)}`}, the last ${last}. ` : timing === 'date' && !wrongDate ? `Due ${when(at)}. ` : ''}
            {signatures > 1 ? `${signatures} signatures: one transaction cannot hold them all.` : rows.length > 1 && 'One signature for the whole list.'}
          </p>
        </div>
        <Problem>{action.error}</Problem>
      </form>
    </GlassWindow>
  )
}

function NetworkField({ name, value, onPick, disabled, bad, others, onAll }: {
  name?: string
  value?: number
  onPick: (domain: number) => void
  disabled: boolean
  bad: object | false
  /** Rows that still have no network, and a way to give them this one. */
  others: number
  onAll: () => void
}) {
  const id = useId()
  return (
    <span className="field plan-network">
      <span className="field-head">
        <label htmlFor={id}>On which network</label>
        {value !== undefined && others > 0 && <small><button type="button" className="to-me" onClick={onAll}>the other {others === 1 ? 'one' : others} too</button></small>}
      </span>
      <span className="field-box"><select id={id} aria-label={name} value={value ?? ''} onChange={e => onPick(Number(e.target.value))} disabled={disabled} {...bad}>
        {value === undefined && <option value="">Pick a network</option>}
        {NETWORKS.map(n => <option key={n.domain} value={n.domain}>{n.label}</option>)}
      </select></span>
    </span>
  )
}

/** Where a list goes. Pasted here it is read at once (the form's onPaste); typed, when asked. */
function ListBox({ take }: { take: (text: string) => boolean }) {
  const id = useId()
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState(false)
  return (
    <span className="field plan-box">
      <label htmlFor={id}>One payout to a line</label>
      <textarea id={id} rows={3} value={text} onChange={e => { setText(e.target.value); setWrong(false) }} placeholder={'1st place   G…   50\n2nd place   0x…   30   Base'} spellCheck={false} autoFocus
        aria-invalid={wrong} aria-describedby={wrong ? `${id}-wrong` : undefined} />
      {wrong && <small id={`${id}-wrong`} className="field-problem">No address or amount there</small>}
      {text.trim() && <button type="button" className="glass-button lm-rim head-action" onClick={() => setWrong(!take(text))}>Use this list</button>}
    </span>
  )
}
