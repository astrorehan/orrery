// The whole treasury in one look: who put money in, what is in the pot, and
// where it goes. Beside each, who may do it.

import { ArrowRight, Coins, Eye, KeyRound, UsersRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import { SlideButton } from '../../lumen/components/Glass.tsx'
import { AccountWindow } from '../../components/AccountWindow.tsx'
import { Avatar } from '../../components/Avatar.tsx'
import { EventRow } from '../../components/EventRow.tsx'
import { Arrow, Side } from '../../components/Flow.tsx'
import { Icon3D } from '../../components/Icon3D.tsx'
import { KeyChanges } from '../../components/KeyChanges.tsx'
import { Loading } from '../../components/Loading.tsx'
import { PaidRow, PayoutRow, payoutHref } from '../../components/PayoutRow.tsx'
import { Pot } from '../../components/Pot.tsx'
import { World } from '../../components/World.tsx'
import { useAccounts } from '../../data/account.ts'
import { useTrips } from '../../data/arriving.ts'
import { infoFor, pocketInfo } from '../../data/config.ts'
import { dashboardHref } from '../../data/personalAgent.ts'
import { toPlan } from '../../data/draft.ts'
import { eventKind } from '../../data/events.ts'
import { shortOf, usdc, usdc6, when } from '../../data/format.ts'
import { describe, news } from '../../data/history.ts'
import { big, partyKey, payeeFrom, type ChainEvent } from '../../data/model.ts'
import { useNames, useWords } from '../../data/names.ts'
import { feeOf, planOf, type Plan } from '../../data/payouts.ts'
import { treasuryHref } from '../../data/route.ts'
import { useVisit, type Visit } from '../../data/visit.ts'
import type { Native } from '../../data/xdr.ts'
import type { Act } from '../Treasury.tsx'

const SHOWN = 4

export function Overview({ onAct }: { onAct: (act: Act) => void }) {
  const visit = useVisit()
  const { id, state, card, givers, others, role, error, events, isMe } = visit
  const names = useNames()
  const words = useWords()
  const coming = useTrips(id).filter(t => !t.in)
  const plan = state && planOf(state)
  const paid = useMemo(() => events.filter(e => e.name === 'paid').reverse(), [events])
  // What people did. Transfers between networks, reports and refusals are on the other pages.
  const latest = useMemo(() => news(events).filter(e =>
    !['receipt', 'report_requested', 'labelled', 'provisional'].includes(e.name) && !['move', 'refusal'].includes(eventKind(e)),
  ).slice(-SHOWN).reverse(), [events])
  const recent = latest.map(e => ({ e, line: describe(e, words) }))
  if (!state || !plan) return <Loading>{error ? 'Stellar testnet is not answering. Trying again…' : 'Reading the treasury from testnet…'}</Loading>

  const paidOut = paid.reduce((sum, e) => sum + big(e.data.amount), 0n)
  const fees = paid.reduce((sum, e) => sum + feeOf(e), 0n)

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
                <li key={partyKey(g.who)}><Avatar name={g.name} seed={g.who.address} size={36} on={g.who} /><b>{g.name || shortOf(g.who)}{isMe(g.who) && <small>You</small>}</b><span className="num">{usdc(g.total)}</span></li>
              ))}
              {(givers.length > SHOWN || others > 0n) && <li className="more-givers"><a href={treasuryHref(id, 'people')}>{givers.length > SHOWN ? `${givers.length - SHOWN} more` : 'Others'}<ArrowRight size={14} aria-hidden="true" /></a></li>}
            </ul>
          ) : <Nothing icon="coins" text={plan.pot > 0n ? 'Nobody has left a name yet' : 'Nobody has put money in yet'} />}
          <div className="side-foot"><SlideButton onActivate={() => onAct('put')}>Put money in</SlideButton></div>
        </Side>

        <Arrow />

        <Pot plan={plan} goal={card?.goal} givers={givers} others={others} paid={paidOut}>
          {/* On a phone the pot comes first, and so does the way to add to it. */}
          <button type="button" className="glass-button lm-rim pot-put" onClick={() => onAct('put')}><Coins size={18} aria-hidden="true" />Put money in</button>
          {state.pockets.length > 1 && (
            <a className="pot-worlds" href={treasuryHref(id, 'networks')}>
              <span aria-hidden="true">{state.pockets.map(p => <World key={p.name} info={infoFor(p.name, p.kind)} size={30} />)}</span>
              On {state.pockets.filter(p => p.kind.tag !== 'Venue').length} networks<ArrowRight size={16} aria-hidden="true" />
            </a>
          )}
        </Pot>

        <Arrow locked />

        <Side title="Payouts" who="The owner approves" icon={<KeyRound size={14} aria-hidden="true" />}>
          {plan.lines.length ? (
            <ul className="payout-list compact">{plan.lines.slice(0, SHOWN - 1).map(line => <PayoutRow key={String(line.o.id)} line={line} />)}</ul>
          ) : paid.length ? (
            <ul className="payout-list compact">{paid.slice(0, SHOWN - 1).map(e => <PaidRow key={e.id} e={e} paid={paid} />)}</ul>
          ) : <Nothing icon="calendar" text="Nothing planned yet" />}
          <div className="side-foot">
            {role === 'owner' && <SlideButton onActivate={() => onAct('plan')}>{toPlan(id)}</SlideButton>}
            {(plan.lines.length > SHOWN - 1 || paidOut > 0n) && <a className="more" href={treasuryHref(id, 'payouts')}>{plan.lines.length > SHOWN - 1 ? `All ${plan.lines.length}` : <span className="num">{usdc(paidOut)} paid{fees > 0n && ` + ${usdc(fees)} for delivery`}</span>}<ArrowRight size={15} aria-hidden="true" /></a>}
          </div>
        </Side>
      </div>

      {state.frozen && state.pockets.length > 1 && <p className="frozen">The owner has stopped transfers between networks. Payouts still work.</p>}
      <a className="more club-agent" href={dashboardHref(id)}><Icon3D name="robot" size={40} />{role === 'owner' ? 'Set up and manage your agent' : 'View agent activity'}<ArrowRight size={15} aria-hidden="true" /></a>
      <KeyChanges />

      {recent.length > 0 && (
        <section className="panel" aria-labelledby="recent-title">
          <div className="panel-head"><h2 id="recent-title">Latest</h2><a className="more" href={treasuryHref(id, 'activity')}>All activity<ArrowRight size={15} aria-hidden="true" /></a></div>
          <ul className="rows events">{recent.map(({ e, line }) => <EventRow key={e.id} e={e} line={line} now={(visit.readAt ?? Date.now()) / 1000} names={names} />)}</ul>
        </section>
      )}
    </>
  )
}

