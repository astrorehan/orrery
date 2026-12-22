// The whole treasury in one look: who put money in, what is in the pot, and
// where it goes. Beside each, who may do it.

import { ArrowRight, Eye, KeyRound, Lock, UsersRound } from 'lucide-react'
import { useMemo } from 'react'
import { SlideButton } from '../../lumen/components/Glass.tsx'
import { Account, Tx } from '../../components/Bits.tsx'
import { Avatar } from '../../components/Avatar.tsx'
import { EventRow } from '../../components/EventRow.tsx'
import { Arrow, Side } from '../../components/Flow.tsx'
import { Icon3D } from '../../components/Icon3D.tsx'
import { PayoutRow } from '../../components/PayoutRow.tsx'
import { Pot } from '../../components/Pot.tsx'
import { World } from '../../components/World.tsx'
import { useTrips } from '../../data/arriving.ts'
import { infoFor, pocketInfo } from '../../data/config.ts'
import { clockUtc, short, usdc, usdc6, when } from '../../data/format.ts'
import { describe, news, settledAtOnce } from '../../data/history.ts'
import { big, payeeFrom, type ChainEvent } from '../../data/model.ts'
import { useNames } from '../../data/names.ts'
import { planOf, type Plan } from '../../data/payouts.ts'
import { treasuryHref } from '../../data/route.ts'
import { useVisit, type Visit } from '../../data/visit.ts'
import type { Native } from '../../data/xdr.ts'
import type { Act } from '../Treasury.tsx'

const SHOWN = 4

export function Overview({ onAct }: { onAct: (act: Act) => void }) {
  const visit = useVisit()
  const { id, state, card, givers, others, role, error, events, labels, isMe } = visit
  const names = useNames()
  const coming = useTrips(id).filter(t => !t.in)
  const plan = state && planOf(state)
  const paid = useMemo(() => events.filter(e => e.name === 'paid').reverse(), [events])
  const recent = useMemo(() => {
    const atOnce = settledAtOnce(events)
    // What people did. Transfers between networks, reports and refusals are on the other pages.
    return news(events).filter(e => !['receipt', 'report_requested', 'labelled', 'provisional'].includes(e.name)).map(e => ({ e, line: describe(e, atOnce, labels) }))
      .filter(({ line }) => line.kind !== 'move' && line.kind !== 'refusal').slice(-SHOWN).reverse()
  }, [events, labels])
  if (!state || !plan) return <p className="empty">{error ? 'Stellar testnet is not answering. Trying again…' : 'Reading the treasury from testnet…'}</p>

  const paidOut = paid.reduce((sum, e) => sum + big(e.data.amount), 0n)

  return (
    <>
      <RoleLine visit={visit} plan={plan} paid={paid} />
      <div className="flow">
        <Side title="Put in" who="Anyone" icon={<UsersRound size={14} aria-hidden="true" />}>
          {givers.length || coming.length ? (
            <ul className="givers">
              {coming.map(t => (
                <li key={t.tx} className="coming" title={t.now}><World info={pocketInfo(t.from)} size={36} /><b>{t.name || 'You'}<small>On its way from {pocketInfo(t.from).short}</small></b><span className="num">{usdc6(BigInt(t.amount6))}</span></li>
              ))}
              {givers.slice(0, SHOWN).map(g => (
                <li key={g.who.address}><Avatar name={g.name} seed={g.who.address} size={36} on={g.who} /><b>{g.name || short(g.who.address, 4, 4)}{isMe(g.who) && <small>You</small>}</b><span className="num">{usdc(g.total)}</span></li>
              ))}
              {(givers.length > SHOWN || others > 0n) && <li className="more-givers"><a href={treasuryHref(id, 'people')}>{givers.length > SHOWN ? `${givers.length - SHOWN} more` : 'Others'}<ArrowRight size={14} aria-hidden="true" /></a></li>}
            </ul>
          ) : <Nothing icon="coins" text={plan.pot > 0n ? 'Nobody has left a name yet' : 'Nobody has put money in yet'} />}
          <div className="side-foot"><SlideButton onActivate={() => onAct('put')}>Put money in</SlideButton></div>
        </Side>

        <Arrow />

        <Pot plan={plan} goal={card?.goal} givers={givers} others={others}>
          {state.pockets.length > 1 && (
            <a className="pot-worlds" href={treasuryHref(id, 'networks')}>
              <span aria-hidden="true">{state.pockets.map(p => <World key={p.name} info={infoFor(p.name, p.kind)} size={30} />)}</span>
              On {state.pockets.filter(p => p.kind.tag !== 'Venue').length} networks<ArrowRight size={16} aria-hidden="true" />
            </a>
          )}
        </Pot>

        <Arrow locked />

        <Side title="Payouts" who="Only the owner" icon={<KeyRound size={14} aria-hidden="true" />}>
          {plan.lines.length ? (
            <ul className="payout-list compact">{plan.lines.slice(0, SHOWN - 1).map(line => <PayoutRow key={String(line.o.id)} line={line} />)}</ul>
          ) : paid.length ? (
            <ul className="givers">
              {paid.slice(0, SHOWN).map(e => {
                const [, body] = (e.data.payee as unknown as [string, unknown]) ?? []
                const label = labels[String(e.topics[0])] || `Payout ${String(e.topics[0])}`
                return <li key={e.id}><Avatar name={label} seed={String(body)} size={36} /><b>{label}<small><Tx hash={e.txHash}>paid {when(Date.parse(e.closedAt) / 1000)}</Tx></small></b><span className="num">{usdc(big(e.data.amount))}</span></li>
              })}
            </ul>
          ) : <Nothing icon="calendar" text="Nothing planned yet" />}
          <div className="side-foot">
            {role === 'owner'
              ? <SlideButton onActivate={() => onAct('plan')}>Plan a payout</SlideButton>
              : role === 'guest' && <p className="locked"><Lock size={15} aria-hidden="true" />View only</p>}
            {(plan.lines.length > SHOWN - 1 || paidOut > 0n) && <a className="more" href={treasuryHref(id, 'payouts')}>{plan.lines.length > SHOWN - 1 ? `All ${plan.lines.length}` : <span className="num">{usdc(paidOut)} paid</span>}<ArrowRight size={15} aria-hidden="true" /></a>}
          </div>
        </Side>
      </div>

      {state.frozen && state.pockets.length > 1 && <p className="frozen">The owner has stopped transfers between networks. Payouts still work.</p>}
      {state.proposals.map(k => (
        <p key={k.change} className="frozen key-change">
          <Icon3D name="guardian" size={28} />
          <span>
            <b>{k.change === 'owner' ? 'The guardian proposes a new owner' : k.key ? 'The owner proposes a new guardian' : 'The owner proposes to remove the guardian'}</b>
            {k.key && <> · <Account address={k.key} /></>}
            {' · '}{k.at <= state.now ? 'anyone may apply it now' : `applies ${clockUtc(Number(k.at))}`}
            {k.change === 'owner' && k.at > state.now && ' unless the owner withdraws it'}
          </span>
        </p>
      ))}

      {recent.length > 0 && (
        <section className="panel" aria-labelledby="recent-title">
          <div className="panel-head"><h2 id="recent-title">Latest</h2><a className="more" href={treasuryHref(id, 'activity')}>All activity<ArrowRight size={15} aria-hidden="true" /></a></div>
          <ul className="rows events">{recent.map(({ e, line }) => <EventRow key={e.id} e={e} line={line} now={(visit.readAt ?? Date.now()) / 1000} names={names} />)}</ul>
        </section>
      )}
    </>
  )
}

