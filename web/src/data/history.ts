// What a treasury's events say, in the words the site uses: one line per event,
// refusals per law, and who moved the treasury.

import { HISTORY, MOCK_VENUES, chainLabel, lawCode, pocketInfo } from './config.ts'
import { dateUtc, duration, short, usdc, usdcPlain, weighted, when } from './format.ts'
import { big, partyKey, payeeFrom, type Payee } from './model.ts'
import { transferAmount } from './flows.ts'
import { csv } from './csv.ts'
import { toHex, type Native } from './xdr.ts'
import type { ChainEvent } from './rpc.ts'

export type Kind = 'in' | 'move' | 'refusal' | 'payout' | 'system'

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
  if (tag === 'Cctp') return `an address on ${chainLabel(Number(body?.domain))}`
  return 'payee'
}

/** What one event does not say by itself. */
export interface Words {
  /** Moves that landed in the transaction that made them (settledAtOnce). */
  atOnce?: Set<string>
  /** The events in which a guardian was let go (guardiansOff). */
  off?: Set<string>
  /** The payouts' names, by id. */
  labels?: Record<string, string>
  /** What the givers are called now (calledNow). */
  called?: Map<string, string>
}

/**
 * An account goes by one name everywhere: the last it gave, and none once the
 * owner has taken it off, whatever its earlier events say.
 */
export const calledNow = (givers: { who: Payee; name: string }[]) => new Map(givers.map(g => [partyKey(g.who), g.name]))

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

/**
 * Letting the guardian go and setting a wait without one are the same event,
 * with no guardian in it. Only what came before tells them apart: the one who
 * was named or, when that is too long ago to read, the owner's proposal.
 */
export function guardiansOff(events: ChainEvent[]): Set<string> {
  const ids = new Set<string>()
  let had = false
  for (const e of events) {
    if (e.name === 'proposed' && id(e) === 'guardian') had = true
    if (e.name !== 'guardian') continue
    if (had && !e.data.guardian) ids.add(e.id)
    had = !!e.data.guardian
  }
  return ids
}

function registered(kind: unknown): string {
  const [tag, body] = (kind as [string, unknown]) ?? []
  if (tag === 'Vault') return 'Where payouts leave from'
  if (tag === 'Spoke') return `Its own vault on ${chainLabel(Number((body as Record<string, unknown>)?.domain))}`
  if (tag === 'Venue') return `A yield account on Stellar${MOCK_VENUES ? ' (mock)' : ''}`
  return String(tag ?? '')
}

/**
 * The events worth a line. One transaction can say a thing twice: a
 * contribution is also a USDC transfer, a payout's label also has its own
 * event, and a payout for now is approved and paid at once.
 */
export function news(events: ChainEvent[]): ChainEvent[] {
  const inTx = new Map<string, Set<string>>()
  for (const e of events) {
    const names = inTx.get(e.txHash) ?? new Set()
    inTx.set(e.txHash, names.add(e.name === 'obligation' || e.name === 'paid' ? `${e.name}:${id(e)}` : e.name))
  }
  return events.filter(e => {
    const names = inTx.get(e.txHash)!
    switch (e.name) {
      // The snapshots are the graph's data points.
      case 'checkpoint': return false
      case 'transfer': case 'inflow': return !names.has('put_in')
      case 'labelled': return !names.has(`obligation:${String(e.topics[1])}`)
      case 'obligation': return !names.has(`paid:${id(e)}`)
      case 'pocket': return !names.has('opened') || String(e.topics[0]) !== 'vault'
      default: return true
    }
  })
}

/** Why the contract paused transfers with a network, by the reason in its event. */
const PAUSED: Record<string, string> = {
  late: 'A transfer missed its deadline',
  amount: 'A transfer arrived with another amount',
  no_cmd: 'Money came back that nobody had called for',
  overclaim: 'Its report claims more than was sent there or called home',
}

