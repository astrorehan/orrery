// A contract event as RPC (and the site's archive) stores it, and as the site
// reads it: the first topic is the event's name.

import { scval, type Native } from './xdr.ts'
import type { ChainEvent } from './model.ts'

export type Kind = 'in' | 'move' | 'refusal' | 'payout' | 'system'

/** Filter and take a page before formatting the descriptions and amounts. */
export function eventKind(e: Pick<ChainEvent, 'name'>): Kind {
  switch (e.name) {
    case 'put_in': case 'transfer': case 'inflow': return 'in'
    case 'moved': case 'landed': case 'tip_claimed': case 'redirected': case 'forwarded': return 'move'
    case 'rejected': case 'quarantined': return 'refusal'
    case 'labelled': case 'obligation': case 'paid': case 'cancelled': case 'vetoed': return 'payout'
    default: return 'system'
  }
}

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

/** The ledger an event cursor points into: a cursor is a TOID (the ledger in its high 32 bits), a dash, an index. */
export function cursorLedger(cursor: string): number {
  return Number(BigInt(cursor.split('-')[0]) >> 32n)
}

/**
 * Whether a getEvents page is the last one up to the latest ledger. RPC
 * returns at most `limit` events a call and scans at most 10,000 ledgers (about
 * 14 hours), so a short page is not the end by itself: its cursor must also
 * have reached the latest ledger. `asked` is the cursor the page was asked
 * from: an RPC that answers with it again has nothing further.
 */
export function lastPage(page: { events: unknown[]; cursor?: string; latestLedger: number }, limit: number, asked?: string): boolean {
  return !page.cursor || page.cursor === asked || (page.events.length < limit && cursorLedger(page.cursor) >= page.latestLedger)
}
