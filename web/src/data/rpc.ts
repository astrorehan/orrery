// JSON-RPC calls from the browser: Soroban RPC for the hub and its events,
// and eth_call and eth_getLogs for the spokes' balances and payments. Every
// endpoint here is public and allows cross-origin requests. Only signer.ts
// submits anything, through sendTransaction below.

import { contractEvent, invocation, scval, type Arg, type Native } from './xdr.ts'
import { chainEvent, event, lastPage, type RawEvent } from './events.ts'
import type { ChainEvent } from './model.ts'
import { PAYMENT_TOPIC, type EvmLog, type PaymentArchive } from './payments.ts'
import { RECEIPT_TOPIC } from './wallet.ts'

let id = 0

/** How an endpoint says it is too busy to answer: by HTTP status, or as Stellar's RPC does when too many calls are simulated at once. */
const BUSY_HTTP = [429, 502, 503, 504]
const BUSY_RPC = -32004
/** Milliseconds before a busy endpoint is asked again. */
const WAITS = [700, 2000]

export async function jsonRpc<T>(url: string, method: string, params: unknown, signal?: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      signal,
    })
    const body = response.ok ? await response.json() as { result?: T; error?: { code?: number; message?: string } } : undefined
    if (body && !body.error) return body.result as T
    const busy = BUSY_HTTP.includes(response.status) || body?.error?.code === BUSY_RPC
    if (!busy || attempt >= WAITS.length) throw new Error(`${method}: ${body ? body.error?.message ?? 'error' : `HTTP ${response.status}`}`)
    await new Promise(resolve => setTimeout(resolve, WAITS[attempt]))
    signal?.throwIfAborted()
  }
}

/** The hub refused with one of its law codes (or another contract's code). */
export class ContractError extends Error {
  readonly code: number
  constructor(code: number, detail: string) {
    super(detail)
    this.code = code
  }
}

/** The host refused a call that needs a signature nobody gave (Error(Auth, …)). */
export class AuthError extends Error {}

/** Simulations need a source account, not a funded one: the all-zero account belongs to no one. */
export const READER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'

interface Simulation {
  results?: { xdr: string; auth?: string[] }[]
  error?: string
  latestLedger: number
  transactionData?: string
  minResourceFee?: string
  restorePreamble?: unknown
}

function simulationError(text: string): Error {
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1]
  if (code) return new ContractError(Number(code), text)
  if (/Error\(Auth,/.test(text)) return new AuthError(text.split('\n')[0])
  return new Error(text.split('\n')[0])
}

/** Calls a contract function in simulation: free, unsigned, never submitted. */
export async function simulate(rpc: string, source: string, contract: string, fn: string, args: Arg[] = [], signal?: AbortSignal, enforceAuth = false): Promise<Native> {
  // `enforce` checks signatures as the ledger would, instead of recording the
  // ones a real transaction would need: a call that needs the owner fails.
  const params = { transaction: invocation(source, contract, fn, args), ...(enforceAuth ? { authMode: 'enforce' } : {}) }
  const result = await jsonRpc<Simulation>(rpc, 'simulateTransaction', params, signal)
  if (result.error) throw simulationError(result.error)
  const value = result.results?.[0]?.xdr
  return value ? scval(value) : null
}

/** A simulation as `source` will send the call: its result, the authorizations it records (or `auth`, checked) and the resources it needs. */
export interface Prepared { result: Native; auth: string[]; resources: string; resourceFee: number }

export async function prepare(rpc: string, source: string, contract: string, fn: string, args: Arg[], auth?: Uint8Array[]): Promise<Prepared> {
  const result = await jsonRpc<Simulation>(rpc, 'simulateTransaction', { transaction: invocation(source, contract, fn, args, auth) })
  if (result.error) throw simulationError(result.error)
  if (result.restorePreamble) throw new Error('Some of the treasury’s data is archived and needs a restore first.')
  if (!result.transactionData) throw new Error('The simulation returned no resources.')
  const first = result.results?.[0]
  return { result: first?.xdr ? scval(first.xdr) : null, auth: first?.auth ?? [], resources: result.transactionData, resourceFee: Number(result.minResourceFee ?? 0) }
}

/** One ledger entry, as base64 LedgerEntryData, or undefined when it does not exist. */
export async function ledgerEntry(rpc: string, key: string, signal?: AbortSignal): Promise<string | undefined> {
  const result = await jsonRpc<{ entries?: { xdr: string }[] | null }>(rpc, 'getLedgerEntries', { keys: [key] }, signal)
  return result.entries?.[0]?.xdr
}

export interface Submission { status: 'PENDING' | 'DUPLICATE' | 'TRY_AGAIN_LATER' | 'ERROR'; hash: string; errorResultXdr?: string }

export function sendTransaction(rpc: string, envelope: string): Promise<Submission> {
  return jsonRpc<Submission>(rpc, 'sendTransaction', { transaction: envelope })
}

