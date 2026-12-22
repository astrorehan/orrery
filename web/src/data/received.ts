// The payments into the live treasury's vaults on other networks: the archive
// the agents keep (`npm run archive`), then every block of each vault's chain
// after it, read again every 30 s while the page is open and visible.

import { useEffect, useState } from 'react'
import { SPOKES, type PocketInfo } from './config.ts'
import { archivedTo, currentPayments, mergePayments, paymentOf, readFrom, readTo, receiptOf, spans, withReceipts, type EvmLog, type Payment, type ReceiptMark } from './payments.ts'
import { blockNumber, blockTime, paymentArchive, spokeLogs } from './rpc.ts'

const POLL_MS = 30_000

interface Read {
  payments: Payment[]
  receipts: ReceiptMark[]
  from: number
  to: number
  /** The read stopped short of the head (ROUND_BLOCKS): the next round goes on at once. */
  behind: boolean
}

/** One request gets this long, so an RPC that hangs fails the round for its chain alone. */
const REQUEST_MS = 10_000

/**
 * A spoke's chain from the last block read (or the archive's last) towards
 * its head, in spans one request can ask for (see readFrom and readTo). A
 * request that fails ends the round with what was read before it, and the
 * next round goes on from there: public RPCs answer 429 after a few quick
 * requests (Arc's after three to seven), so a round that kept nothing would
 * start again at the same block every time.
 */
async function recent(spoke: PocketInfo, archived: number, last: number, times: Map<string, number>, signal: AbortSignal): Promise<Read | undefined> {
  const rpc = spoke.rpc!
  const head = await bounded(signal, REQUEST_MS, s => blockNumber(rpc, s))
  const from = readFrom(archived, last, head)
  if (from > head) return undefined
  const logs: EvmLog[] = []
  let to = from - 1
  for (const [lo, hi] of spans(from, readTo(from, head))) {
    try {
      logs.push(...await bounded(signal, REQUEST_MS, s => spokeLogs(rpc, spoke.address, lo, hi, s)))
    } catch (error) {
      if (to < from) throw error
      break
    }
    to = hi
  }
  const payments: Payment[] = []
  const receipts: ReceiptMark[] = []
  for (const log of logs) {
    const receipt = receiptOf(log)
    if (receipt) {
      receipts.push(receipt)
      continue
    }
    const block = Number(BigInt(log.blockNumber))
    const key = `${spoke.name}:${block}`
    let at = times.get(key)
    if (at === undefined) {
      try {
        at = await bounded(signal, REQUEST_MS, s => blockTime(rpc, block, s))
      } catch (error) {
        // A payment without its time waits for the next round, with every log after it.
        if (block - 1 < from) throw error
        to = block - 1
        break
      }
      times.set(key, at)
    }
    const payment = paymentOf(log, spoke.name, at)
    if (payment) payments.push({ ...payment, seq: null })
  }
  return { payments, receipts: receipts.filter(r => r.block <= to), from, to, behind: to < head }
}

/** A chain gets this long per round at most (a round is ROUND_BLOCKS: 10 requests). */
const CHAIN_MS = 60_000

/** Runs `job` with a signal that aborts with `parent`, or after `ms`. */
async function bounded<T>(parent: AbortSignal, ms: number, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController()
  const abort = () => ctl.abort()
  if (parent.aborted) abort()
  const timer = setTimeout(abort, ms)
  parent.addEventListener('abort', abort, { once: true })
  try {
    return await job(ctl.signal)
  } finally {
    clearTimeout(timer)
    parent.removeEventListener('abort', abort)
  }
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

/** What the list shows changes with these: the payments, and which have their receipt. */
const shape = (list: Payment[]) => list.map(p => `${p.spoke}:${p.tx}:${p.log}=${p.seq === undefined ? '?' : p.seq}`).join(',')

/**
 * The payments into the spokes, oldest first. `complete` says whether the
 * list goes back to each spoke's deployment (the archive loaded) or holds only
 * what the newest blocks show. Undefined until a source has answered.
 */
export function useReceived(): { payments: Payment[]; complete: boolean } | undefined {
  const [received, setReceived] = useState<{ payments: Payment[]; complete: boolean }>()
  useEffect(() => {
    const ctl = new AbortController()
    const { signal } = ctl
    const times = new Map<string, number>()
    void (async () => {
      const saved = await paymentArchive(signal)
      const complete = saved !== undefined
      let list = saved ? currentPayments(saved) : []
      let shown = complete ? shape(list) : undefined
      if (complete) setReceived({ payments: list, complete })
      const spokes = SPOKES.filter(s => s.rpc)
      // Per spoke, the last block read with no gap since the archive's last one.
      const read = new Map(spokes.map(s => [s.name, archivedTo(saved, s.name, s.address)]))
      while (!signal.aborted) {
        if (!document.hidden) {
          const reads = await Promise.allSettled(spokes.map(s => bounded(signal, CHAIN_MS, chain => recent(s, archivedTo(saved, s.name, s.address), read.get(s.name) ?? 0, times, chain))))
          if (signal.aborted) break
          reads.forEach((r, i) => {
            if (r.status !== 'fulfilled' || !r.value) return
            const { name } = spokes[i]
            const { payments, receipts, from, to } = r.value
            const last = read.get(name) ?? 0
            // The blocks between the last read and this one were not read: a payment
            // before them may have been counted there, so its receipt is not known.
            if (from > last + 1) list = list.map(p => (p.spoke === name && p.seq === null && p.block < from ? { ...p, seq: undefined } : p))
            list = withReceipts(mergePayments(list, payments), name, receipts)
            read.set(name, Math.max(last, to))
          })
          const now = shape(list)
          if (now !== shown && (complete || reads.some(r => r.status === 'fulfilled'))) {
            shown = now
            setReceived({ payments: list, complete })
          }
          // A chain still behind its head (an archive hours old) is read on at once.
          if (reads.some(r => r.status === 'fulfilled' && r.value?.behind)) {
            await sleep(1000, signal)
            continue
          }
        }
        await sleep(POLL_MS, signal)
      }
    })()
    return () => ctl.abort()
  }, [])
  return received
}
