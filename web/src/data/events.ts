// A contract event as RPC (and the site's archive) stores it, and as the site
// reads it: the first topic is the event's name.

import { scval, type Native } from './xdr.ts'
import type { ChainEvent } from './model.ts'

/** An event as `getEvents` returns it (also the format of the site's archive). */
export interface RawEvent {
  id: string
  ledger: number
  ledgerClosedAt: string
  txHash: string
  topic: string[]
  value: string
}

export function chainEvent(at: Pick<ChainEvent, 'id' | 'ledger' | 'closedAt' | 'txHash'>, topics: Native[], value: Native): ChainEvent {
  return {
    ...at,
    name: String(topics[0] ?? ''),
    topics: topics.slice(1),
    data: value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)
      ? value as Record<string, Native>
      : { value },
  }
}

export function event(raw: RawEvent): ChainEvent {
  return chainEvent({ id: raw.id, ledger: raw.ledger, closedAt: raw.ledgerClosedAt, txHash: raw.txHash }, raw.topic.map(scval), scval(raw.value))
}