export interface Landed { status: 'SUCCESS' | 'FAILED' | 'NOT_FOUND'; ledger?: number; createdAt?: string; events?: { contractEventsXdr?: string[][] } }

export function getTransaction(rpc: string, hash: string): Promise<Landed> {
  return jsonRpc<Landed>(rpc, 'getTransaction', { hash })
}

export type { ChainEvent } from './model.ts'
export { event, type RawEvent }

interface EventPage {
  events: RawEvent[]
  cursor?: string
  latestLedger: number
  oldestLedger?: number
}

/** The events a contract emitted in one landed transaction. */
export function transactionEvents(landed: Landed, hash: string, contract: string): ChainEvent[] {
  const closedAt = new Date(Number(landed.createdAt ?? 0) * 1000).toISOString()
  return (landed.events?.contractEventsXdr ?? []).flat().map(contractEvent)
    .filter(e => e.contract === contract)
    .map((e, i) => chainEvent({ id: `${hash}-${i}`, ledger: landed.ledger ?? 0, closedAt, txHash: hash }, e.topics, e.data))
}

/** The ledgers RPC still has events for. */
export function health(rpc: string, signal?: AbortSignal): Promise<{ oldestLedger: number; latestLedger: number }> {
  return jsonRpc<{ oldestLedger: number; latestLedger: number }>(rpc, 'getHealth', undefined, signal)
}

/** web/public/archive/<hub>.json, written by `npm run archive` (ts/archive.ts). */
export interface Archive { hub: string; from: number; to: number; gaps: [number, number][]; events: RawEvent[] }

/** The hub's archived events, if the site was built with an archive. */
export async function archive(hub: string, signal?: AbortSignal): Promise<Archive | undefined> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}archive/${hub}.json`, { signal })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return undefined
    return await res.json() as Archive
  } catch {
    return undefined
  }
}

export interface EventFilter { type: string; contractIds: string[]; topics?: string[][] }

/** One page of the events that match any of the filters: from a ledger (up to `endLedger`, not included) or a cursor. */
export async function events(rpc: string, filters: EventFilter[], from: { startLedger: number; endLedger?: number } | { cursor: string }, signal?: AbortSignal) {
  const limit = 200
  const cursor = 'cursor' in from ? from.cursor : undefined
  const params = { ...('cursor' in from ? {} : from), filters, pagination: { limit, cursor } }
  const page = await jsonRpc<EventPage>(rpc, 'getEvents', params, signal)
  return { events: page.events.map(event), cursor: page.cursor, full: page.events.length === limit, last: lastPage(page, limit, cursor) }
}

/** web/public/archive/payments.json: every payment into the spokes, written by `npm run archive`. */
export async function paymentArchive(signal?: AbortSignal): Promise<PaymentArchive | undefined> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}archive/payments.json`, { signal })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return undefined
    return await res.json() as PaymentArchive
  } catch {
    return undefined
  }
}

export async function blockNumber(rpc: string, signal?: AbortSignal): Promise<number> {
  return Number(BigInt(await jsonRpc<string>(rpc, 'eth_blockNumber', [], signal)))
}

/** A block's time (unix seconds). */
export async function blockTime(rpc: string, block: number, signal?: AbortSignal): Promise<number> {
  const b = await jsonRpc<{ timestamp: string } | null>(rpc, 'eth_getBlockByNumber', [`0x${block.toString(16)}`, false], signal)
  if (!b) throw new Error(`block ${block} not found`)
  return Number(BigInt(b.timestamp))
}

/** The spoke's Payment and Receipt logs in a block range (both ends included), minus any a reorg removed. */
export async function spokeLogs(rpc: string, spoke: string, from: number, to: number, signal?: AbortSignal): Promise<EvmLog[]> {
  const logs = await jsonRpc<(EvmLog & { removed?: boolean })[]>(rpc, 'eth_getLogs', [{ address: spoke, topics: [[PAYMENT_TOPIC, RECEIPT_TOPIC]], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }], signal)
  return logs.filter(l => !l.removed && l.blockNumber && l.transactionHash)
}

/** Whether a contract is up at an address on an EVM chain. */
export const isUp = async (rpc: string, address: string, signal?: AbortSignal): Promise<boolean> =>
  await jsonRpc<string>(rpc, 'eth_getCode', [address, 'latest'], signal) !== '0x'

/** A USDC balance on an EVM chain, in 6-decimal units. */
export async function erc20Balance(rpc: string, token: string, holder: string, signal?: AbortSignal): Promise<bigint> {
  const data = '0x70a08231' + holder.replace(/^0x/, '').toLowerCase().padStart(64, '0')
  const result = await jsonRpc<string>(rpc, 'eth_call', [{ to: token, data }, 'latest'], signal)
  return BigInt(result === '0x' ? 0 : result)
}

