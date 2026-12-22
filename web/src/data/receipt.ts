// A copy of the bill people can keep beyond the RPC's event history.
// Include the full addresses and explorer links so the text can be checked.

import type { Delivery } from './cctp.ts'
import { chainLabel, networkOf, txUrl } from './config.ts'
import type { Giver } from './desk.ts'
import { usdcExact } from './format.ts'
import { calledNow, news } from './history.ts'
import { big, partyKey, payeeFrom, type ChainEvent, type Payee } from './model.ts'
import { feeOf, type Story } from './payouts.ts'
import type { Native } from './xdr.ts'

/** Count a transfer and its desk entry once. A later gift belongs to the
 *  treasury, but cannot have contributed to a payment already made. */
export const billGifts = (events: ChainEvent[], until?: ChainEvent) =>
  news(until ? events.slice(0, events.indexOf(until)) : events)
    .filter(e => e.name === 'put_in' || e.name === 'transfer')

export const giverOf = (e: ChainEvent): Payee => e.name === 'put_in'
  ? payeeFrom(e.data.who as Native[]) : { tag: 'Stellar', address: String(e.topics[0]) }

const address = (p: Payee) => p.tag === 'Stellar' ? p.address : `0x${p.address.slice(-40)}`
const network = (p: Payee) => p.tag === 'Stellar' ? 'Stellar testnet' : chainLabel(p.domain)
const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()

export function receiptText(bill: {
  title: string; treasury: string; link: string; payout: Story; events: ChainEvent[]
  givers: Giver[]; delivery?: Delivery; saved: boolean
}): string | undefined {
  const { title, treasury, link, payout, events, givers, delivery, saved } = bill
  const { approved, payee, paid } = payout
  const [sent] = paid
  if (paid.length !== 1 || (payee.tag === 'Cctp' && !delivery?.tx)) return
  const total = big(sent.data.amount) + feeOf(sent)
  const received = delivery ? delivery.amount6 * 10n : total
  const lines = [
    'Orrery · Testnet receipt', oneLine(title), '',
    `${usdcExact(received)} USDC received on ${network(payee)}`,
    `Recipient  ${address(payee)}`,
    `Treasury   ${treasury}`,
    `Payout     ${payout.id}`,
    '',
  ]
  if (approved) lines.push(`Owner approval · ${approved.closedAt}`, txUrl(approved.txHash), '')
  lines.push(`${usdcExact(total)} USDC left the pot · ${sent.closedAt}`, txUrl(sent.txHash), '')
  if (payee.tag === 'Cctp' && delivery?.tx) {
    lines.push(`Delivery cost ${usdcExact(total - received)} USDC · ${network(payee)}`,
      txUrl(delivery.tx, networkOf(payee.domain)?.name), '')
  }
  const names = calledNow(givers)
  lines.push('Contributions visible before payment')
  if (!events.some(e => e.name === 'opened')) lines.push('Earlier activity may be missing.')
  for (const gift of billGifts(events, sent)) {
    const who = giverOf(gift)
    const name = names.get(partyKey(who))
    lines.push(`${usdcExact(big(gift.data.amount ?? gift.data.value))} USDC · ${name ? oneLine(name) + ' · ' : ''}${gift.closedAt}`,
      `${address(who)} on ${network(who)}`, txUrl(gift.txHash), '')
  }
  if (saved) lines.push('Includes archived testnet records.')
  lines.push('Check the transactions at the links above.', link, '')
  return lines.join('\r\n')
}
