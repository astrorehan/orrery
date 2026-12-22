// A bill's payout link doubles as its collection page. Read the terms from
// the treasury. No amount, address or headcount comes from the link.

import { useMemo, useState } from 'react'
import { Check, ChevronDown, QrCode } from 'lucide-react'
import { GlassWindow, SlideButton } from '../lumen/components/Glass.tsx'
import { Avatar } from './Avatar.tsx'
import { Account, Tx } from './Bits.tsx'
import { Icon3D } from './Icon3D.tsx'
import { PassOn } from './PassOn.tsx'
import { PayoutRow, payeeText } from './PayoutRow.tsx'
import { PutIn, type Way } from './PutIn.tsx'
import { Qr } from './Qr.tsx'
import { linkTo } from './ShareWindow.tsx'
import type { Collection } from '../data/bill.ts'
import { shortOf, usdcExact, when } from '../data/format.ts'
import { calledNow, news } from '../data/history.ts'
import { big, partyKey, payeeFrom, type ChainEvent, type Payee } from '../data/model.ts'
import type { PlanLine } from '../data/payouts.ts'
import { useVisit } from '../data/visit.ts'
import type { Native } from '../data/xdr.ts'
import '../styles/collection.css'

export function BillWindow({ bill, line, approval, wallet, onClose }: {
  bill: Collection; line: PlanLine; approval?: string; wallet: boolean; onClose: () => void
}) {
  const { id, state, card, role, givers, isMe, error } = useVisit()
  const { o, pot, goal, gap, ask, shares } = bill
  const [qr, setQr] = useState(false)
  const [giving, setGiving] = useState<{ bill: Collection; from: Way } | undefined>(() => wallet && gap ? { bill, from: 'network' } : undefined)
  const link = `${linkTo(id)}?payout=${o.id}`
  const given = givers.filter(g => isMe(g.who)).reduce((sum, g) => sum + g.total, 0n)
  const owner = role === 'owner'
  const back = o.payee.tag === 'Stellar' && o.payee.address === state?.owner
  const paidIn = given > 0n
  const sharing = owner && back
  const percent = Math.min(100, Number(pot * 100n / goal))

  if (giving) return <PutIn bill={giving.bill} from={giving.from} onClose={() => setGiving(undefined)} />

  return (
    <GlassWindow title={card?.name || 'Split a bill'} onClose={onClose} className="bill-window">
      <div className="form">
        <div className="bill-approved">
          <Icon3D name="invoice" size={66} />
          <div>
            <b>{usdcExact(o.amount)} USDC to {back ? owner ? 'you' : 'the owner' : payeeText(o.payee)}</b>
            <p>{back && <><Account address={o.payee.address} /> · </>}{approval ? <Tx hash={approval}>Owner approved</Tx> : 'Owner approved'} · Due {when(Number(o.due))}</p>
          </div>
        </div>

        <div className="bill-progress" aria-live="polite">
          <p>{card?.about}</p>
          <div className="bill-balance num">
            <b>{usdcExact(pot)}</b> <span>of {usdcExact(goal)} USDC</span>
          </div>
          <span className="meter" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span>
          <p className="bill-gap">
            {gap ? <span>{usdcExact(gap)} USDC left</span> : <span><Check size={16} aria-hidden="true" />Covered</span>}
            {paidIn && <b>You put in {usdcExact(given)}</b>}
          </p>
        </div>

        {gap ? (
          <>
            {sharing && <p className="form-note">{pot === 0n && `Share with ${shares.count === 1 ? 'one friend' : `${shares.count} friends`}. `}The next share is {usdcExact(ask)} USDC.</p>}
            <div className="bill-actions">
              {!sharing && !paidIn && <SlideButton onActivate={() => setGiving({ bill, from: 'here' })} disabled={!!error}>Chip in {usdcExact(ask)} USDC</SlideButton>}
              <PassOn link={link} name="bill link" copy="Copy link" />
              <button type="button" className="lm-copy" aria-label="QR code" title="QR code" onClick={() => setQr(!qr)} aria-expanded={qr}><QrCode size={18} aria-hidden="true" /></button>
              {(sharing || paidIn) && <button type="button" className="more" disabled={!!error} onClick={() => setGiving({ bill, from: 'here' })}>{paidIn ? 'Add more' : 'Chip in too'}</button>}
            </div>
            {error && <p className="form-problem">Waiting for a fresh balance from testnet…</p>}
            {qr && <div className="address-card"><Qr text={link} label="QR code for this bill" /><div><code>{link}</code></div></div>}
          </>
        ) : (
          <>
            <ul className="payout-list"><PayoutRow line={line} open /></ul>
            <PassOn link={link} name="bill link" copy="Copy link" />
          </>
        )}
        <BillContributions />
        <p className="form-note">{gap ? 'Anyone can chip in.' : 'Anyone can send it when due.'} {owner ? 'You' : 'The owner'} can cancel until paid. This link becomes the receipt.</p>
      </div>
    </GlassWindow>
  )
}

/** Show each deposit once, at its net amount. A receipt stops at its own
 *  payment, even if the group later reuses the treasury. */
export function BillContributions({ until }: { until?: ChainEvent }) {
  const { events, givers, isMe } = useVisit('history')
  const [shown, setShown] = useState(10)
  const gifts = useMemo(() => news(until ? events.slice(0, events.indexOf(until)) : events)
    .filter(e => e.name === 'put_in' || e.name === 'transfer'), [events, until])
  if (!gifts.length) return null
  const names = calledNow(givers)
  return (
    <details className="bill-gifts" open={!!until && gifts.length <= 3}>
      <summary>{gifts.length} {gifts.length === 1 ? 'contribution' : 'contributions'}<ChevronDown size={16} aria-hidden="true" /></summary>
      <ul>
        {gifts.slice(0, shown).map(e => {
          const who: Payee = e.name === 'put_in' ? payeeFrom(e.data.who as Native[]) : { tag: 'Stellar', address: String(e.topics[0]) }
          const name = names.get(partyKey(who))
          return (
            <li key={e.id}>
              <Avatar name={name} seed={who.address} size={28} on={who} />
              <span>{isMe(who) ? 'You' : name || shortOf(who)}</span>
              <Tx hash={e.txHash}>{usdcExact(big(e.data.amount ?? e.data.value))} USDC</Tx>
            </li>
          )
        })}
      </ul>
      {shown < gifts.length && <button className="more" type="button" onClick={() => setShown(shown + 10)}>Show more</button>}
    </details>
  )
}
