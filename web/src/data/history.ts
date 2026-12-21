// What the hub's events say, in the words the site uses: one line per event,
// refusals per law, and who moved the treasury.

import { HISTORY, MOCK_VENUES, chainLabel, lawCode, pocketInfo } from './config.ts'
import { dateUtc, duration, short, usdc, usdcPlain, weighted } from './format.ts'
import { big } from './model.ts'
import { transferAmount } from './flows.ts'
import { csv } from './csv.ts'
import { toHex } from './xdr.ts'
import type { ChainEvent } from './rpc.ts'

export type Kind = 'move' | 'refusal' | 'payout' | 'system'

export interface Line {
  kind: Kind
  title: string
  detail: string
  /** The account that acted, when the event names one. */
  actor?: string
  /** The pocket the event is about, for explorer links on its chain. */
  pocket?: string
  code?: number
  /** The USDC the event names, for the CSV export. */
  amount?: bigint
  /** A payout's payee in full, for the CSV export. */
  payee?: string
}

const name = (value: unknown) => pocketInfo(String(value)).short
const id = (e: ChainEvent) => String(e.topics[0] ?? '')

function payee(value: unknown): string {
  const [tag, body] = (value as [string, Record<string, unknown>]) ?? []
  if (tag === 'Stellar') return short(String(body), 4, 4)
  if (tag === 'Cctp') return chainLabel(Number(body?.domain))
  return 'payee'
}

/** The payee in full: a Stellar address, or the chain and 0x address of one on a CCTP chain. */
function payeeFull(value: unknown): string | undefined {
  const [tag, body] = (value as [string, Record<string, unknown>]) ?? []
  if (tag === 'Stellar') return String(body)
  if (tag !== 'Cctp') return undefined
  const raw = body?.address
  const hex = raw instanceof Uint8Array ? toHex(raw) : String(raw ?? '').replace(/^0x/, '')
  return `${chainLabel(Number(body?.domain))} 0x${hex.slice(-40)}`
}

/**
 * Moves that landed in the transaction that made them: moves into and out of
 * a venue settle at once, with no flight.
 */
export function settledAtOnce(events: ChainEvent[]): Set<string> {
  const sent = new Map<string, string>()
  const ids = new Set<string>()
  for (const e of events) {
    if (e.name === 'moved') sent.set(String(e.data.id), e.txHash)
    else if (e.name === 'landed' && sent.get(id(e)) === e.txHash) ids.add(id(e))
  }
  return ids
}

function registered(kind: unknown): string {
  const [tag, body] = (kind as [string, unknown]) ?? []
  if (tag === 'Vault') return 'The vault'
  if (tag === 'Spoke') return `Spoke on ${chainLabel(Number((body as Record<string, unknown>)?.domain))}`
  if (tag === 'Venue') return `Yield venue on Stellar${MOCK_VENUES ? ' (mock)' : ''}`
  return String(tag ?? 'Pocket')
}

