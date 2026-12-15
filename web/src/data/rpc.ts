// Read-only JSON-RPC calls from the browser: Soroban RPC for the hub and its
// events, and eth_call for spoke balances. Every endpoint here is public and
// allows cross-origin requests; nothing is signed or submitted.

import { invocation, scval, type Arg, type Native } from './xdr.ts'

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
  results?: { xdr: string }[]
  error?: string
  latestLedger: number
}

/** Calls a contract function in simulation: free, unsigned, never submitted. */
export async function simulate(rpc: string, source: string, contract: string, fn: string, args: Arg[] = [], signal?: AbortSignal, enforceAuth = false): Promise<Native> {
  // `enforce` checks signatures as the ledger would, instead of recording the
  // ones a real transaction would need: a call that needs the owner fails.
  const params = { transaction: invocation(source, contract, fn, args), ...(enforceAuth ? { authMode: 'enforce' } : {}) }
  const result = await jsonRpc<Simulation>(rpc, 'simulateTransaction', params, signal)
  if (result.error) {
    const code = /Error\(Contract, #(\d+)\)/.exec(result.error)?.[1]
    if (code) throw new ContractError(Number(code), result.error)
    if (/Error\(Auth,/.test(result.error)) throw new AuthError(result.error.split('\n')[0])
    throw new Error(result.error.split('\n')[0])
  }
  const value = result.results?.[0]?.xdr
  return value ? scval(value) : null
}

export interface ChainEvent {
  id: string
  ledger: number
  closedAt: string
  txHash: string
  name: string
  topics: Native[]
  data: Record<string, Native>
}

interface RawEvent {
  id: string
  ledger: number
  ledgerClosedAt: string
  txHash: string
  topic: string[]
  value: string
}

interface EventPage {
  events: RawEvent[]
  cursor?: string
  latestLedger: number
  oldestLedger?: number
}

function event(raw: RawEvent): ChainEvent {
  const topics = raw.topic.map(scval)
  const value = scval(raw.value)
  return {
    id: raw.id,
    ledger: raw.ledger,
    closedAt: raw.ledgerClosedAt,
    txHash: raw.txHash,
    name: String(topics[0] ?? ''),
    topics: topics.slice(1),
    data: value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array)
      ? value as Record<string, Native>
      : { value },
  }
}

export async function oldestLedger(rpc: string, signal?: AbortSignal): Promise<number> {
  const health = await jsonRpc<{ oldestLedger: number }>(rpc, 'getHealth', undefined, signal)
  return health.oldestLedger
}

/** One page of the contract's events, from a ledger or a cursor. */
export async function events(rpc: string, contract: string, from: { startLedger: number } | { cursor: string }, signal?: AbortSignal) {
  const limit = 200
  const params = {
    ...('startLedger' in from ? { startLedger: from.startLedger } : {}),
    filters: [{ type: 'contract', contractIds: [contract] }],
    pagination: { limit, ...('cursor' in from ? { cursor: from.cursor } : {}) },
  }
  const page = await jsonRpc<EventPage>(rpc, 'getEvents', params, signal)
  return { events: page.events.map(event), cursor: page.cursor, latestLedger: page.latestLedger, full: page.events.length === limit }
}

/** A USDC balance on an EVM chain, in 6-decimal units. */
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
