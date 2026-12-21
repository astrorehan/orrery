// JSON-RPC calls from the browser: Soroban RPC for the hub and its events,
// and eth_call and eth_getLogs for the spokes' balances and payments. Every
// endpoint here is public and allows cross-origin requests. Only signer.ts
// submits anything, through sendTransaction below.

import { contractEvent, invocation, scval, transfersInto, type Arg, type Native } from './xdr.ts'
import { chainEvent, event, type RawEvent } from './events.ts'
import type { ChainEvent } from './model.ts'
import { PAYMENT_TOPIC, type EvmLog, type PaymentArchive } from './payments.ts'

let id = 0

async function jsonRpc<T>(url: string, method: string, params: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    signal,
  })
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`)
  const body = await response.json() as { result?: T; error?: { message?: string } }
  if (body.error) throw new Error(`${method}: ${body.error.message ?? 'error'}`)
  return body.result as T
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

/** A simulation as `source` will send the call: its result, the authorizations it records and the resources it needs. */
export interface Prepared { result: Native; auth: string[]; resources: string; resourceFee: number }

export async function prepare(rpc: string, source: string, contract: string, fn: string, args: Arg[], signal?: AbortSignal): Promise<Prepared> {
  const result = await jsonRpc<Simulation>(rpc, 'simulateTransaction', { transaction: invocation(source, contract, fn, args) }, signal)
  if (result.error) throw simulationError(result.error)
  if (result.restorePreamble) throw new Error('Some of the hub’s data is archived and needs a restore first.')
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

/** One page of the contract's events, from a ledger or a cursor; with `usdc`, USDC transfers into it too. */
export async function events(rpc: string, contract: string, from: { startLedger: number } | { cursor: string }, signal?: AbortSignal, usdc?: string) {
  const limit = 200
  const params = {
    ...('startLedger' in from ? { startLedger: from.startLedger } : {}),
    filters: [{ type: 'contract', contractIds: [contract] }, ...(usdc ? [transfersInto(usdc, contract)] : [])],
    pagination: { limit, ...('cursor' in from ? { cursor: from.cursor } : {}) },
  }
  const page = await jsonRpc<EventPage>(rpc, 'getEvents', params, signal)
  return { events: page.events.map(event), cursor: page.cursor, latestLedger: page.latestLedger, full: page.events.length === limit }
}

/** A USDC balance on an EVM chain, in 6-decimal units. */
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

/** The logs of a mined transaction. A node that has no receipt for it lags behind, so that is an error, not "no logs". */
export async function transactionLogs(rpc: string, hash: string, signal?: AbortSignal): Promise<{ address: string; topics: string[] }[]> {
  const receipt = await jsonRpc<{ logs: { address: string; topics: string[] }[] } | null>(rpc, 'eth_getTransactionReceipt', [hash], signal)
  if (!receipt) throw new Error(`no receipt yet for ${hash.slice(0, 10)}`)
  return receipt.logs
}

/** The spoke's Payment logs in a block range (both ends included), minus any a reorg removed. */
export async function paymentLogs(rpc: string, spoke: string, from: number, to: number, signal?: AbortSignal): Promise<EvmLog[]> {
  const logs = await jsonRpc<(EvmLog & { removed?: boolean })[]>(rpc, 'eth_getLogs', [{ address: spoke, topics: [PAYMENT_TOPIC], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }], signal)
  return logs.filter(l => !l.removed && l.blockNumber && l.transactionHash)
}

export async function erc20Balance(rpc: string, token: string, holder: string, signal?: AbortSignal): Promise<bigint> {
  const data = '0x70a08231' + holder.replace(/^0x/, '').toLowerCase().padStart(64, '0')
  const result = await jsonRpc<string>(rpc, 'eth_call', [{ to: token, data }, 'latest'], signal)
  return BigInt(result === '0x' ? 0 : result)
}

/** Ledger close time of a transaction, from Horizon (unix seconds). */
export async function transactionTime(horizon: string, hash: string, signal?: AbortSignal): Promise<number> {
  const response = await fetch(`${horizon.replace(/\/$/, '')}/transactions/${hash}`, { signal })
  if (!response.ok) throw new Error(`transaction ${hash.slice(0, 8)}: HTTP ${response.status}`)
  const body = await response.json() as { created_at: string }
  return Date.parse(body.created_at) / 1000
}