export function describe(e: ChainEvent, atOnce?: Set<string>): Line {
  const d = e.data
  switch (e.name) {
    case 'moved':
      return {
        kind: 'move',
        title: `Moved ${usdc(big(d.amount))} USDC, ${name(d.from)} → ${name(d.to)}`,
        detail: `${atOnce?.has(String(d.id)) ? `Move ${d.id}, settled at once` : `Flight ${d.id}`} · D down ${weighted(big(d.gain))} · tip ${usdc(big(d.tip))}`,
        actor: String(e.topics[0]),
        amount: big(d.amount),
      }
    case 'rejected': {
      const code = Number(e.topics[1])
      return {
        kind: 'refusal',
        title: `Refused ${code} ${lawCode(code).name}`,
        detail: `${usdc(big(d.amount))} USDC, ${name(d.from)} → ${name(d.to)}`,
        actor: String(e.topics[0]),
        code,
        amount: big(d.amount),
      }
    }
    case 'landed':
      return {
        kind: 'move',
        title: `${atOnce?.has(id(e)) ? 'Move' : 'Flight'} ${id(e)} landed in ${name(d.pocket)}`,
        detail: d.on_time ? `On time · tip ${usdc(big(d.tip))}` : 'Late · no tip',
        pocket: String(d.pocket),
      }
    case 'tip_claimed':
      return { kind: 'move', title: `Tips paid: ${usdc(big(d.amount))} USDC`, detail: 'Claimed by the mover', actor: String(e.topics[0]), amount: big(d.amount) }
    case 'redirected':
      return { kind: 'move', title: `Flight ${d.id} arrived in the vault`, detail: `Meant for ${name(d.intended)} · ${usdc(big(d.received))} USDC`, amount: big(d.received) }
    case 'transfer': {
      const from = String(e.topics[0] ?? '')
      const retired = HISTORY.findIndex(h => h.hub.contractId === from)
      return {
        kind: 'move',
        title: `${usdc(transferAmount(e))} USDC paid into the vault`,
        detail: retired >= 0 ? `The last payout of hub v${retired + 1}` : 'Direct transfer',
        actor: retired >= 0 ? undefined : from,
        amount: transferAmount(e),
      }
    }
    case 'inflow':
      return { kind: 'move', title: `Inflow of ${usdc(big(d.amount))} USDC`, detail: `From ${chainLabel(Number(d.source_domain))}`, amount: big(d.amount) }
    case 'forwarded':
      return { kind: 'move', title: `Flight ${id(e)} sent on to ${name(d.to)}`, detail: `Second hop · ${usdc(big(d.amount))} USDC`, pocket: String(d.to), amount: big(d.amount) }
    case 'obligation': {
      const left = Number(d.left ?? 1)
      const every = Number(d.every ?? 0)
      if (left > 1 && every > 0)
        return { kind: 'payout', title: `Standing order ${id(e)}: ${left} × ${usdc(big(d.amount))} USDC`, detail: `Every ${duration(every)} to ${payee(d.payee)} · signed by the owner`, amount: big(d.amount), payee: payeeFull(d.payee) }
      return { kind: 'payout', title: `Payout ${id(e)} approved: ${usdc(big(d.amount))} USDC`, detail: `To ${payee(d.payee)} · signed by the owner`, amount: big(d.amount), payee: payeeFull(d.payee) }
    }
    case 'paid': {
      const left = d.left === undefined ? 0 : Number(d.left)
      return { kind: 'payout', title: `Payout ${id(e)} paid: ${usdc(big(d.amount))} USDC`, detail: `To ${payee(d.payee)}${left > 0 ? ` · ${left} more to come` : ''}`, amount: big(d.amount), payee: payeeFull(d.payee) }
    }
    case 'cancelled':
      return { kind: 'payout', title: `Payout ${id(e)} cancelled`, detail: 'By the owner' }
    case 'vetoed':
      return { kind: 'refusal', title: `Payout ${id(e)} vetoed`, detail: 'Stopped by the guardian before it was paid' }
    case 'guardian':
      return d.guardian
        ? { kind: 'system', title: 'Guardian set', detail: `Rule changes need two keys · payouts need ${duration(Number(d.notice))} notice` }
        : { kind: 'system', title: 'Guardian removed', detail: 'Rule changes need only the owner' }
    case 'proposed': {
      const at = dateUtc(Number(d.at))
      if (id(e) === 'owner') return { kind: 'system', title: 'New owner proposed', detail: `By the guardian alone · applies ${at} unless the owner withdraws it` }
      return { kind: 'system', title: d.key ? 'New guardian proposed' : 'Guardian removal proposed', detail: `By the owner alone · applies ${at}` }
    }
    case 'withdrawn':
      return { kind: 'system', title: `${id(e) === 'owner' ? 'Owner' : 'Guardian'} change withdrawn`, detail: 'By the owner, or overtaken by a newer key change' }
    case 'rearmed':
      return { kind: 'system', title: `${name(e.topics[0])} re-armed`, detail: 'Both keys accepted the venue’s loss' }
    case 'checkpoint':
      return { kind: 'system', title: 'Checkpoint', detail: `D ${weighted(big(d.d))} · vault ${usdc(big(d.vault_balance))} USDC` }
    case 'quarantined':
      return { kind: 'refusal', title: `Breaker: ${name(e.topics[0])} quarantined`, detail: `Reason: ${String(d.reason).replace('_', ' ')}${big(d.flight) ? ` · flight ${d.flight}` : ''}`, pocket: String(e.topics[0]) }
    case 'unquarantined':
      return { kind: 'system', title: `${name(e.topics[0])} back in service`, detail: 'Quarantine lifted' }
    case 'receipt':
      return {
        kind: 'system',
        title: `Receipt from ${name(e.topics[0])}`,
        detail: `Balance ${usdc(big(d.bal))} USDC · seq ${d.seq}${d.fresh ? '' : ' · already known'}`,
        pocket: String(e.topics[0]),
      }
    case 'report_requested':
      return { kind: 'system', title: `Report requested from ${name(e.topics[0])}`, detail: 'A fresh receipt is on its way' }
    case 'mandate':
      return { kind: 'system', title: 'Mandate set', detail: 'Bands, routes and budgets, signed by the owner' }
    case 'pocket':
      return { kind: 'system', title: `${name(e.topics[0])} registered`, detail: registered(d.kind) }
    case 'owner':
      return { kind: 'system', title: 'Owner changed', detail: `Now ${short(String(d.owner), 4, 4)}` }
    case 'frozen':
      return { kind: 'system', title: d.frozen ? 'Hub frozen' : 'Hub unfrozen', detail: 'By the owner' }
    case 'evacuated':
      return { kind: 'system', title: `${name(e.topics[0])} evacuated`, detail: `${usdc(big(d.amount))} USDC sent home`, amount: big(d.amount) }
    case 'provisional':
      return { kind: 'system', title: `${name(e.topics[0])} on provisional finality`, detail: `Finality ${d.finality}` }
    default:
      return { kind: 'system', title: e.name, detail: '' }
  }
}

