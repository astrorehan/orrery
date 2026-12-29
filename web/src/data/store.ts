// One live view of a treasury, shared by everything on the page that shows
// it. The console's /api is used for the live hub when the site is served by
// the console (it also carries the agents' logs); otherwise the browser reads
// Stellar testnet and the spoke chains directly. Events always come from
// Soroban RPC, as far back as it keeps them (about 7 days); the archive of the
// live hub and the example treasuries holds the rest.

import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { DATA_MODE, DESK, HUB, RPC, VENUES, infoFor, isExample, stellar } from './config.ts'
import { readLabels, readPage, type Card, type Giver, type Page } from './desk.ts'
import { fromConsole, fromNative, quoteFrom, type HubState, type Quote } from './model.ts'
import { AuthError, ContractError, READER, archive, erc20Balance, event, events as eventPage, health, isUp, simulate, type ChainEvent, type EventFilter } from './rpc.ts'
import { deskAbout, transfersInto, type Arg, type Native } from './xdr.ts'

export type Source = 'console' | 'chain'

export interface Snapshot {
  id: string
  source: Source | null
  state?: HubState
  /** What the desk knows about it: its card, who put money in, and the payouts' labels. */
  card?: Card
  givers: Giver[]
  others: bigint
  labels: Record<string, string>
  /** No treasury at this address, or none the desk serves. */
  missing?: boolean
  /** Local time (ms) when `state` was read, and the ledger clock offset in seconds. */
  readAt?: number
  offset: number
  balances: Record<string, bigint | null>
  /** Whether each vault on another network is up yet, where that is known. */
  up: Record<string, boolean>
  events: ChainEvent[]
  /** True once events from the hub's deploy ledger (or the RPC's oldest) are loaded. */
  history: boolean
  /** The event feed can stop while the balance feed is still fresh. */
  eventsReadAt?: number
  eventsError?: boolean
  /** The first ledger the event history covers. */
  since?: number
  agents: string[] | null
  agentAccounts?: { pilot?: string; relayer?: string }
  /** Last successful Stellar reads in milliseconds, when hosted by the console. */
  agentReads?: { pilot?: number; relayer?: number }
  error?: string
}

/** A card in a list needs a page every 30 seconds. Open pages also name
 *  which independent feeds they show alongside the live state. */
export type Reading = 'glance' | 'state' | 'history' | 'balances' | 'all'
const GLANCE_MS = 30_000
const STATE_MS = { console: 4000, chain: 6000 }
const WORDS_MS = 20_000
const EVENTS_MS = 6000
const BALANCES_MS = 30_000
/**
 * Events a page keeps. At rest the hub writes about 110 a day (a checkpoint
 * every 30 minutes, receipts, payouts) and a challenge run about 25: 3,000
 * would have dropped the treasury graph's first weeks before judging ended.
 */
const MAX_EVENTS = 50_000

/** A venue paying back a withdrawal: already in the books as a move. */
const VENUE_ADDRESSES = new Set(VENUES.map(v => v.address))
const fromVenue = (e: ChainEvent) => e.name === 'transfer' && VENUE_ADDRESSES.has(String(e.topics[0]))

/** What a treasury's history is made of: its own events, USDC paid straight into it, and what the desk wrote about it. */
const filtersFor = (id: string): EventFilter[] => [
  { type: 'contract', contractIds: [id] },
  transfersInto(stellar.usdc, id),
  ...(DESK ? [deskAbout(DESK, id)] : []),
]

/** Ledgers one getEvents call scans, about 14 hours of them. */
const SCAN = 10_000

class Feed {
  readonly id: string
  snapshot: Snapshot
  private readonly live: boolean
  private readonly listeners = new Map<() => void, Reading>()
  private glancesOnly = false
  private queued = false
  private controller?: AbortController
  private events?: AbortController
  private balances?: AbortController
  private nextEvents = 0
  private nextBalances = 0
  private cursor?: string
  /** Rounds in a row that failed. */
  private failures = 0
  /** Loops asleep until their next round. */
  private readonly asleep = new Set<() => void>()

  constructor(id: string) {
    this.id = id
    this.live = id === HUB.contractId
    this.snapshot = { id, source: null, offset: 0, balances: {}, up: {}, events: [], history: false, agents: null, givers: [], others: 0n, labels: {} }
  }

