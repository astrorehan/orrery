// The payments into the spokes, for the Treasury page: the archive the agents
// keep (`npm run archive`), then the newest blocks of each spoke's chain,
// read again every 30 s while the page is open and visible.

import { useEffect, useState } from 'react'
import { SPOKES, type PocketInfo } from './config.ts'
import { archivedTo, mergePayments, paymentOf, receiptSeqIn, type Payment } from './payments.ts'
import { blockNumber, blockTime, paymentArchive, paymentLogs, transactionLogs } from './rpc.ts'

/** Blocks read live on each chain: one eth_getLogs, inside every public RPC's cap (Arc's is 2,000). */
const LIVE_BLOCKS = 2000
const POLL_MS = 30_000

async function recent(spoke: PocketInfo, archived: number, times: Map<string, number>, signal: AbortSignal): Promise<Payment[]> {
  const rpc = spoke.rpc!
  const head = await blockNumber(rpc, signal)
  const from = Math.max(archived + 1, head - LIVE_BLOCKS + 1)
  if (from > head) return []
  const found: Payment[] = []
  for (const log of await paymentLogs(rpc, spoke.address, from, head, signal)) {
    const block = Number(BigInt(log.blockNumber))
    const key = `${spoke.name}:${block}`
    const at = times.get(key) ?? await blockTime(rpc, block, signal)
    times.set(key, at)
    const payment = paymentOf(log, spoke.name, at)
    if (!payment) continue
    payment.seq = receiptSeqIn(await transactionLogs(rpc, payment.tx, signal), spoke.address)
    found.push(payment)
  }
  return found
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>(resolve => {
  const timer = setTimeout(resolve, ms)
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
})

/** Every payment into the spokes, oldest first; undefined until a source has answered. */
export function useReceived(): Payment[] | undefined {
  const [payments, setPayments] = useState<Payment[]>()
  useEffect(() => {
    const ctl = new AbortController()
    const { signal } = ctl
    const times = new Map<string, number>()
    void (async () => {
      const saved = await paymentArchive(signal)
      let list = saved?.payments ?? []
      if (saved) setPayments(list)
      const spokes = SPOKES.filter(s => s.rpc)
      while (!signal.aborted) {
        if (!document.hidden) {
          const reads = await Promise.allSettled(spokes.map(s => recent(s, archivedTo(saved, s.name, s.address), times, signal)))
          const fresh = reads.flatMap(r => (r.status === 'fulfilled' ? r.value : []))
          const merged = mergePayments(list, fresh)
          if (!signal.aborted && (merged.length !== list.length || (!saved && reads.some(r => r.status === 'fulfilled')))) {
            list = merged
            setPayments(list)
          }
        }
        await sleep(POLL_MS, signal)
      }
    })()
    return () => ctl.abort()
  }, [])
  return payments
}
