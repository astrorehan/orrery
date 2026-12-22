// Whether a payout to another network has reached it. It leaves the pot in one
// transaction, and Circle brings it there in another, usually within half a
// minute.

import { useEffect, useState } from 'react'
import { deliveryOf, type CircleMessage, type Delivery } from './cctp.ts'
import { stellar } from './config.ts'
import { messagesOf } from './iris.ts'
import { big, partyKey, payeeFrom, type ChainEvent } from './model.ts'
import { feeOf } from './payouts.ts'
import type { Native } from './xdr.ts'

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** Circle's last word on a transaction. Once all it sent has arrived, that stays. */
const known = new Map<string, CircleMessage[]>()
const final = (messages?: CircleMessage[]) => !!messages?.length && messages.every(m => m.destinationMintTxHash)

/** Circle hears of a transaction a few seconds after its ledger closed. */
const HEARD_MS = 5000

/** One question at a time: Circle turns away whoever asks more than 35 a second. */
let line: Promise<unknown> = Promise.resolve()
function ask(tx: string): Promise<CircleMessage[]> {
  const answer = line.then(async () => {
    const last = known.get(tx)
    if (last && final(last)) return last
    const found = await messagesOf(stellar.domain, tx)
    known.set(tx, found)
    return found
  })
  line = answer.then(() => sleep(50), () => sleep(1000))
  return answer
}

const payeeOf = (e: ChainEvent) => payeeFrom(e.data.payee as Native[])

/**
 * How far a payout got after it left the pot: undefined for one on Stellar,
 * which is there at once, and while Circle has not answered. `paid` are the
 * treasury's payouts, for one transaction can send the same sum to the same
 * address twice.
 */
export function useDelivery(e: ChainEvent | undefined, paid: ChainEvent[],
  record?: { payment: string; messages: CircleMessage[] }): (Delivery & { saved?: boolean }) | undefined {
  const payee = e && payeeOf(e)
  const tx = e && payee?.tag === 'Cctp' ? e.txHash : undefined
  const at = e ? Date.parse(e.closedAt) : 0
  const [answer, setAnswer] = useState<{ tx: string; messages: CircleMessage[]; saved?: boolean }>()
  const current = tx && answer?.tx === tx ? answer : undefined
  const messages = tx === undefined ? undefined : current?.messages ?? known.get(tx)
  useEffect(() => {
    if (tx === undefined) return
    let left = false
    void (async () => {
      const early = at + HEARD_MS - Date.now()
      if (early > 0) {
        setAnswer({ tx, messages: [] })
        await sleep(Math.min(early, HEARD_MS))
      }
      while (!left) {
        const messages = await ask(tx).catch(() => undefined)
        if (left) return
        // An archived mint can stand in for an unreachable service, never
        // for a live answer saying a payment has yet to arrive.
        if (!messages?.length && record?.payment === tx) {
          setAnswer({ tx, messages: record.messages, saved: true })
        } else if (messages) setAnswer({ tx, messages })
        if (final(messages)) return
        await sleep(Date.now() - at < 600_000 ? 3000 : 60_000)
      }
    })()
    return () => { left = true }
  }, [tx, at, record])
  if (!e || payee?.tag !== 'Cctp' || !messages) return undefined
  const amount = big(e.data.amount)
  const twins = paid.filter(x => x.txHash === e.txHash && x.id < e.id && big(x.data.amount) === amount && partyKey(payeeOf(x)) === partyKey(payee))
  const delivery = deliveryOf(messages, payee, (amount + feeOf(e)) / 10n, twins.length)
  return delivery ? { ...delivery, saved: current?.saved } : { amount6: amount / 10n }
}
