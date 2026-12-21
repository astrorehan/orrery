// The payments into the spokes, for the Treasury page: the archive the agents
// keep (`npm run archive`), then the newest blocks of each spoke's chain,
// read again every 30 s while the page is open and visible.

import { useEffect, useState } from 'react'
import { SPOKES, type PocketInfo } from './config.ts'
import { archivedTo, mergePayments, paymentOf, receiptOf, withReceipts, type Payment, type ReceiptMark } from './payments.ts'
import { blockNumber, blockTime, paymentArchive, spokeLogs } from './rpc.ts'

/** Blocks read live on each chain: one eth_getLogs, inside every public RPC's cap (Arc's is 2,000). */
const LIVE_BLOCKS = 2000
const POLL_MS = 30_000

interface Read {
  payments: Payment[]
  receipts: ReceiptMark[]
  from: number
  to: number
}

/**
 * The newest blocks of a spoke's chain after the archive's. The whole window
 * is read again each round, so a log a lagging node left out comes back.
 */
async function recent(spoke: PocketInfo, archived: number, times: Map<string, number>, signal: AbortSignal): Promise<Read | undefined> {
  const rpc = spoke.rpc!
  const head = await blockNumber(rpc, signal)
  const from = Math.max(archived + 1, head - LIVE_BLOCKS + 1)
  if (from > head) return undefined
  const payments: Payment[] = []
  const receipts: ReceiptMark[] = []
  for (const log of await spokeLogs(rpc, spoke.address, from, head, signal)) {
    const receipt = receiptOf(log)
    if (receipt) {
      receipts.push(receipt)
      continue
    }
    const block = Number(BigInt(log.blockNumber))
    const key = `${spoke.name}:${block}`
    const at = times.get(key) ?? await blockTime(rpc, block, signal)
    times.set(key, at)
    const payment = paymentOf(log, spoke.name, at)
    if (payment) payments.push({ ...payment, seq: null })
  }
  return { payments, receipts, from, to: head }
}

/** A chain gets this long per round, so one RPC that hangs does not hold up the others. */
const CHAIN_MS = 20_000

/** Runs `job` with a signal that aborts with `parent`, or after `ms`. */
async function bounded<T>(parent: AbortSignal, ms: number, job: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController()
  const abort = () => ctl.abort()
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
      let list = saved?.payments ?? []
      let shown = complete ? shape(list) : undefined
      if (complete) setReceived({ payments: list, complete })
      const spokes = SPOKES.filter(s => s.rpc)
      // Per spoke, the last block read with no gap since the archive's last one.
      const read = new Map(spokes.map(s => [s.name, archivedTo(saved, s.name, s.address)]))
      while (!signal.aborted) {
        if (!document.hidden) {
          const reads = await Promise.allSettled(spokes.map(s => bounded(signal, CHAIN_MS, chain => recent(s, archivedTo(saved, s.name, s.address), times, chain))))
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
        }
        await sleep(POLL_MS, signal)
      }
    })()
    return () => ctl.abort()
  }, [])
  return received
}
