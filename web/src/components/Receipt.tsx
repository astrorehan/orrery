// What became of one payout, for whoever it is for and whoever asks: the owner
// approved it, it left the pot, and it is where it was meant to go. Every step
// has its transaction.

import { useMemo, type ReactNode } from 'react'
import { Check, Plane, X } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { Avatar } from './Avatar.tsx'
import { Tx } from './Bits.tsx'
import { Icon3D } from './Icon3D.tsx'
import { PassOn } from './PassOn.tsx'
import { PayoutRow, payeeText } from './PayoutRow.tsx'
import { Route } from './Route.tsx'
import { linkTo } from './ShareWindow.tsx'
import { World } from './World.tsx'
import { networkOf } from '../data/config.ts'
import { useDelivery } from '../data/delivered.ts'
import { usdc, usdc6, when } from '../data/format.ts'
import { KINDS } from '../data/kinds.ts'
import { big, type ChainEvent } from '../data/model.ts'
import { feeOf, planOf, storiesOf, type Story } from '../data/payouts.ts'
import { useVisit } from '../data/visit.ts'

const at = (e: ChainEvent) => when(Date.parse(e.closedAt) / 1000)

/** Any payout by its number, with the link that shows it to somebody else. */
export function PayoutWindow({ number, onClose }: { number: string; onClose: () => void }) {
  const { id, card, state, events, history, labels, isMe } = useVisit('history')
  const [payout] = state ? storiesOf(planOf(state).lines, events, n => n === number) : []
  return (
    <GlassWindow title={`A payout from ${card?.name ?? 'this treasury'}`} onClose={onClose}>
      {payout ? (
        <div className="form">
          <Receipt payout={payout} name={labels[number] ?? ''} mine={isMe(payout.payee)} />
          <div className="form-foot center"><PassOn link={`${linkTo(id)}?payout=${number}`} name="link" copy="Copy link" /></div>
        </div>
      ) : <p className="empty">{history ? 'No payout by that number, as far back as this page can read.' : 'Looking for the payout…'}</p>}
    </GlassWindow>
  )
}

export function Receipt({ payout: { id, payee, amount, line, approved, paid, dropped }, name, mine }: { payout: Story; name: string; mine: boolean }) {
  const { card, events } = useVisit('history')
  const last = paid.at(-1)
  const delivery = useDelivery(last, useMemo(() => events.filter(e => e.name === 'paid'), [events]))
  const network = payee.tag === 'Cctp' ? networkOf(payee.domain) : undefined
  const there = !!last && (payee.tag === 'Stellar' || !!delivery?.tx)
  const atOnce = !!last && approved?.txHash === last.txHash
  const sum = usdc(last ? big(last.data.amount) : amount)
  const fee = last ? feeOf(last) : 0n
  const stopped = dropped?.name === 'vetoed' ? 'The guardian stopped it' : 'The owner cancelled it'
  return (
    <>
      <div className="done" aria-live="polite">
        <Route state={there ? 'done' : last ? 'busy' : 'idle'} label={there ? 'It has arrived' : last ? 'On its way' : dropped ? stopped : 'On the plan'}
          from={<Icon3D name={KINDS[card?.kind ?? 'cash'].icon} size={92} />} to={network ? <World info={network} /> : <Avatar name={name} seed={payee.address} />} />
        <h3>{!last ? dropped ? `${sum} USDC will not be paid.` : `${sum} USDC is approved.`
          : !network ? `${sum} USDC ${mine ? 'is in your account' : 'was paid'}.`
          : there ? `${usdc6(delivery!.amount6)} USDC is on ${network.label}.` : `${sum} USDC ${delivery ? 'is on its way to' : 'left the pot for'} ${network.label}.`}</h3>
        <p>For {name || `payout ${id}`}, <span className="whole">to {mine && !network ? 'you' : payeeText(payee)}.</span></p>
      </div>
      {(last || dropped) && (
        <ol className="can steps">
          {!atOnce && <Step title="The owner approved it">{approved && <>{at(approved)} · <Tx hash={approved.txHash}>Transaction</Tx></>}</Step>}
          {last && <Step title={atOnce ? 'The owner approved it, and it left the pot' : 'It left the pot'}>{at(last)} · <Tx hash={last.txHash}>Transaction{network && ' on Stellar'}</Tx></Step>}
          {last && network && (
            <Step icon={there ? undefined : Plane} title={there ? `It arrived on ${network.label}` : 'Circle brings it there'}>
              {there ? <Tx hash={delivery!.tx!} pocket={network.name}>Transaction on {network.short}</Tx> : delivery ? 'Usually within half a minute' : 'Asking whether it has…'}{fee > 0n && ` · the pot paid ${usdc(fee)} for it`}
            </Step>
          )}
          {dropped && <Step icon={X} title={last ? `${stopped} after that` : stopped}>{at(dropped)} · <Tx hash={dropped.txHash}>Transaction</Tx></Step>}
        </ol>
      )}
      {line && (
        <>
          {last && <p className="form-note">And the next one:</p>}
          <ul className="payout-list"><PayoutRow line={line} open /></ul>
        </>
      )}
    </>
  )
}

/** A step that was made or, with a picture of its own, one that was not. */
const Step = ({ title, icon: Icon, children }: { title: string; icon?: typeof Check; children?: ReactNode }) => (
  <li className={Icon && 'cannot'}>{Icon ? <Icon size={18} aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}<span>{title}{children && <small>{children}</small>}</span></li>
)
