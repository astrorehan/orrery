// One live view of a treasury, shared by everything on the page that shows
// it. The console's /api is used for the live hub when the site is served by
// the console (it also carries the agents' logs); otherwise the browser reads
// Stellar testnet and the spoke chains directly. Events always come from
// Soroban RPC, as far back as it keeps them (about 7 days); the archive of the
// live hub and the example treasuries holds the rest.

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { DATA_MODE, DESK, EXAMPLES, HUB, RPC, SPOKES, VENUES, stellar } from './config.ts'
import { readLabels, readPage, type Card, type Giver, type Page } from './desk.ts'
import { fromConsole, fromNative, quoteFrom, type HubState, type Quote } from './model.ts'
import { AuthError, ContractError, READER, archive, erc20Balance, event, events as eventPage, health, simulate, type ChainEvent, type EventFilter } from './rpc.ts'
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
  events: ChainEvent[]
  /** True once events from the hub's deploy ledger (or the RPC's oldest) are loaded. */
  history: boolean
  /** The first ledger the event history covers. */
  since?: number
  agents: string[] | null
  error?: string
}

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
  private readonly listeners = new Set<() => void>()
  private controller?: AbortController
  private cursor?: string
  /** Rounds in a row that failed. */
  private failures = 0
  /** Loops asleep until their next round. */
  private readonly asleep = new Set<() => void>()

  constructor(id: string) {
    this.id = id
    this.live = id === HUB.contractId
    this.snapshot = { id, source: null, offset: 0, balances: {}, events: [], history: false, agents: null, givers: [], others: 0n, labels: {} }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) {
      document.addEventListener('visibilitychange', this.onVisibility)
      this.start()
    }
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) {
        document.removeEventListener('visibilitychange', this.onVisibility)
        this.stop()
      }
    }
  }

  read = () => this.snapshot

  /** Read again now: something the visitor did has just landed. */
  refresh() {
    for (const wake of this.asleep) wake()
  }

  private set(patch: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }

  private onVisibility = () => {
    if (document.hidden) this.stop()
    else if (this.listeners.size) this.start()
  }

  private start() {
    if (this.controller || document.hidden) return
    this.controller = new AbortController()
    void this.stateLoop(this.controller.signal)
    void this.eventLoop(this.controller.signal)
  }

  private stop() {
    this.controller?.abort()
    this.controller = undefined
  }

  /** Waits for the next round, unless `refresh` or the end of the feed cuts it short. */
  private rest(ms: number, signal: AbortSignal) {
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
      state: Record<string, unknown>
      spokes: { name: string; onChain6: string | null }[]
      agents?: string[]
    }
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
    // Only the hub this site was built for is read without the desk's word for it.
    if (!state && !this.live) return this.set({ missing: true, error: undefined })
    state ??= fromNative(await simulate(RPC, READER, this.id, 'state', [], signal))
    this.set({ ...words, source: 'chain', state, readAt: Date.now(), offset: Number(state.now) - Date.now() / 1000, missing: false, error: undefined })
  }

  private async readBalances(signal: AbortSignal) {
    const entries = await Promise.all(SPOKES.map(async spoke => {
      try {
        return [spoke.name, await erc20Balance(spoke.rpc!, spoke.usdc!, spoke.address, signal)] as const
      } catch {
        return [spoke.name, this.snapshot.balances[spoke.name] ?? null] as const
      }
    }))
    this.set({ balances: Object.fromEntries(entries) })
  }

  private async stateLoop(signal: AbortSignal) {
    let source: Source | null = !this.live || DATA_MODE === 'chain' ? 'chain' : this.snapshot.source
    let lastBalances = 0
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
            void readPage(this.id, signal).then(page => this.set(this.words(page)), () => {})
          }
        }
        if (source === 'chain') {
          await this.readChain(signal)
          if (this.live && Date.now() - lastBalances > BALANCES_MS) {
            lastBalances = Date.now()
            void this.readBalances(signal)
          }
        }
      } catch (error) {
        if (!signal.aborted) this.set({ error: (error as Error).message || 'Could not reach testnet.' })
      }
      await this.rest(STATE_MS[source ?? 'chain'], signal)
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
    this.set({ labels: { ...Object.fromEntries(ids.slice(-60).map((id, i) => [id, found[i]])), ...this.snapshot.labels } })
  }

  /** Every page of events from here up to the latest ledger. Returns the cursor to go on from. */
  private async follow(from: { startLedger: number } | { cursor: string }, signal: AbortSignal): Promise<string | undefined> {
    const filters = filtersFor(this.id)
    let page = await eventPage(RPC, filters, from, signal)
    this.addEvents(page.events)
    while (!page.last && page.cursor && !signal.aborted) {
      page = await eventPage(RPC, filters, { cursor: page.cursor }, signal)
      this.addEvents(page.events)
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
      this.addEvents(page.events)
      while (page.full && page.cursor && !signal.aborted) {
        page = await eventPage(RPC, filters, { cursor: page.cursor }, signal)
        this.addEvents(page.events)
      }
    }
    return cursor
  }

  private async eventLoop(signal: AbortSignal) {
    while (!signal.aborted) {
      try {
        if (!this.cursor) {
          // The archive holds what RPC no longer keeps (about 7 days); RPC adds what is newer.
          const saved = EXAMPLES.includes(this.id) ? await archive(this.id, signal) : undefined
          if (saved) this.addEvents(saved.events.map(event))
          const { oldestLedger, latestLedger } = await health(RPC, signal)
          const rpcFrom = this.live ? Math.max(HUB.ledger, oldestLedger) : oldestLedger
          const covered = saved !== undefined && saved.to + 1 >= oldestLedger && !saved.gaps.length
          this.set({ since: covered ? HUB.ledger : rpcFrom })
          const start = Math.min(latestLedger, Math.max(rpcFrom, saved ? saved.to + 1 : 0))
          const cursor = await this.search(start, latestLedger, signal)
          if (signal.aborted) continue
          this.cursor = cursor
          // The names first: whoever waits for the history looks for a payout by its name.
          await this.readPastLabels(signal).catch(() => {})
          this.set({ history: true })
        } else {
          this.cursor = await this.follow({ cursor: this.cursor }, signal) ?? this.cursor
        }
        await this.readPastLabels(signal)
        this.failures = 0
      } catch {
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

export function useTreasury(): Snapshot {
  const feed = feedOf(useContext(TreasuryId))
  return useSyncExternalStore(feed.subscribe, feed.read)
}

/** Read a treasury again now. */
export const refresh = (id: string) => feedOf(id).refresh()

const pages = new Map<string, { at: number; page?: Page; missing?: boolean }>()

/** A treasury at a glance, for a list: read once, and again after half a minute. */
export function useGlance(id: string): { page?: Page; missing?: boolean } {
  const [seen, setSeen] = useState(() => pages.get(id) ?? { at: 0 })
  useEffect(() => {
    if (!DESK) return
    const controller = new AbortController()
    const read = async () => {
      const last = pages.get(id)
      if (last && Date.now() - last.at < 30_000) return setSeen(last)
      try {
        const now = { at: Date.now(), page: await readPage(id, controller.signal) }
        pages.set(id, now)
        setSeen(now)
      } catch (error) {
        if (error instanceof ContractError && error.code === 601) setSeen({ at: Date.now(), missing: true })
      }
    }
    void read()
    const timer = window.setInterval(() => { if (!document.hidden) void read() }, 30_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [id])
  return seen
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