/**
 * Who the visitor is here and what that lets them do, or what the pot has of
 * theirs and for them. Someone whose key exists only in this browser is asked
 * to keep a copy first, once something depends on it: a treasury, or their
 * money.
 */
function RoleLine({ visit: { id, role, me, state, givers, isMe }, plan, paid }: { visit: Visit; plan: Plan; paid: ChainEvent[] }) {
  const { browser, kept } = useAccounts()
  const [account, setAccount] = useState(false)
  const next = plan.lines.find(line => isMe(line.o.payee))
  const mine = paid.map(e => ({ number: String(e.topics[0]), to: payeeFrom(e.data.payee as Native[]), amount: big(e.data.amount) })).filter(p => isMe(p.to))
  const theirs = next ? String(next.o.id) : mine[0]?.number
  const got = mine.reduce((sum, p) => sum + p.amount, 0n)
  const only = !!browser && !kept && [state!.owner, state!.guardian, next?.o.payee.address, ...mine.map(p => p.to.address)].includes(browser)
  const given = givers.filter(g => isMe(g.who)).reduce((sum, g) => sum + g.total, 0n)
  const [who, what] = role === 'owner' ? ['You are the owner.', 'You choose who gets paid, how much and when. Nobody else can.']
    : role === 'guardian' ? ['You are the guardian.', 'You can stop a payout before it is sent.']
    : next ? [`${usdc(next.o.amount)} USDC is planned for you`, `${next.o.due > state!.now ? `on ${when(Number(next.o.due))}` : 'and due now'}. Only the owner can change that.`]
    : got ? [`You were paid ${usdc(got)} USDC.`, 'It went straight to your account.']
    : given ? [`You have put in ${usdc(given)} USDC.`, 'Everyone sees where it goes. Only the owner approves payouts.']
    : ['You are a guest.', 'You can put money in and see where it goes. Only the owner approves payouts.']
  return (
    <>
      <p className="role-line" data-role={role}>
        <span className="role-face">{me && (role !== 'guest' || next || got || given) ? <Avatar seed={role === 'owner' ? state!.owner : me} size={34} /> : role === 'guest' ? <Eye size={18} aria-hidden="true" /> : <KeyRound size={18} aria-hidden="true" />}</span>
        <span><b>{who}</b> {what}</span>
        {only
          ? <button type="button" className="more" onClick={() => setAccount(true)}>Save your key<ArrowRight size={15} aria-hidden="true" /></button>
          : role === 'guest' && theirs ? <a className="more" href={payoutHref(theirs)}>See the payout<ArrowRight size={15} aria-hidden="true" /></a>
          : <a className="more" href={treasuryHref(id, 'people')}>Who can do what<ArrowRight size={15} aria-hidden="true" /></a>}
      </p>
      {account && <AccountWindow onClose={() => setAccount(false)} />}
    </>
  )
}

const Nothing = ({ icon, text }: { icon: 'coins' | 'calendar'; text: string }) => <div className="side-empty"><Icon3D name={icon} size={84} /><p>{text}</p></div>