export function describe(e: ChainEvent, { atOnce, off, labels = {}, called }: Words = {}): Line {
  const d = e.data
  const payout = labels[id(e)] ? `“${labels[id(e)]}”` : `Payout ${id(e)}`
  switch (e.name) {
    case 'opened':
      return { kind: 'system', title: 'Treasury opened', detail: 'By its owner' }
    case 'described':
      return { kind: 'system', title: 'Name, purpose or goal changed', detail: 'By the owner' }
    case 'put_in': {
      const who = payeeFrom(d.who as unknown as Native[])
      const name = called?.get(partyKey(who)) ?? String(d.name ?? '')
      const [someone, from, actor] = who.tag === 'Stellar'
        ? [short(who.address, 4, 4), 'On Stellar', name ? who.address : undefined]
        : [`Someone on ${chainLabel(who.domain)}`, `From ${chainLabel(who.domain)}`]
      return { kind: 'in', title: `${name || someone} put in ${usdc(big(d.amount))} USDC`, detail: from, actor, amount: big(d.amount) }
    }
    case 'labelled':
      return { kind: 'payout', title: `Payout ${String(e.topics[1])} named “${String(d.label)}”`, detail: 'By the owner' }
    case 'moved':
      return {
        kind: 'move',
        title: `Moved ${usdc(big(d.amount))} USDC, ${name(d.from)} → ${name(d.to)}`,
        detail: `${atOnce?.has(String(d.id)) ? 'Arrived at once' : `Transfer ${d.id}`} · ${weighted(big(d.gain))} closer to target · reward ${usdc(big(d.tip))}`,
        actor: String(e.topics[0]),
        amount: big(d.amount),
      }
    case 'rejected': {
      const code = Number(e.topics[1])
      return {
        kind: 'refusal',
        title: `Refused, ${code}: ${lawCode(code).say.toLowerCase()}`,
        detail: `${usdc(big(d.amount))} USDC, ${name(d.from)} → ${name(d.to)}`,
        actor: String(e.topics[0]),
        code,
        amount: big(d.amount),
      }
    }
    case 'landed':
      return {
        kind: 'move',
        title: `Transfer ${id(e)} arrived on ${name(d.pocket)}`,
        detail: d.on_time ? `On time · reward ${usdc(big(d.tip))}` : 'Late · no reward',
        pocket: String(d.pocket),
      }
    case 'tip_claimed':
      return { kind: 'move', title: `Reward of ${usdc(big(d.amount))} USDC paid`, detail: 'To a helper, for transfers that arrived on time', actor: String(e.topics[0]), amount: big(d.amount) }
    case 'redirected':
      return { kind: 'move', title: `Transfer ${d.id} stopped on Stellar`, detail: `Meant for ${name(d.intended)} · ${usdc(big(d.received))} USDC`, amount: big(d.received) }
    case 'transfer': {
      const from = String(e.topics[0] ?? '')
      const retired = HISTORY.findIndex(h => h.hub.contractId === from)
      return {
        kind: 'in',
        title: `${usdc(transferAmount(e))} USDC arrived`,
        detail: retired >= 0 ? `The last payout of hub v${retired + 1}` : 'Sent straight to the address',
        actor: retired >= 0 ? undefined : from,
        amount: transferAmount(e),
      }
    }
    case 'inflow':
      return { kind: 'in', title: `${usdc(big(d.amount))} USDC arrived`, detail: `From ${chainLabel(Number(d.source_domain))}`, amount: big(d.amount) }
    case 'forwarded':
      return { kind: 'move', title: `Transfer ${id(e)} sent on to ${name(d.to)}`, detail: `Through Stellar · ${usdc(big(d.amount))} USDC`, pocket: String(d.to), amount: big(d.amount) }
    case 'obligation': {
      const left = Number(d.left ?? 1)
      const every = Number(d.every ?? 0)
      if (left > 1 && every > 0)
        return { kind: 'payout', title: `${payout} planned: ${left} × ${usdc(big(d.amount))} USDC`, detail: `Every ${duration(every)} from ${when(Number(d.due))}, to ${payee(d.payee)} · by the owner`, amount: big(d.amount), payee: payeeFull(d.payee) }
      return { kind: 'payout', title: `${payout} planned: ${usdc(big(d.amount))} USDC`, detail: `For ${when(Number(d.due))}, to ${payee(d.payee)} · by the owner`, amount: big(d.amount), payee: payeeFull(d.payee) }
    }
    case 'paid': {
      const left = d.left === undefined ? 0 : Number(d.left)
      return { kind: 'payout', title: `${payout} paid: ${usdc(big(d.amount))} USDC`, detail: `To ${payee(d.payee)}${left > 0 ? ` · ${left} more to come` : ''}`, amount: big(d.amount), payee: payeeFull(d.payee) }
    }
    case 'cancelled':
      return { kind: 'payout', title: `${payout} cancelled`, detail: 'By the owner' }
    case 'vetoed':
      return { kind: 'payout', title: `${payout} stopped`, detail: 'By the guardian, before it was paid' }
    case 'guardian': {
      const shown = Number(d.notice) > 0 && `shown ${duration(Number(d.notice))} ahead`
      if (d.guardian) return { kind: 'system', title: 'Guardian named', detail: `Can stop a payout · payouts are ${shown}` }
      if (off?.has(e.id)) return { kind: 'system', title: 'Guardian removed', detail: shown ? `Payouts are still ${shown}` : 'Payouts can go at once' }
      return { kind: 'system', title: shown ? `Payouts now ${shown}` : 'Payouts can go at once', detail: 'By the owner' }
    }
    case 'proposed': {
      const at = dateUtc(Number(d.at))
      if (id(e) === 'owner') return { kind: 'system', title: 'New owner proposed', detail: `By the guardian alone · applies ${at} unless the owner withdraws it` }
      return { kind: 'system', title: d.key ? 'New guardian proposed' : 'Guardian removal proposed', detail: `By the owner alone · applies ${at}` }
    }
    case 'withdrawn':
      return { kind: 'system', title: `${id(e) === 'owner' ? 'Owner' : 'Guardian'} change withdrawn`, detail: 'By the owner, or overtaken by a newer key change' }
    case 'rearmed':
      return { kind: 'system', title: `${name(e.topics[0])} back in use`, detail: 'Owner and guardian accepted the yield account’s loss' }
    case 'checkpoint':
      return { kind: 'system', title: 'Balance snapshot', detail: `${weighted(big(d.d))} from target · ${usdc(big(d.vault_balance))} USDC on Stellar` }
    case 'quarantined':
      return { kind: 'refusal', title: `Transfers with ${name(e.topics[0])} paused`, detail: `${PAUSED[String(d.reason)] ?? String(d.reason)}${big(d.flight) ? ` · transfer ${d.flight}` : ''}`, pocket: String(e.topics[0]) }
    case 'unquarantined':
      return { kind: 'system', title: `Transfers with ${name(e.topics[0])} resumed`, detail: 'By the owner' }
    case 'receipt':
      return {
        kind: 'system',
        title: `${name(e.topics[0])} reported its balance`,
        detail: `${usdc(big(d.bal))} USDC · report ${d.seq}${d.fresh ? '' : ' · already known'}`,
        pocket: String(e.topics[0]),
      }
    case 'report_requested':
      return { kind: 'system', title: `${name(e.topics[0])} asked for its balance`, detail: 'The report is on its way' }
    case 'mandate':
      return { kind: 'system', title: 'Rules changed', detail: 'Targets, routes and daily budgets, by the owner' }
    case 'pocket':
      return { kind: 'system', title: `${name(e.topics[0])} added`, detail: registered(d.kind) }
    case 'owner':
      return { kind: 'system', title: 'Owner changed', detail: `Now ${short(String(d.owner), 4, 4)}` }
    case 'frozen':
      return { kind: 'system', title: d.frozen ? 'Transfers stopped' : 'Transfers allowed again', detail: 'By the owner' }
    case 'evacuated':
      return { kind: 'system', title: `Everything called home from ${name(e.topics[0])}`, detail: `${usdc(big(d.amount))} USDC`, amount: big(d.amount) }
    case 'provisional':
      return { kind: 'system', title: `${name(e.topics[0])} reports sooner than final`, detail: `Finality ${d.finality}` }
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
