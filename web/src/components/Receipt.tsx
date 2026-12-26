// What became of one payout, for whoever it is for and whoever asks: the owner
// approved it, it left the pot, and it is where it was meant to go. Every step
// has its transaction.

import { useMemo, type ReactNode } from 'react'
import { Check, Download, Plane, X } from 'lucide-react'
import recorded from '../../../demo/bill-delivery.json'
import speaker from '../../../demo/speaker-delivery.json' with { type: 'json' }
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { Avatar } from './Avatar.tsx'
import { BillContributions, BillWindow } from './BillWindow.tsx'
import { Tx } from './Bits.tsx'
import { Icon3D } from './Icon3D.tsx'
import { PassOn } from './PassOn.tsx'
import { PayoutRow, payeeText } from './PayoutRow.tsx'
import { Route } from './Route.tsx'
import { linkTo } from './ShareWindow.tsx'
import { World } from './World.tsx'
import { collection } from '../data/bill.ts'
import { isSpeaker } from '../data/route.ts'
import { networkOf, PAID_BILL } from '../data/config.ts'
import { download } from '../data/csv.ts'
import { useDelivery } from '../data/delivered.ts'
import { usdc6Exact, usdcExact, when } from '../data/format.ts'
import { KINDS } from '../data/kinds.ts'
import { big, type ChainEvent } from '../data/model.ts'
import { feeOf, planOf, storiesOf, type Story } from '../data/payouts.ts'
import { receiptText } from '../data/receipt.ts'
import { useVisit } from '../data/visit.ts'

const at = (e: ChainEvent) => when(Date.parse(e.closedAt) / 1000)

/** Any payout by its number, with the link that shows it to somebody else. */
export function PayoutWindow({ number, wallet, first, onClose }: { number: string; wallet: boolean; first?: boolean; onClose: () => void }) {
  const { id, card, state, events, history, labels, isMe, error, missing } = useVisit('history')
  // The example has its own ledger archive. It can show a past payment
  // without a live balance, but it must never take money on that basis.
  const saved = !state && (error || missing) && ((id === PAID_BILL && number === '1') || isSpeaker(id, number))
  const [story] = state || saved ? storiesOf(state ? planOf(state).lines : [], events, n => n === number) : []
  // A new instalment must not change the receipt linked from the replay.
  const original = first && isSpeaker(id, number)
  const sent = story?.paid.find(e => e.txHash === speaker.payment)
  const payout = original ? sent && { ...story, paid: [sent], dropped: undefined, line: undefined } : story
  const bill = collection(card, state)
  if (bill && payout?.line && !payout.paid.length && !payout.dropped) {
    return <BillWindow bill={bill} line={payout.line} approval={payout.approved?.txHash} wallet={wallet} onClose={onClose} />
  }
  const split = (card?.shares || saved) && number === '1'
  const title = card?.name ?? String(events.find(e => e.name === 'opened')?.data.name ?? 'Paid bill')
  return (
    <GlassWindow title={original ? 'Comet Club · First speaker payment' : split ? title : `A payout from ${card?.name ?? 'this treasury'}`} onClose={onClose} className={split ? 'bill-window' : undefined}>
      {payout ? (
        <div className="form">
          <Receipt payout={payout} name={original ? 'Workshop speaker' : labels[number] ?? ''} mine={isMe(payout.payee)}
            link={`${linkTo(id)}?payout=${number}${original ? '&first' : ''}`} bill={split ? title : undefined} />
        </div>
      ) : <p className="empty">{history ? 'No payout by that number, as far back as this page can read.' : 'Looking for the payout…'}</p>}
    </GlassWindow>
  )
}

