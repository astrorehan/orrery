// One live view of the treasury, shared by every page. The console's /api is
// used when the site is served by the console (it also carries the agents'
// logs); otherwise the browser reads Stellar testnet and the spoke chains
// directly. Hub events always come from Soroban RPC, from the hub's deploy
// ledger on, so the history is complete within the RPC's retention window.

import { useSyncExternalStore } from 'react'
import { DATA_MODE, HUB, RPC, SPOKES, VENUES, stellar } from './config.ts'
import { fromConsole, fromNative, quoteFrom, type HubState, type Quote } from './model.ts'
import { AuthError, ContractError, archive, erc20Balance, event, events as eventPage, health, simulate, type ChainEvent } from './rpc.ts'
import type { Arg, Native } from './xdr.ts'

export type Source = 'console' | 'chain'

export interface Snapshot {
  source: Source | null
  state?: HubState
  /** Local time (ms) when `state` was read, and the ledger clock offset in seconds. */
  readAt?: number
  offset: number
  balances: Record<string, bigint | null>
  events: ChainEvent[]
  /** True once events from the hub's deploy ledger (or the RPC's oldest) are loaded. */
  history: boolean
  /** The first ledger the event history covers. */
  since?: number
  agents: string[] | null
  error?: string
}

const STATE_MS = { console: 4000, chain: 6000 }
const EVENTS_MS = 6000
const BALANCES_MS = 30_000
/**
 * Events a page keeps. At rest the hub writes about 110 a day (a checkpoint
 * every 30 minutes, receipts, payouts) and a challenge run about 25: 3,000
 * would have dropped the treasury graph's first weeks before judging ended.
 */
const MAX_EVENTS = 50_000

let snapshot: Snapshot = { source: null, offset: 0, balances: {}, events: [], history: false, agents: null }
const listeners = new Set<() => void>()

function set(patch: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...patch }
  for (const listener of listeners) listener()
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

/** Simulations need a source account, not a funded one: the all-zero account belongs to no one. */
export const READER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'

async function readConsole(signal: AbortSignal): Promise<boolean> {
  const response = await fetch('api', { signal, cache: 'no-store' })
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) return false
  const body = await response.json() as {
    state: Record<string, unknown>
    spokes: { name: string; onChain6: string | null }[]
    agents?: string[]
  }
  const state = fromConsole(body.state)
  const balances: Record<string, bigint | null> = {}
  for (const spoke of body.spokes) balances[spoke.name] = spoke.onChain6 === null ? null : BigInt(spoke.onChain6)
  set({
    source: 'console',
    state,
    readAt: Date.now(),
    offset: Number(state.now) - Date.now() / 1000,
    balances,
    agents: body.agents ?? null,
    error: undefined,
  })
  return true
}

async function readChain(signal: AbortSignal) {
  const state = fromNative(await simulate(RPC, READER, HUB.contractId, 'state', [], signal))
  set({ source: 'chain', state, readAt: Date.now(), offset: Number(state.now) - Date.now() / 1000, error: undefined })
}

async function readBalances(signal: AbortSignal) {
  const entries = await Promise.all(SPOKES.map(async spoke => {
    try {
      return [spoke.name, await erc20Balance(spoke.rpc!, spoke.usdc!, spoke.address, signal)] as const
    } catch {
      return [spoke.name, snapshot.balances[spoke.name] ?? null] as const
    }
  }))
  set({ balances: Object.fromEntries(entries) })
}

async function stateLoop(signal: AbortSignal) {
  let source: Source | null = DATA_MODE === 'chain' ? 'chain' : snapshot.source
  let lastBalances = 0
  let misses = 0
  while (!signal.aborted) {
    try {
      if (source !== 'chain') {
        const ok = await readConsole(signal).catch(() => false)
        misses = ok ? 0 : misses + 1
        // Without a console (or after it stops answering), read testnet directly.
        if (ok) source = 'console'
        else if (source === null || misses >= 3) source = 'chain'
      }
      if (source === 'chain') {
        await readChain(signal)
        if (Date.now() - lastBalances > BALANCES_MS) {
          lastBalances = Date.now()
          void readBalances(signal)
        }
      }
    } catch (error) {
      if (!signal.aborted) set({ error: (error as Error).message || 'Could not reach testnet.' })
    }
    await sleep(STATE_MS[source ?? 'chain'], signal)
  }
}