  subscribe(listener: () => void, reading: Reading) {
    this.listeners.set(listener, reading)
    if (this.listeners.size === 1) document.addEventListener('visibilitychange', this.sync)
    this.schedule()
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) document.removeEventListener('visibilitychange', this.sync)
      this.schedule()
    }
  }

  // React swaps a whole set of readers when switching tabs. Reconcile once
  // after the swap so a shared request can carry on without a second call.
  private schedule() {
    if (this.queued) return
    this.queued = true
    queueMicrotask(this.sync)
  }

  read = () => this.snapshot

  /** Read again now: something the visitor did has just landed. */
  refresh() {
    this.nextEvents = 0
    this.nextBalances = 0
    this.wake()
  }

  private wake() {
    for (const wake of this.asleep) wake()
  }

  private set(patch: Partial<Snapshot>) {
    if (patch.source && patch.source !== this.snapshot.source) this.schedule()
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners.keys()) listener()
  }

  private sync = () => {
    this.queued = false
    const wants = new Set(this.listeners.values())
    const active = !document.hidden && wants.size > 0
    const glance = wants.size === 1 && wants.has('glance')
    if (active && this.glancesOnly && !glance) this.wake()
    this.glancesOnly = glance
    this.controller = this.run(this.controller, active && (!glance || !!DESK), this.stateLoop)
    this.events = this.run(this.events, active && (wants.has('history') || wants.has('all')), this.eventLoop)
    // The console includes the live treasury's balances with its state; only the chain needs extra reads.
    const chain = DATA_MODE === 'chain' || this.snapshot.source === 'chain'
    this.balances = this.run(this.balances, active && chain && (wants.has('balances') || wants.has('all')), this.balanceLoop)
  }

  private run(current: AbortController | undefined, needed: boolean, loop: (signal: AbortSignal) => Promise<void>) {
    if (!needed) {
      current?.abort()
      return undefined
    }
    if (current) return current
    const controller = new AbortController()
    void loop.call(this, controller.signal)
    return controller
  }

  /** Waits for the next round, unless `refresh` or the end of the feed cuts it short. */
  private rest(ms: number, signal: AbortSignal) {
    if (signal.aborted || ms <= 0) return
    return new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer)
        this.asleep.delete(wake)
        signal.removeEventListener('abort', wake)
        resolve()
      }
      const timer = setTimeout(wake, ms)
      this.asleep.add(wake)
      signal.addEventListener('abort', wake, { once: true })
    })
  }

  private words({ card, givers, others, labels }: Page): Partial<Snapshot> {
    return { card, givers, others, labels: { ...this.snapshot.labels, ...labels } }
  }

  private async readConsole(signal: AbortSignal): Promise<boolean> {
    const response = await fetch('api', { signal, cache: 'no-store' })
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return false
    const body = await response.json() as {
      hub?: { contractId?: string }
      stateHub?: string
      state: Record<string, unknown>
      spokes: { name: string; onChain6: string | null }[]
      agents?: string[]
      agentAccounts?: Snapshot['agentAccounts']
      agentReads?: Snapshot['agentReads']
    }
    // A console pinned to another treasury cannot supply this dashboard's balances.
    if (signal.aborted || (body.stateHub ?? body.hub?.contractId) !== this.id) return false
    const state = fromConsole(body.state)
    const balances: Record<string, bigint | null> = {}
    for (const spoke of body.spokes) balances[spoke.name] = spoke.onChain6 === null ? null : BigInt(spoke.onChain6)
    this.set({
      source: 'console',
      state,
      readAt: Date.now(),
      offset: Number(state.now) - Date.now() / 1000,
      balances,
      agents: body.agents ?? null,
      agentAccounts: body.agentAccounts,
      agentReads: body.agentReads,
      error: undefined,
    })
    return true
  }

  private async readChain(signal: AbortSignal) {
    let words: Partial<Snapshot> = {}
    let state: HubState | undefined
    if (DESK) {
      try {
        const page = await readPage(this.id, signal)
        words = this.words(page)
        state = page.state
      } catch (error) {
        if (!(error instanceof ContractError) || error.code !== 601) throw error
      }
    }
    if (signal.aborted) return
    // Only the hub this site was built for is read without the desk's word for it.
    if (!state && !this.live) return this.set({ missing: true, error: undefined })
    state ??= fromNative(await simulate(RPC, READER, this.id, 'state', [], signal))
    if (signal.aborted) return
    const more = state.pockets.length !== (this.snapshot.state ?? state).pockets.length
    this.set({ ...words, source: 'chain', state, readAt: Date.now(), offset: Number(state.now) - Date.now() / 1000,
      agents: null, agentAccounts: undefined, agentReads: undefined, missing: false, error: undefined })
    // A network added just now has a balance to read too.
    if (more) this.refresh()
  }

  private async readBalances(signal: AbortSignal) {
    const spokes = this.snapshot.state?.pockets.filter(p => p.kind.tag === 'Spoke') ?? []
    if (!spokes.length) return
    const up = { ...this.snapshot.up }
    const entries = await Promise.all(spokes.map(async ({ name, kind }) => {
      const { rpc, usdc, address } = infoFor(name, kind)
      try {
        // The live treasury's have been up from the start, and one that is up stays up.
        const [balance, code] = await Promise.all([erc20Balance(rpc!, usdc!, address, signal), this.live || up[name] || isUp(rpc!, address, signal)])
        up[name] = code
        return [name, balance] as const
      } catch {
        return [name, this.snapshot.balances[name] ?? null] as const
      }
    }))
    if (!signal.aborted) this.set({ balances: Object.fromEntries(entries), up })
  }

  private async balanceLoop(signal: AbortSignal) {
    // Moving between tabs does not make an up-to-date reading expire.
    await this.rest(this.nextBalances - Date.now(), signal)
    while (!signal.aborted) {
      // Which networks there are is in the state.
      while (!this.snapshot.state && !signal.aborted) await this.rest(300, signal)
      await this.readBalances(signal)
      if (signal.aborted) return
      this.nextBalances = Date.now() + BALANCES_MS
      await this.rest(BALANCES_MS, signal)
    }
  }

  private async stateLoop(signal: AbortSignal) {
    let source: Source | null = !this.live || DATA_MODE === 'chain' ? 'chain' : this.snapshot.source
    if (this.glancesOnly && this.snapshot.readAt) {
      const remaining = GLANCE_MS - (Date.now() - this.snapshot.readAt)
      if (remaining > 0) await this.rest(remaining, signal)
    }
    let lastWords = 0
    let misses = 0
    while (!signal.aborted) {
      try {
        if (source !== 'chain') {
          const ok = await this.readConsole(signal).catch(() => false)
          misses = ok ? 0 : misses + 1
          // Without a console (or after it stops answering), read testnet directly.
          if (ok) source = 'console'
          else if (source === null || misses >= 3) source = 'chain'
          if (ok && DESK && Date.now() - lastWords > WORDS_MS) {
            lastWords = Date.now()
            void readPage(this.id, signal).then(page => { if (!signal.aborted) this.set(this.words(page)) }, () => {})
          }
        }
        if (source === 'chain' && !signal.aborted) await this.readChain(signal)
      } catch (error) {
        if (!signal.aborted) this.set({ error: (error as Error).message || 'Could not reach testnet.' })
      }
      await this.rest(this.glancesOnly ? GLANCE_MS : STATE_MS[source ?? 'chain'], signal)
    }
  }

  private addEvents(fresh: ChainEvent[]) {
    if (!fresh.length) return
    const known = new Set(this.snapshot.events.map(e => e.id))
    const merged = this.snapshot.events.concat(fresh.filter(e => !known.has(e.id) && !fromVenue(e)))
    merged.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    this.set({ events: merged.slice(-MAX_EVENTS) })
  }

  /** Labels of payouts that have left the plan: the page's own reading only has the open ones. */
  private async readPastLabels(signal: AbortSignal) {
    if (!DESK || !this.snapshot.card) return
    const { events, labels } = this.snapshot
    const ids = [...new Set(events.filter(e => e.name === 'paid' || e.name === 'cancelled' || e.name === 'vetoed').map(e => String(e.topics[0])))].filter(id => !(id in labels))
    if (!ids.length) return
    const found = await readLabels(this.id, ids.slice(-60), signal)
    if (signal.aborted) return
    this.set({ labels: { ...Object.fromEntries(ids.slice(-60).map((id, i) => [id, found[i]])), ...this.snapshot.labels } })
  }

  /** Every page of events from here up to the latest ledger. Returns the cursor to go on from. */
  private async follow(from: { startLedger: number } | { cursor: string }, signal: AbortSignal): Promise<string | undefined> {
    const filters = filtersFor(this.id)
    let page = await eventPage(RPC, filters, from, signal)
    if (!signal.aborted) this.addEvents(page.events)
    while (!page.last && page.cursor && !signal.aborted) {
      page = await eventPage(RPC, filters, { cursor: page.cursor }, signal)
      if (!signal.aborted) this.addEvents(page.events)
    }
    return page.cursor
  }

  /**
   * The events between two ledgers, the newest first, so the page fills from
   * the top. Nothing happened to a treasury before it was opened, so that is
   * where the search ends. Returns the cursor to go on from.
   */
  private async search(from: number, latest: number, signal: AbortSignal): Promise<string | undefined> {
    const cursor = await this.follow({ startLedger: Math.max(from, latest - SCAN + 1) }, signal)
    const filters = filtersFor(this.id)
    for (let end = latest - SCAN; end >= from && !signal.aborted; end -= SCAN) {
      if (this.snapshot.events.some(e => e.name === 'opened')) break
      let page = await eventPage(RPC, filters, { startLedger: Math.max(from, end - SCAN + 1), endLedger: end + 1 }, signal)
      if (!signal.aborted) this.addEvents(page.events)
      while (page.full && page.cursor && !signal.aborted) {
        page = await eventPage(RPC, filters, { cursor: page.cursor }, signal)
        if (!signal.aborted) this.addEvents(page.events)
      }
    }
    return cursor
  }

  private async eventLoop(signal: AbortSignal) {
    await this.rest(this.nextEvents - Date.now(), signal)
    while (!signal.aborted) {
      try {
        if (!this.cursor) {
          // The archive holds what RPC no longer keeps (about 7 days); RPC adds what is newer.
          const saved = isExample(this.id) ? await archive(this.id, signal) : undefined
          if (signal.aborted) return
          if (saved) this.addEvents(saved.events.map(event))
          const { oldestLedger, latestLedger } = await health(RPC, signal)
          if (signal.aborted) return
          const rpcFrom = this.live ? Math.max(HUB.ledger, oldestLedger) : oldestLedger
          const covered = saved !== undefined && saved.to + 1 >= oldestLedger && !saved.gaps.length
          this.set({ since: covered ? HUB.ledger : rpcFrom })
          const start = Math.min(latestLedger, Math.max(rpcFrom, saved ? saved.to + 1 : 0))
          const cursor = await this.search(start, latestLedger, signal)
          if (signal.aborted) return
          // The names first: whoever waits for the history looks for a payout by its name.
          await this.readPastLabels(signal).catch(() => {})
          if (signal.aborted) return
          this.cursor = cursor
          this.set({ history: true })
        } else {
          const cursor = await this.follow({ cursor: this.cursor }, signal)
          if (signal.aborted) return
          this.cursor = cursor ?? this.cursor
        }
        this.set({ eventsReadAt: Date.now(), eventsError: false })
        await this.readPastLabels(signal).catch(() => {})
        if (signal.aborted) return
        this.nextEvents = Date.now() + EVENTS_MS
        this.failures = 0
      } catch {
        if (signal.aborted) return
        this.set({ eventsError: true })
        // The next round retries; the rest of the page keeps working meanwhile.
        // A cursor older than RPC keeps (a tab hidden for more than its ~7 days)
        // fails every time: after three rounds, start again from the archive.
        if (++this.failures >= 3) this.cursor = undefined
      }
      await this.rest(EVENTS_MS, signal)
    }
  }
}