/** Who the visitor is here and what that lets them do, or what the pot has of theirs and for them. */
function RoleLine({ visit: { id, role, me, state, givers, isMe }, plan, paid }: { visit: Visit; plan: Plan; paid: ChainEvent[] }) {
  const next = plan.lines.find(line => isMe(line.o.payee))
  const got = paid.filter(e => isMe(payeeFrom(e.data.payee as Native[]))).reduce((sum, e) => sum + big(e.data.amount), 0n)
  const given = givers.filter(g => isMe(g.who)).reduce((sum, g) => sum + g.total, 0n)
  const [who, what] = role === 'owner' ? ['You are the owner.', 'You choose who gets paid, how much and when. Nobody else can.']
    : role === 'guardian' ? ['You are the guardian.', 'You can stop a payout before it is sent.']
    : next ? [`${usdc(next.o.amount)} USDC is planned for you`, `${next.o.due > state!.now ? `on ${when(Number(next.o.due))}` : 'and due now'}. Only the owner can change that.`]
    : got ? [`You were paid ${usdc(got)} USDC.`, 'It went straight to your account.']
    : given ? [`You have put in ${usdc(given)} USDC.`, 'Everyone sees where it goes. Only the owner can send it out.']
    : ['You are a guest.', 'You can put money in and follow it. Only the owner can send it out.']
  return (
    <p className="role-line" data-role={role}>
      <span className="role-face">{me && (role !== 'guest' || next || got || given) ? <Avatar seed={me} size={34} /> : role === 'guest' ? <Eye size={18} aria-hidden="true" /> : <KeyRound size={18} aria-hidden="true" />}</span>
      <span><b>{who}</b> {what}</span>
      <a className="more" href={treasuryHref(id, 'people')}>Who can do what<ArrowRight size={15} aria-hidden="true" /></a>
    </p>
  )
}

const Nothing = ({ icon, text }: { icon: 'coins' | 'calendar'; text: string }) => <div className="side-empty"><Icon3D name={icon} size={84} /><p>{text}</p></div>
