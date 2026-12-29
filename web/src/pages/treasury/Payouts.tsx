// The plan, and what has been paid.

import { useMemo, useState } from 'react'
import { CalendarPlus, Check, Coins, Download, Lock } from 'lucide-react'
import { Icon3D } from '../../components/Icon3D.tsx'
import { Loading } from '../../components/Loading.tsx'
import { PaidRow, PayoutRow } from '../../components/PayoutRow.tsx'
import { download } from '../../data/csv.ts'
import { toPlan } from '../../data/draft.ts'
import { centUp, usdc, when, zone } from '../../data/format.ts'
import { eventsCsv, describe } from '../../data/history.ts'
import { big, type ChainEvent } from '../../data/model.ts'
import { useWords } from '../../data/names.ts'
import { feeOf, planOf } from '../../data/payouts.ts'
import { dashboardHref } from '../../data/personalAgent.ts'
import { useVisit } from '../../data/visit.ts'
import type { Act } from '../Treasury.tsx'

const SHOWN = 8

export function Payouts({ onAct }: { onAct: (act: Act) => void }) {
  const { id, state, role, error, events, labels } = useVisit()
  const paid = useMemo(() => events.filter(e => e.name === 'paid').reverse(), [events])
  if (!state) return <Loading>{error ? 'Waiting for testnet…' : 'Reading the plan…'}</Loading>
  const plan = planOf(state)
  const covered = plan.promised ? Number(((plan.promised - plan.short) * 100n) / plan.promised) : 100
  const { runsOut } = plan
  const lone = runsOut && runsOut.o.left <= 1 && plan.lines.filter(line => line.status === 'short').length === 1
  return (
    <>
      {plan.promised > 0n && (
        <section className="cover lm-rim" data-short={plan.short ? '' : undefined} aria-label="Promised against the pot">
          <p><small>Promised</small><b className="num">{usdc(plan.promised - plan.fees)}</b>{plan.fees > 0n && <small className="num">+ up to {usdc(plan.fees)} for delivery</small>}</p>
          <span className="cover-bar" role="img" aria-label={`${covered}% covered`}><i style={{ width: `${covered}%` }} />{!plan.short && <Check size={15} strokeWidth={3.2} aria-hidden="true" />}</span>
          <p><small>In the pot</small><b className="num">{usdc(plan.pot)}</b></p>
          {runsOut && (
            <div className="cover-note">
              <p><b className="num">{usdc(centUp(plan.short))} USDC</b> is still missing{lone ? ' for ' : '. The first payout without its money is '}{labels[String(runsOut.o.id)] || `payout ${runsOut.o.id}`}, due {when(runsOut.due)}.</p>
              <button type="button" className="glass-button lm-rim head-action" onClick={() => onAct('cover')}><Coins size={17} aria-hidden="true" />Put money in</button>
            </div>
          )}
        </section>
      )}
      <section className="panel" aria-labelledby="plan-title">
        <div className="panel-head">
          <h2 id="plan-title"><Icon3D name="calendar" size={34} />On the plan{plan.lines.length > 0 && <small>your time, {zone()}</small>}</h2>
          {role !== 'owner' && <p className="locked"><Lock size={15} aria-hidden="true" />{role === 'guardian' ? 'You can stop a payout, not add one' : 'Only the owner approves payouts'}</p>}
        </div>
        {plan.lines.length > 0 && <p className="plan-agent">When a payment is due and funded, anyone can send it. Orrery checks the schedule for you. <a className="inline" href={dashboardHref(id)}>{role === 'owner' ? 'Manage your agent' : 'View agent activity'}</a> or <a className="inline" href="#/agents/payment">see an example</a>.</p>}
        {plan.lines.length
          ? <ul className="payout-list">{plan.lines.map(line => <PayoutRow key={String(line.o.id)} line={line} manage />)}</ul>
          : (
            <div className="side-empty">
              <p>Nothing is planned.</p>
              {role === 'owner' && <button type="button" className="glass-button lm-rim head-action" onClick={() => onAct('plan')}><CalendarPlus size={17} aria-hidden="true" />{toPlan(id)}</button>}
            </div>
          )}
      </section>
      <Paid paid={paid} />
    </>
  )
}

function Paid({ paid }: { paid: ChainEvent[] }) {
  const words = useWords()
  const [all, setAll] = useState(false)
  if (!paid.length) return null
  const total = paid.reduce((sum, e) => sum + big(e.data.amount), 0n)
  const fees = paid.reduce((sum, e) => sum + feeOf(e), 0n)
  return (
    <section className="panel" aria-labelledby="paid-title">
      <div className="panel-head one">
        <h2 id="paid-title"><Icon3D name="plane" size={34} />Paid<small className="num">{usdc(total)} USDC{fees > 0n && ` + ${usdc(fees)} for delivery`}</small></h2>
        <div className="lm-filter">
          <button type="button" className="csv-button" title="Download the payouts made as CSV"
            onClick={() => download(`payouts-${new Date().toISOString().slice(0, 10)}.csv`, eventsCsv(paid.map(e => ({ e, line: describe(e, words) }))))}>
            <Download size={14} aria-hidden="true" />CSV
          </button>
        </div>
      </div>
      <ul className="payout-list">
        {(all ? paid : paid.slice(0, SHOWN)).map(e => <PaidRow key={e.id} e={e} paid={paid} />)}
      </ul>
      {!all && paid.length > SHOWN && <button type="button" className="glass-button lm-rim show-more" onClick={() => setAll(true)}>Show all <small className="muted">{paid.length - SHOWN} more</small></button>}
    </section>
  )
}