const feeds = new Map<string, Feed>()
function feedOf(id: string): Feed {
  let feed = feeds.get(id)
  if (!feed) feeds.set(id, (feed = new Feed(id)))
  return feed
}

/** The treasury a part of the page is about; the live hub outside any. */
export const TreasuryId = createContext(HUB.contractId)

function useFeed(id: string, reading: Reading) {
  const feed = feedOf(id)
  const subscribe = useCallback((changed: () => void) => feed.subscribe(changed, reading), [feed, reading])
  return useSyncExternalStore(subscribe, feed.read)
}

export function useTreasury(reading: Reading = 'state'): Snapshot {
  return useFeed(useContext(TreasuryId), reading)
}

/** Read a treasury again now. */
export const refresh = (id: string) => feedOf(id).refresh()

/** Expire the live badge and any actionable quote even if the feed stalls. */
export function useFreshReading(readAt?: number) {
  const [expired, setExpired] = useState<number>()
  useEffect(() => {
    if (!readAt) return
    const timer = window.setTimeout(() => setExpired(readAt), readAt + 30_000 - Date.now())
    return () => window.clearTimeout(timer)
  }, [readAt])
  return readAt !== undefined && readAt !== expired && Date.now() - readAt < 30_000
}

/** The same read can fill several folders and the example beside them. */
export function useGlance(id: string): { page?: Page; missing?: boolean; error?: string } {
  const { state, card, givers, others, labels, missing, error } = useFeed(id, 'glance')
  return { page: state && card ? { state, card, givers, others, labels } : undefined, missing, error }
}

/** A treasury's answer to a move, in simulation: a quote, or the law code that refuses it. */
export async function askHub(from: string, to: string, amount: bigint, signal?: AbortSignal, id = HUB.contractId): Promise<Quote | ContractError> {
  try {
    return quoteFrom(await simulate(RPC, READER, id, 'quote_move', [{ symbol: from }, { symbol: to }, { i128: amount }], signal))
  } catch (error) {
    if (error instanceof ContractError) return error
    throw error
  }
}

/** Any function of a treasury, simulated from an account with no rights; `enforceAuth` checks signatures. */
export async function simulateHub(fn: string, args: Arg[], enforceAuth = false, signal?: AbortSignal, id = HUB.contractId): Promise<Native | ContractError | AuthError> {
  try {
    return await simulate(RPC, READER, id, fn, args, signal, enforceAuth)
  } catch (error) {
    if (error instanceof ContractError || error instanceof AuthError) return error
    throw error
  }
}
