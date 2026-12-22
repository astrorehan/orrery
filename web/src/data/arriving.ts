// Money on its way to a treasury from another network. The giver's own wallet
// burns it there, Circle signs for it within seconds, and then anyone can have
// the treasury collect it. This browser does, and keeps a note until it is in:
// a page closed halfway goes on where it was at the next visit. For a giver
// who never comes back, a relayer does the same (ts/relayer.ts).

import { useMemo, useSyncExternalStore } from 'react'
import { arrivalOf, type Arrival, type Fast } from './cctp.ts'
import { IRIS, RPC, TRANSMITTER, pocketInfo, stellar } from './config.ts'
import { collect, explain } from './desk.ts'
import { READER, health, simulate } from './rpc.ts'
import { STAGES } from './signer.ts'
import { refresh } from './store.ts'
import { toHex } from './xdr.ts'

/** A burn, as this browser remembers it. */
export interface Burned {
  treasury: string
  /** The network it left from, and its transaction there. */
  from: string
  tx: string
  name: string
  /** USDC with 6 decimals, as a decimal string. */
  amount6: string
  /** Local time, ms. */
  at: number
}

export interface Trip extends Burned {
  /** What it waits for, in words, while it is on its way. */
  now: string
  /** Set once the treasury has it: how much, and the transaction if this browser or Circle knows it. */
  in?: { amount6: bigint; hash?: string }
}

const KEY = 'orrery.arriving'
const DAY = 86_400_000
const SIGNING = 'Circle is checking it. That takes seconds.'

const isBurned = (x: Partial<Burned> | null): x is Burned =>
  typeof x?.treasury === 'string' && typeof x.from === 'string' && typeof x.tx === 'string' && typeof x.name === 'string' && typeof x.amount6 === 'string' && typeof x.at === 'number'

function load(): Burned[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter(isBurned) : []
  } catch {
    return []
  }
}

/** Another tab may have written since this one read. */
function save(edit: (notes: Burned[]) => Burned[]) {
  try { localStorage.setItem(KEY, JSON.stringify(edit(load()))) } catch { /* Followed in this page only. */ }
}

let trips: Trip[] = typeof window === 'undefined' ? [] : load().map(note => ({ ...note, now: SIGNING }))
const listeners = new Set<() => void>()
function set(next: Trip[]) {
  trips = next
  for (const listener of listeners) listener()
}
const patch = (tx: string, change: Partial<Trip>) => set(trips.map(t => (t.tx === tx ? { ...t, ...change } : t)))
const subscribe = (changed: () => void) => {
  listeners.add(changed)
  return () => { listeners.delete(changed) }
}

/** What is on its way to a treasury from this browser, and what has arrived since the page was opened. */
export function useTrips(treasury: string): Trip[] {
  const all = useSyncExternalStore(subscribe, () => trips)
  return useMemo(() => all.filter(t => t.treasury === treasury), [all, treasury])
}

/** Follow a burn until the treasury has it. */
export function follow(note: Burned) {
  save(notes => [...notes, note])
  set([...trips, { ...note, now: SIGNING }])
  void carry(note)
}

/** Forget a burn that never happened. */
export function drop(tx: string) {
  save(notes => notes.filter(n => n.tx !== tx))
  set(trips.filter(t => t.tx !== tx))
}

function arrived({ tx, treasury }: Burned, amount6: bigint, hash?: string) {
  save(notes => notes.filter(n => n.tx !== tx))
  patch(tx, { in: { amount6, hash } })
  refresh(treasury)
}

async function circle<T>(path: string, method = 'GET'): Promise<T | undefined> {
  const response = await fetch(`${IRIS}/v2/${path}`, { method, cache: 'no-store', signal: AbortSignal.timeout(20_000) }).catch(() => undefined)
  if (response?.status === 404) return undefined
  if (!response?.ok) throw new Error(`Circle’s service did not answer${response ? ` (HTTP ${response.status})` : ''}.`)
  return await response.json() as T
}

/** What Circle asks right now to sign for a burn within seconds. */
export async function fastFrom(domain: number): Promise<Fast> {
  const offers = await circle<{ finalityThreshold: number; minimumFee: number }[]>(`burn/USDC/fees/${domain}/${stellar.domain}`)
  const [fastest] = (offers ?? []).sort((a, b) => a.finalityThreshold - b.finalityThreshold)
  if (!fastest) throw new Error('Circle does not carry USDC from this network to Stellar.')
  return { finality: fastest.finalityThreshold, bps: fastest.minimumFee }
}

const bytes = (hex: string) => Uint8Array.from(hex.replace(/^0x/, '').match(/../g) ?? [], pair => parseInt(pair, 16))

interface Signed { message: Uint8Array; attestation: Uint8Array; arrival: Arrival; hash?: string }

/** The signed message that brings this burn to its treasury, or whether Circle has seen the burn at all. */
async function signedFor(note: Burned): Promise<Signed | 'pending' | 'unknown'> {
  const found = await circle<{ messages?: { message?: string; attestation?: string; status?: string; destinationMintTxHash?: string | null }[] }>(
    `messages/${pocketInfo(note.from).domain}?transactionHash=${note.tx}`)
  if (!found?.messages?.length) return 'unknown'
  for (const m of found.messages) {
    if (m.status !== 'complete' || !m.message || !m.attestation) continue
    const message = bytes(m.message)
    const arrival = arrivalOf(message, note.treasury)
    if (arrival) return { message, attestation: bytes(m.attestation), arrival, hash: m.destinationMintTxHash?.replace(/^0x/, '') }
  }
  return 'pending'
}

const collected = async (nonce: Uint8Array) => await simulate(RPC, READER, TRANSMITTER, 'is_nonce_used', [{ bytes: nonce }]) === true

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** One round for a burn; true once there is nothing left to do. */
async function step(note: Burned): Promise<boolean> {
  const signed = await signedFor(note)
  if (signed === 'unknown' && Date.now() - note.at > DAY) {
    drop(note.tx)
    return true
  }
  if (typeof signed === 'string') return false
  const { message, attestation, arrival } = signed
  if (signed.hash || await collected(arrival.nonce)) {
    arrived(note, arrival.amount6, signed.hash)
    return true
  }
  try {
    const { hash } = await collect(note.treasury, message, attestation, stage => patch(note.tx, { now: stage === 'funding' ? STAGES.funding : 'Adding it to the pot…' }))
    arrived(note, arrival.amount6, hash)
    return true
  } catch (error) {
    // Someone else was first: the money is in all the same.
    if (await collected(arrival.nonce)) {
      arrived(note, arrival.amount6)
      return true
    }
    // Circle's signature is good for a day; asked, it signs again.
    if (!arrival.until || arrival.until > (await health(RPC)).latestLedger) throw error
    patch(note.tx, { now: SIGNING })
    await circle(`reattest/0x${toHex(arrival.nonce)}`, 'POST')
    await sleep(15_000)
    return false
  }
}

async function carry(note: Burned) {
  for (let round = 0; trips.some(t => t.tx === note.tx); round++) {
    try {
      if (await step(note)) return
    } catch (error) {
      patch(note.tx, { now: `${explain(error)} Trying again…` })
    }
    await sleep(round < 40 ? 1500 : 20_000)
  }
}

for (const note of trips) void carry(note)
