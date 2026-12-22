// Payments into the live treasury's vaults on other networks, newest first,
// each with the reference its payer gave.

import { useState } from 'react'
import { ArrowRight, Download, Link2 } from 'lucide-react'
import { Tx } from './Bits.tsx'
import { Icon3D } from './Icon3D.tsx'
import { World } from './World.tsx'
import { pocketInfo } from '../data/config.ts'
import { csv, download } from '../data/csv.ts'
import { ago, dateUtc, duration, short, usdc6Exact } from '../data/format.ts'
import { countedBy, ordinal, paymentKey, paymentRows, refText, repeats, type Payment } from '../data/payments.ts'
import { useReceived } from '../data/received.ts'
import { useVisit } from '../data/visit.ts'

export function Received() {
  const { readAt, events, history } = useVisit('history')
  const received = useReceived()
  const [all, setAll] = useState(false)
  // Without the archive only the newest blocks were read: an empty list would say nothing true.
  if (!received || (!received.complete && !received.payments.length)) return null
  const { payments } = received
  const list = [...payments].reverse()
  const again = repeats(payments)
  const now = (readAt ?? Date.now()) / 1000
  const counted = (p: Payment) => {
    const e = countedBy(p, events)
    return e && { at: Date.parse(e.closedAt) / 1000, tx: e.txHash }
  }
  // A payment older than the events at hand may have been counted by one not loaded.
  // (One no report has followed yet is not counted, whatever events are loaded.)
  const covered = events.length ? Date.parse(events[0].closedAt) / 1000 : Infinity
  return (
    <section className="panel" aria-labelledby="received-title">
      <div className="panel-head">
        <h2 id="received-title"><Icon3D name="invoice" size={34} />From other networks</h2>
        <div className="lm-filter">
          <a href="#/pay"><Link2 size={14} aria-hidden="true" />Payment link</a>
          {list.length > 0 && (
            <button type="button" className="csv-button" title="Download these payments as CSV"
              onClick={() => download(`orrery-received-${new Date().toISOString().slice(0, 10)}.csv`, csv(paymentRows(payments, s => pocketInfo(s).label, counted)))}>
              <Download size={14} aria-hidden="true" />CSV
            </button>
          )}
        </div>
      </div>
      {!list.length ? <p className="empty">Nothing yet.</p> : (
        <>
          <ul className="rows events">
            {(all ? list : list.slice(0, 5)).map(p => <ReceivedRow key={paymentKey(p)} p={p} now={now} counted={counted(p)} waiting={history && p.at >= covered} nth={again.get(paymentKey(p))} />)}
          </ul>
          {!all && list.length > 5 && <button type="button" className="glass-button lm-rim show-more" onClick={() => setAll(true)}>Show all <small className="muted">{list.length - 5} more</small></button>}
        </>
      )}
    </section>
  )
}

function ReceivedRow({ p, now, counted, waiting, nth }: { p: Payment; now: number; counted?: { at: number; tx: string }; waiting: boolean; nth?: number }) {
  const info = pocketInfo(p.spoke)
  const ref = refText(p.ref)
  return (
    <li className="event">
      <World info={info} size={44} />
      <span className="event-text">
        <span className="row-title">
          {usdc6Exact(BigInt(p.amount6))} USDC <ArrowRight size={13} aria-hidden="true" /> {ref ? <span className="nowrap">{ref}</span> : ref === '' ? 'no reference' : <span className="mono" title={p.ref}>{short(p.ref, 6, 4)}</span>}
          {nth && <span className="lm-chip lm-chip-tint repeat-badge" title="An earlier payment carried the same reference">{ordinal(nth)} payment</span>}
        </span>
        <small className="row-detail">
          <span className="nowrap">on {info.label}</span> · <span className="nowrap">from {short(p.payer, 6, 4)}</span>
          {counted ? <> · <span className="nowrap"><Tx hash={counted.tx}>counted in {duration(Math.max(0, counted.at - p.at))}</Tx></span></>
            : (p.seq === null || (waiting && typeof p.seq === 'number')) && <> · <span className="nowrap">counting…</span></>}
        </small>
      </span>
      <span className="event-meta">
        <time dateTime={new Date(p.at * 1000).toISOString()} title={dateUtc(p.at)}>{ago(now - p.at)}</time>
        <Tx hash={p.tx} pocket={p.spoke} />
      </span>
    </li>
  )
}
