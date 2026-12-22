// Everything that has happened, newest first.

import { useMemo, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { EventRow } from '../../components/EventRow.tsx'
import { HUB } from '../../data/config.ts'
import { download } from '../../data/csv.ts'
import { when } from '../../data/format.ts'
import { describe, eventsCsv, news, settledAtOnce, type Kind } from '../../data/history.ts'
import { useNames } from '../../data/names.ts'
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

/** What only the live treasury has: the payments each report counted. */
function useCounts() {
  const { id, events } = useVisit()
  const received = useReceived()
  return useMemo(() => (id === HUB.contractId ? countedRefs(received?.payments ?? [], events) : new Map<string, string[]>()), [id, received, events])
}

export function Activity() {
  const { events, history, since, readAt, error, labels, state, id } = useVisit()
  const names = useNames()
  const counts = useCounts()
  const [filter, setFilter] = useState<'all' | Kind>('all')
  const [shown, setShown] = useState(PAGE)
  const lines = useMemo(() => {
    const atOnce = settledAtOnce(events)
    return news(events).map(e => {
      const line = describe(e, atOnce, labels)
      const refs = counts.get(e.id)
      return { e, line: refs ? { ...line, detail: `${line.detail} · ${countsText(refs)}` } : line }
    }).reverse()
  }, [events, counts, labels])
  const visible = filter === 'all' ? lines : lines.filter(item => item.line.kind === filter)
  // Events that arrive while the page is open rise in, once. (Idempotent, so safe in render.)
  const known = useRef<Set<string> | null>(null)
  const arrived = useRef(new Set<string>())
  if (history) {
    if (!known.current) known.current = new Set(events.map(e => e.id))
    else for (const e of events) if (!known.current.has(e.id)) { known.current.add(e.id); arrived.current.add(e.id) }
  }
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
              onClick={() => download(`${id.slice(0, 8)}-${filter}-${new Date().toISOString().slice(0, 10)}.csv`, eventsCsv(visible))}>
              <Download size={14} aria-hidden="true" />CSV
            </button>
          )}
        </div>
      </div>
      {!history && !events.length ? <p className="empty">{error ? 'Waiting for testnet…' : 'Reading its history from testnet…'}</p>
        : !visible.length ? <p className="empty">Nothing yet.</p> : (
          <>
            <ul className="rows events">
              {visible.slice(0, shown).map(({ e, line }) => <EventRow key={e.id} e={e} line={line} now={now} names={names} fresh={arrived.current.has(e.id)} />)}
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
