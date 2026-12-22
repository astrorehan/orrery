// Everything that has happened, newest first.

import { useMemo, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { EventRow } from '../../components/EventRow.tsx'
import { Loading } from '../../components/Loading.tsx'
import { HUB } from '../../data/config.ts'
import { download } from '../../data/csv.ts'
import { eventKind, type Kind } from '../../data/events.ts'
import { when } from '../../data/format.ts'
import { describe, eventsCsv, news } from '../../data/history.ts'
import { useNames, useWords } from '../../data/names.ts'
import { countedRefs, countsText } from '../../data/payments.ts'
import { useReceived } from '../../data/received.ts'
import { useVisit } from '../../data/visit.ts'

const PAGE = 14
const FILTERS: { id: 'all' | Kind; name: string }[] = [
  { id: 'all', name: 'All' },
  { id: 'in', name: 'In' },
  { id: 'payout', name: 'Out' },
  { id: 'move', name: 'Between networks' },
  { id: 'refusal', name: 'Refused' },
]

export function Activity() {
  const { events, history, since, readAt, error, state, id } = useVisit()
  const names = useNames()
  const words = useWords()
  const received = useReceived(id === HUB.contractId ? 'history' : 'off')
  const counts = useMemo(() => countedRefs(received?.payments ?? [], events), [received, events])
  const [filter, setFilter] = useState<'all' | Kind>('all')
  const [shown, setShown] = useState(PAGE)
  const lines = useMemo(() => news(events).reverse(), [events])
  const visible = useMemo(() => filter === 'all' ? lines : lines.filter(e => eventKind(e) === filter), [filter, lines])
  const row = (e: typeof events[number]) => {
    const line = describe(e, words)
    const refs = counts.get(e.id)
    return { e, line: refs ? { ...line, detail: `${line.detail} · ${countsText(refs)}` } : line }
  }
  // Only events arriving after the initial history should light up.
  const initial = useRef<Set<string> | null>(null)
  if (history && !initial.current) initial.current = new Set(events.map(e => e.id))
  const first = events[0]
  const now = (readAt ?? Date.now()) / 1000
  const filters = FILTERS.filter(f => (state && state.pockets.length > 1) || (f.id !== 'move' && f.id !== 'refusal'))
  // Testnet's servers keep events for about a week; only the live treasury has an archive.
  const cut = first && since !== undefined && since > HUB.ledger && !events.some(e => e.name === 'opened')
  return (
    <section className="panel" aria-label="Activity">
      <div className="panel-head">
        <div className="lm-filter" role="group" aria-label="Show">
          {filters.map(f => <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => { setFilter(f.id); setShown(PAGE) }}>{f.name}</button>)}
        </div>
        <div className="lm-filter">
          {visible.length > 0 && (
            <button type="button" className="csv-button" title="Download these events as CSV"
              onClick={() => download(`${id.slice(0, 8)}-${filter}-${new Date().toISOString().slice(0, 10)}.csv`, eventsCsv(visible.map(row)))}>
              <Download size={14} aria-hidden="true" />CSV
            </button>
          )}
        </div>
      </div>
      {!history && !events.length ? <Loading>{error ? 'Waiting for testnet…' : 'Reading its history from testnet…'}</Loading>
        : !visible.length ? <p className="empty">Nothing yet.</p> : (
          <>
            <ul key={filter} className="rows events">
              {visible.slice(0, shown).map(e => <EventRow key={e.id} {...row(e)} now={now} names={names} fresh={initial.current !== null && !initial.current.has(e.id)} />)}
            </ul>
            {visible.length > shown && (
              <button type="button" className="glass-button lm-rim show-more" onClick={() => setShown(shown + PAGE * 2)}>
                Show more <small className="muted">{visible.length - shown} left</small>
              </button>
            )}
            {cut && <p className="fine">Testnet’s servers keep a week of history: this list starts {when(Date.parse(first.closedAt) / 1000)}. The pot, the plan and the names never expire.</p>}
          </>
        )}
    </section>
  )
}