/** A venue paying back a withdrawal: already in the books as a move. */
const VENUE_ADDRESSES = new Set(VENUES.map(v => v.address))
const fromVenue = (e: ChainEvent) => e.name === 'transfer' && VENUE_ADDRESSES.has(String(e.topics[0]))

function addEvents(fresh: ChainEvent[]) {
  if (!fresh.length) return
  const known = new Set(snapshot.events.map(event => event.id))
  const merged = snapshot.events.concat(fresh.filter(event => !known.has(event.id) && !fromVenue(event)))
  merged.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  set({ events: merged.slice(-MAX_EVENTS) })
}

let cursor: string | undefined
/** Rounds in a row that failed. */
let failures = 0

async function eventLoop(signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      if (!cursor) {
        // The archive holds what RPC no longer keeps (about 7 days); RPC adds what is newer.
        const saved = await archive(HUB.contractId, signal)
        if (saved) addEvents(saved.events.map(event))
        const { oldestLedger, latestLedger } = await health(RPC, signal)
        const rpcFrom = Math.max(HUB.ledger, oldestLedger)
        const covered = saved !== undefined && saved.to + 1 >= oldestLedger && !saved.gaps.length
        set({ since: covered ? HUB.ledger : rpcFrom })
        const start = Math.min(latestLedger, Math.max(rpcFrom, saved ? saved.to + 1 : 0))
        // One call scans at most 10,000 ledgers: follow the cursor up to the latest ledger.
        let page = await eventPage(RPC, HUB.contractId, { startLedger: start }, signal, stellar.usdc)
        addEvents(page.events)
        while (!page.last && page.cursor && !signal.aborted) {
          page = await eventPage(RPC, HUB.contractId, { cursor: page.cursor }, signal, stellar.usdc)
          addEvents(page.events)
        }
        if (signal.aborted) continue
        cursor = page.cursor
        set({ history: true })
      } else {
        let page = await eventPage(RPC, HUB.contractId, { cursor }, signal, stellar.usdc)
        addEvents(page.events)
        while (!page.last && page.cursor && !signal.aborted) {
          page = await eventPage(RPC, HUB.contractId, { cursor: page.cursor }, signal, stellar.usdc)
          addEvents(page.events)
        }
        if (page.cursor) cursor = page.cursor
      }
      failures = 0
    } catch {
      // The next round retries; the rest of the page keeps working meanwhile.
      // A cursor older than RPC keeps (a tab hidden for more than its ~7 days)
      // fails every time: after three rounds, start again from the archive.
      if (++failures >= 3) cursor = undefined
    }
    await sleep(EVENTS_MS, signal)
  }
}

let controller: AbortController | undefined

function start() {
  if (controller || document.hidden) return
  controller = new AbortController()
  void stateLoop(controller.signal)
  void eventLoop(controller.signal)
}

function stop() {
  controller?.abort()
  controller = undefined
}

function onVisibility() {
  if (document.hidden) stop()
  else if (listeners.size) start()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', onVisibility)
    start()
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }
}

const read = () => snapshot

export function useTreasury(): Snapshot {
  return useSyncExternalStore(subscribe, read)
}

/** The hub's answer to a move, in simulation: a quote, or the law code that refuses it. */
export async function askHub(from: string, to: string, amount: bigint, signal?: AbortSignal): Promise<Quote | ContractError> {
  try {
    return quoteFrom(await simulate(RPC, READER, HUB.contractId, 'quote_move', [{ symbol: from }, { symbol: to }, { i128: amount }], signal))
  } catch (error) {
    if (error instanceof ContractError) return error
    throw error
  }
}

/** Any hub function, simulated from an account with no rights; `enforceAuth` checks signatures. */
export async function simulateHub(fn: string, args: Arg[], enforceAuth = false, signal?: AbortSignal): Promise<Native | ContractError | AuthError> {
  try {
    return await simulate(RPC, READER, HUB.contractId, fn, args, signal, enforceAuth)
  } catch (error) {
    if (error instanceof ContractError || error instanceof AuthError) return error
    throw error
  }
}
