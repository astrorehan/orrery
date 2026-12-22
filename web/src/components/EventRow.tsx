// One thing that happened, as a line: its picture, what it was, when, and the
// transaction that shows it.

import { Icon3D, type IconName } from './Icon3D.tsx'
import { Code, Tx } from './Bits.tsx'
import { ago, dateUtc, short } from '../data/format.ts'
import type { Line } from '../data/history.ts'
import type { ChainEvent } from '../data/model.ts'

function eventIcon(e: ChainEvent): IconName {
  switch (e.name) {
    case 'opened': case 'described': return 'key'
    case 'put_in': case 'inflow': case 'transfer': return 'coins'
    case 'moved': case 'forwarded': case 'redirected': case 'evacuated': return 'comet'
    case 'landed': case 'pocket': return 'orbit'
    case 'rejected': case 'frozen': case 'cancelled': case 'vetoed': return 'stop'
    case 'tip_claimed': return 'dollar'
    case 'obligation': case 'labelled': return 'calendar'
    case 'paid': return 'plane'
    case 'guardian': case 'proposed': case 'withdrawn': return 'guardian'
    case 'rearmed': return 'planet'
    case 'quarantined': case 'unquarantined': return 'bolt'
    case 'receipt': case 'report_requested': case 'provisional': return 'antenna'
    case 'mandate': return 'mandate'
    case 'owner': return 'passkey'
    case 'checkpoint': return 'chart'
    default: return 'logo'
  }
}

export function EventRow({ e, line, now, names, fresh }: { e: ChainEvent; line: Line; now: number; names: Map<string, string>; fresh?: boolean }) {
  const who = line.actor && names.get(line.actor)
  return (
    <li className="event" data-kind={line.kind} data-fresh={fresh || undefined}>
      <Icon3D name={eventIcon(e)} size={36} className="event-icon" />
      <span className="event-text">
        <span className="row-title">{line.code ? <>Refused <Code code={line.code} /></> : line.title}</span>
        <small className="row-detail">{line.detail}{line.actor && <> · <span className="nowrap">{who && !line.title.startsWith(who) ? who : short(line.actor, 4, 4)}</span></>}</small>
      </span>
      <span className="event-meta">
        <time dateTime={e.closedAt} title={dateUtc(Date.parse(e.closedAt) / 1000)}>{ago(now - Date.parse(e.closedAt) / 1000)}</time>
        <Tx hash={e.txHash} />
      </span>
    </li>
  )
}
