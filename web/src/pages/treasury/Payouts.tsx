// The plan, and what has been paid.

import { useMemo, useState } from 'react'
import { CalendarPlus, Check, Download, Lock } from 'lucide-react'
import { Avatar } from '../../components/Avatar.tsx'
import { Tx } from '../../components/Bits.tsx'
import { Icon3D } from '../../components/Icon3D.tsx'
import { PayoutRow, payeeText } from '../../components/PayoutRow.tsx'
import { download } from '../../data/csv.ts'
import { dateUtc, usdc, when } from '../../data/format.ts'
import { eventsCsv, describe } from '../../data/history.ts'
import { big, payeeFrom, type ChainEvent } from '../../data/model.ts'
import { planOf } from '../../data/payouts.ts'
import type { Native } from '../../data/xdr.ts'
import { useVisit } from '../../data/visit.ts'
import type { Act } from '../Treasury.tsx'

const SHOWN = 8

export function Payouts({ onAct }: { onAct: (act: Act) => void }) {
  const { state, role, error, events, labels } = useVisit()
  const paid = useMemo(() => events.filter(e => e.name === 'paid').reverse(), [events])
  if (!state) return <p className="empty">{error ? 'Waiting for testnet…' : 'Reading the plan…'}</p>
  const plan = planOf(state)
  const covered = plan.promised ? Number(((plan.promised - plan.short) * 100n) / plan.promised) : 100
  return (
    <>
      {plan.promised > 0n && (
        <section className="cover lm-rim" data-short={plan.short ? '' : undefined} aria-label="Promised against the pot">
          <p><small>Promised</small><b className="num">{usdc(plan.promised)}</b></p>
          <span className="cover-bar" role="img" aria-label={`${covered}% covered`}><i style={{ width: `${covered}%` }} />{!plan.short && <Check size={15} strokeWidth={3.2} aria-hidden="true" />}</span>
          <p><small>In the pot</small><b className="num">{usdc(plan.pot)}</b></p>
          {plan.short > 0n && <p className="cover-note">{usdc(plan.short)} USDC still missing{plan.runsOut ? `. The pot covers everything until ${when(plan.runsOut)}.` : '.'}</p>}
        </section>
      )}
      <section className="panel" aria-labelledby="plan-title">
        <div className="panel-head">
          <h2 id="plan-title"><Icon3D name="calendar" size={34} />On the plan</h2>
          {role !== 'owner' && <p className="locked"><Lock size={15} aria-hidden="true" />{role === 'guardian' ? 'You can stop a payout, not add one' : 'Only the owner can change it'}</p>}
        </div>
        {plan.lines.length
          ? <ul className="payout-list">{plan.lines.map(line => <PayoutRow key={String(line.o.id)} line={line} manage />)}</ul>
          : (
            <div className="side-empty">
              <p>Nothing is planned.</p>
              {role === 'owner' && <button type="button" className="glass-button lm-rim head-action" onClick={() => onAct('plan')}><CalendarPlus size={17} aria-hidden="true" />Plan a payout</button>}
            </div>
          )}
      </section>
      <Paid paid={paid} labels={labels} />
    </>
  )
}

function Paid({ paid, labels }: { paid: ChainEvent[]; labels: Record<string, string> }) {
  const { isMe } = useVisit()
  const [all, setAll] = useState(false)
  if (!paid.length) return null
  const total = paid.reduce((sum, e) => sum + big(e.data.amount), 0n)
  return (
    <section className="panel" aria-labelledby="paid-title">
      <div className="panel-head">
        <h2 id="paid-title"><Icon3D name="plane" size={34} />Paid<small className="num">{usdc(total)} USDC</small></h2>
        <div className="lm-filter">
          <button type="button" className="csv-button" title="Download the payouts made as CSV"
            onClick={() => download(`payouts-${new Date().toISOString().slice(0, 10)}.csv`, eventsCsv(paid.map(e => ({ e, line: describe(e, undefined, labels) }))))}>
            <Download size={14} aria-hidden="true" />CSV
          </button>
        </div>
      </div>
      <ul className="payout-list">
        {(all ? paid : paid.slice(0, SHOWN)).map(e => {
          const payee = payeeFrom(e.data.payee as Native[])
          const name = labels[String(e.topics[0])] || `Payout ${String(e.topics[0])}`
          const at = Date.parse(e.closedAt) / 1000
          return (
            <li key={e.id} className="payout-row" data-status="paid">
              <Avatar name={name} seed={payee.address} size={42} on={payee} />
              <span className="payout-who"><b>{name}</b><small>To {isMe(payee) ? 'you' : payeeText(payee)}</small></span>
              <span className="payout-sum num">{usdc(big(e.data.amount))}</span>
              <span className="payout-state"><span className="state paid"><Check size={14} strokeWidth={3} aria-hidden="true" /><Tx hash={e.txHash}><time dateTime={e.closedAt} title={dateUtc(at)}>{when(at)}</time></Tx></span></span>
            </li>
          )
        })}
      </ul>
      {!all && paid.length > SHOWN && <button type="button" className="glass-button lm-rim show-more" onClick={() => setAll(true)}>Show all <small className="muted">{paid.length - SHOWN} more</small></button>}
    </section>
  )
}