/** Refusals per law (1–5) and per code. */
export function refusals(events: ChainEvent[]) {
  const byLaw = new Map<number, number>()
  for (const e of events) {
    if (e.name !== 'rejected') continue
    const law = Math.floor(Number(e.topics[1]) / 100)
    byLaw.set(law, (byLaw.get(law) ?? 0) + 1)
  }
  return byLaw
}

export function landings(events: ChainEvent[]) {
  let landed = 0
  let onTime = 0
  for (const e of events) {
    if (e.name !== 'landed') continue
    landed++
    if (e.data.on_time) onTime++
  }
  return { landed, onTime }
}

export interface Mover {
  address: string
  moves: number
  refused: number
  landed: number
  tips: bigint
  gain: bigint
}

/** Everyone who moved (or tried to move) the treasury, most useful first. */
export function movers(events: ChainEvent[]): Mover[] {
  const rows = new Map<string, Mover>()
  const flights = new Map<string, string>()
  const row = (address: string) => {
    let r = rows.get(address)
    if (!r) rows.set(address, (r = { address, moves: 0, refused: 0, landed: 0, tips: 0n, gain: 0n }))
    return r
  }
  for (const e of events) {
    if (e.name === 'moved') {
      const r = row(String(e.topics[0]))
      r.moves++
      r.gain += big(e.data.gain)
      flights.set(String(e.data.id), r.address)
    } else if (e.name === 'rejected') {
      row(String(e.topics[0])).refused++
    } else if (e.name === 'landed') {
      const mover = flights.get(String(e.topics[0]))
      if (mover && e.data.on_time) {
        const r = row(mover)
        r.landed++
        r.tips += big(e.data.tip)
      }
    }
  }
  return [...rows.values()].sort((a, b) => (b.gain > a.gain ? 1 : b.gain < a.gain ? -1 : b.moves - a.moves || b.refused - a.refused))
}

export interface LastMove {
  id: string
  amount: bigint
  from: string
  to: string
  tip: bigint
  movedAt: number
  moveTx: string
  landedAt?: number
  landTx?: string
  onTime?: boolean
  /** Landed in the transaction that sent it (a venue move). */
  atOnce: boolean
}

/** The latest accepted move, and when (and whether on time) it landed. */
export function lastMove(events: ChainEvent[]): LastMove | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e.name !== 'moved') continue
    const id = String(e.data.id)
    const landed = events.find(l => l.name === 'landed' && String(l.topics[0]) === id)
    return {
      id,
      amount: big(e.data.amount),
      from: String(e.data.from),
      to: String(e.data.to),
      tip: big(landed?.data.tip ?? e.data.tip),
      movedAt: Date.parse(e.closedAt) / 1000,
      moveTx: e.txHash,
      landedAt: landed ? Date.parse(landed.closedAt) / 1000 : undefined,
      landTx: landed?.txHash,
      onTime: landed ? Boolean(landed.data.on_time) : undefined,
      atOnce: landed?.txHash === e.txHash,
    }
  }
  return undefined
}

const CSV_HEAD = ['Time (UTC)', 'Kind', 'Event', 'Detail', 'Amount (USDC)', 'Account or payee', 'Transaction']

/** Event lines as CSV, for a spreadsheet or an accountant. */
export const eventsCsv = (rows: { e: ChainEvent; line: Line }[]): string =>
  csv([
    CSV_HEAD,
    ...rows.map(({ e, line }) => [e.closedAt, line.kind, line.title, line.detail, line.amount === undefined ? '' : usdcPlain(line.amount), line.actor ?? line.payee ?? '', e.txHash]),
  ])