export function Receipt({ payout, name, mine, link, bill }: {
  payout: Story; name: string; mine: boolean; link?: string; bill?: string
}) {
  const { id, payee, amount, line, approved, paid, dropped } = payout
  const { id: treasury, card, state, events, givers } = useVisit('history')
  const last = paid.at(-1)
  const example = treasury === PAID_BILL && id === '1'
  const savedRecord = example ? recorded : isSpeaker(treasury, id) ? speaker : undefined
  const delivery = useDelivery(last, useMemo(() => events.filter(e => e.name === 'paid'), [events]), savedRecord)
  const network = payee.tag === 'Cctp' ? networkOf(payee.domain) : undefined
  const there = !!last && (payee.tag === 'Stellar' || !!delivery?.tx)
  const atOnce = !!last && approved?.txHash === last.txHash
  const sum = usdcExact(last ? big(last.data.amount) : amount)
  const fee = last ? feeOf(last) + (delivery?.tx ? big(last.data.amount) - delivery.amount6 * 10n : 0n) : 0n
  const stopped = dropped?.name === 'vetoed' ? 'The guardian stopped it' : 'The owner cancelled it'
  const to = mine && !network ? 'you' : payeeText(payee)
  const saved = !!savedRecord && (!state || !!delivery?.saved)
  function save() {
    if (!bill || !link) return
    const text = receiptText({ title: bill, treasury, link, payout, events, givers, delivery, saved })
    if (text) download(`orrery-${treasury.slice(0, 10)}-${id}.txt`, text, 'text/plain;charset=utf-8')
  }
  return (
    <>
      <div className="done" aria-live="polite">
        <Route state={there ? 'done' : last ? 'busy' : 'idle'} label={there ? 'It has arrived' : last ? 'On its way' : dropped ? stopped : 'On the plan'}
          from={<Icon3D name={KINDS[card?.kind ?? 'cash'].icon} size={92} />} to={network ? <World info={network} /> : <Avatar name={name} seed={payee.address} />} />
        <h3>{!last ? dropped ? `${sum} USDC will not be paid.` : `${sum} USDC is approved.`
          : !network ? `${sum} USDC ${mine ? 'is in your account' : 'was paid'}.`
          : there ? `${usdc6Exact(delivery!.amount6)} USDC is on ${network.label}.` : `${sum} USDC ${delivery ? 'is on its way to' : 'left the pot for'} ${network.label}.`}</h3>
        {bill ? <p>To {to}.</p> : <p>For {name || `payout ${id}`}, <span className="whole">to {to}.</span></p>}
        {saved && <p>Saved testnet receipt</p>}
      </div>
      {(last || dropped) && (
        <ol className="can steps">
          {!atOnce && <Step title="The owner approved it">{approved && <>{at(approved)} · <Tx hash={approved.txHash}>Transaction</Tx></>}</Step>}
          {last && <Step title={atOnce ? 'The owner approved it, and it left the pot' : 'It left the pot'}>{at(last)} · <Tx hash={last.txHash}>Transaction{network && ' on Stellar'}</Tx></Step>}
          {last && network && (
            <Step icon={there ? undefined : Plane} title={there ? `It arrived on ${network.label}` : 'Circle brings it there'}>
              {there ? <Tx hash={delivery!.tx!} pocket={network.name}>Transaction on {network.short}</Tx> : 'Waiting for confirmation'}{fee > 0n && ` · ${there ? '' : 'up to '}${usdcExact(fee)} for delivery`}
            </Step>
          )}
          {dropped && <Step icon={X} title={last ? `${stopped} after that` : stopped}>{at(dropped)} · <Tx hash={dropped.txHash}>Transaction</Tx></Step>}
        </ol>
      )}
      {line && !dropped && (!last || line.o.every > 0n) && (
        <>
          {last && <p className="form-note">And the next one:</p>}
          <ul className="payout-list"><PayoutRow line={line} open /></ul>
          <p className="form-note">Only the owner approves payouts. When one is due and funded, anyone can send it. Orrery runs an agent to do this. If the recipient cannot accept USDC, the payment waits.</p>
        </>
      )}
      {isSpeaker(treasury, id) && <a className="more" href="#/agents/payment">Replay the speaker’s first payment</a>}
      {bill && <BillContributions until={paid[0] ?? dropped} />}
      {link && (
        <div className="form-foot center">
          <PassOn link={link} name="link" copy="Copy link" />
          {bill && there && paid.length === 1 && !line?.o.every && (
            <button type="button" className="lm-copy with-text" title="Keep a text copy with the transaction links" onClick={save}>
              <Download size={16} aria-hidden="true" />Save receipt
            </button>
          )}
          {bill && <a href="#/split" className="more">Split a bill</a>}
        </div>
      )}
    </>
  )
}

/** A step that was made or, with a picture of its own, one that was not. */
const Step = ({ title, icon: Icon, children }: { title: string; icon?: typeof Check; children?: ReactNode }) => (
  <li className={Icon && 'cannot'}>{Icon ? <Icon size={18} aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}<span>{title}{children && <small>{children}</small>}</span></li>
)
