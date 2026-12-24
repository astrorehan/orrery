// Who can do what, with the visitor's own part marked; everyone who put money
// in; and, for the owner, what the treasury says about itself.

import { useState, type FormEvent, type ReactNode } from 'react'
import { Check, Eraser, KeyRound, ShieldPlus, X } from 'lucide-react'
import { Avatar } from '../../components/Avatar.tsx'
import { Account } from '../../components/Bits.tsx'
import { Choice, Field, Problem, Submit } from '../../components/Form.tsx'
import { Icon3D, type IconName } from '../../components/Icon3D.tsx'
import { KeyChanges } from '../../components/KeyChanges.tsx'
import { Loading } from '../../components/Loading.tsx'
import { Received } from '../../components/Received.tsx'
import { useAction } from '../../components/useAction.ts'
import { holds, useAccounts } from '../../data/account.ts'
import { HUB, chainLabel } from '../../data/config.ts'
import { ABOUT_MAX, NAME_MAX, bytesIn, describeTreasury, setNotice, takeNameOff, type Card, type Giver } from '../../data/desk.ts'
import { ago, duration, shortOf, usdc, usdcPlain } from '../../data/format.ts'
import { NOTICES, byPasskey, type Notice } from '../../data/guard.ts'
import { dropGuardian } from '../../data/keys.ts'
import { KINDS, KIND_IDS } from '../../data/kinds.ts'
import { partyKey, type HubState } from '../../data/model.ts'
import { refresh } from '../../data/store.ts'
import { useVisit } from '../../data/visit.ts'
import { parseUsdc6 } from '../../data/wallet.ts'
import type { Act } from '../Treasury.tsx'
import '../../styles/people.css'

export function People({ onAct }: { onAct: (act: Act) => void }) {
  const { id, state, card, role, givers, others, error } = useVisit()
  const mine = useAccounts()
  if (!state) return <Loading>{error ? 'Waiting for testnet…' : 'Reading who is who…'}</Loading>
  const networks = state.pockets.length > 1
  return (
    <>
      <div className="roles">
        <Part icon="people" name="Anyone" who="with the link" you={role === 'guest'} can={[
          'See the pot, the plan and every payment', 'Put money in', 'Send a payout the owner approved, once it is due',
          ...(networks ? ['Even out the networks, for a reward if the owner sets one'] : []),
        ]} cannot="Cannot choose who gets paid" />
        <Part icon="passkey" name="Owner" who={<Account address={state.owner} />} you={role === 'owner'} can={[
          'Choose who gets paid, how much and when', 'Cancel a payout before it is sent',
          state.guardian ? 'Change the rules, if the guardian agrees' : 'Change the name and the rules',
        ]}>
          {role === 'guardian' && !state.proposals.some(p => p.change === 'owner') && <button type="button" className="glass-button lm-rim head-action" onClick={() => onAct('owner')}><KeyRound size={17} aria-hidden="true" />They lost the key</button>}
        </Part>
        <Part icon="guardian" name="Guardian" who={state.guardian ? <Account address={state.guardian} /> : 'None named'} you={!!state.guardian && holds(mine, state.guardian)} off={!state.guardian && role !== 'owner'} can={[
          'Stop a payout before it is sent', 'Agree to every change of the rules',
        ]} cannot={state.guardian ? 'Cannot pay anyone' : undefined}>
          {role === 'owner' && (state.guardian
            ? <DropGuardian id={id} state={state} />
            : <button type="button" className="glass-button lm-rim head-action" onClick={() => onAct('guardian')}><ShieldPlus size={17} aria-hidden="true" />Name one</button>)}
        </Part>
      </div>
      <KeyChanges />
      {Number(state.notice) > 0 && <p className="notice-line"><Icon3D name="clock" size={30} />Every payout is on show for at least {duration(Number(state.notice))} before it can go.</p>}

      <section className="panel" aria-labelledby="givers-title">
        <div className="panel-head"><h2 id="givers-title"><Icon3D name="coins" size={34} />Who put money in</h2></div>
        {givers.length ? (
          <ul className="givers wide" data-owner={role === 'owner' || undefined}>
            {givers.map(g => <GiverRow key={partyKey(g.who)} g={g} />)}
            {others > 0n && <li><Avatar seed="others" size={42} /><b>Others</b><span className="num">{usdc(others)}</span></li>}
          </ul>
        ) : <p className="empty">Nobody has left a name yet. Money sent straight to the address counts too, without one.</p>}
      </section>

      {id === HUB.contractId && <Received />}
      {role === 'owner' && card && <Settings key={id} id={id} state={state} card={card} />}
    </>
  )
}

function Part({ icon, name, who, you, can, cannot, off, children }: { icon: IconName; name: string; who: ReactNode; you: boolean; can: string[]; cannot?: string; off?: boolean; children?: ReactNode }) {
  return (
    <section className="part lm-rim" data-you={you || undefined} data-off={off || undefined} aria-label={you ? `${name}, that is you` : name}>
      <Icon3D name={icon} size={92} />
      <h2>{name}{you && <span className="lm-chip lm-chip-paper">You</span>}</h2>
      <p className="part-who">{who}</p>
      <ul>
        {can.map(text => <li key={text}><Check size={15} strokeWidth={3} aria-hidden="true" />{text}</li>)}
        {cannot && <li className="cannot"><X size={15} strokeWidth={3} aria-hidden="true" />{cannot}</li>}
      </ul>
      {children && <div className="part-foot">{children}</div>}
    </section>
  )
}

/** Someone who put money in. The page shows whatever name they chose, so the owner can take it off; the money stays counted. */
function GiverRow({ g }: { g: Giver }) {
  const { id, state, role, isMe } = useVisit()
  const [sure, setSure] = useState(false)
  const action = useAction()
  const off = () => {
    setSure(false)
    void action.run(say => takeNameOff(id, state!.owner, g.who, say)).then(() => refresh(id))
  }
  return (
    <li>
      <Avatar name={g.name} seed={g.who.address} size={42} on={g.who} />
      <b>{g.name || 'No name'}<small>{action.error ?? <>{isMe(g.who) && 'You · '}{g.who.tag === 'Stellar' ? <Account address={g.who.address} /> : <span className="mono">{shortOf(g.who)} on {chainLabel(g.who.domain)}</span>} · {ago(Number(state!.now - g.at))}</>}</small></b>
      <span className="num">{usdc(g.total)}</span>
      {role === 'owner' && !!g.name && (action.busy ? <span className="form-note">{action.busy}</span>
        : sure ? <span className="sure"><button type="button" onClick={off}>Take the name off</button><button type="button" onClick={() => setSure(false)}>Keep</button></span>
        : <button type="button" className="drop" aria-label={`Take the name ${g.name} off`} title="Take the name off" onClick={() => setSure(true)}><Eraser size={16} /></button>)}
    </li>
  )
}

/** The owner alone can let the guardian go, but not at once: until then they can still stop a payout. */
function DropGuardian({ id, state }: { id: string; state: HubState }) {
  const [sure, setSure] = useState(false)
  const action = useAction()
  if (state.proposals.some(p => p.change === 'guardian')) return null
  return (
    <>
      {action.busy ? <span className="form-note">{action.busy}</span> : sure ? (
        <span className="sure">
          <button type="button" onClick={() => { setSure(false); void action.run(say => dropGuardian(id, state.owner, say)).then(() => refresh(id)) }}>Remove in {duration(Number(state.recovery))}</button>
          <button type="button" onClick={() => setSure(false)}>Keep</button>
        </span>
      ) : <button type="button" className="more" onClick={() => setSure(true)}>Remove</button>}
      <Problem>{action.error}</Problem>
    </>
  )
}

function Settings({ id, state, card }: { id: string; state: HubState; card: Card }) {
  const [name, setName] = useState(card.name)
  const [about, setAbout] = useState(card.about)
  const [kind, setKind] = useState(card.kind)
  const [goal, setGoal] = useState(card.goal ? usdcPlain(card.goal) : '')
  const save = useAction()
  const wait = useAction()
  const units = goal.trim() ? parseUsdc6(goal) : 0n
  const next: Card = { ...card, name: name.trim(), about: about.trim(), kind, goal: (units ?? 0n) * 10n }
  const same = next.name === card.name && next.about === card.about && next.kind === card.kind && next.goal === card.goal
  const problem = !next.name ? 'It needs a name' : bytesIn(next.name) > NAME_MAX ? 'That name is too long' : undefined
  const current = String(state.notice) as Notice

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (problem || same || units === undefined || bytesIn(next.about) > ABOUT_MAX) return
    void save.run(onStage => describeTreasury(id, state.owner, next, onStage)).then(() => refresh(id))
  }
  return (
    <section className="panel" aria-labelledby="settings-title">
      <div className="panel-head"><h2 id="settings-title"><Icon3D name="mandate" size={34} />Yours to set</h2></div>
      <div className="settings">
        <form className="form" onSubmit={submit}>
          <Field label="Name" value={name} onChange={e => setName(e.target.value)} problem={problem} />
          <Field label="What it is for" value={about} onChange={e => setAbout(e.target.value)} problem={bytesIn(next.about) > ABOUT_MAX ? 'Too long' : undefined} />
          <Choice label="Kind" value={kind} onPick={setKind} options={KIND_IDS.map(k => ({ id: k, name: KINDS[k].name }))} />
          <Field label="Goal" note="Optional" unit="USDC" inputMode="decimal" value={goal} onChange={e => setGoal(e.target.value)} placeholder="0.00" problem={units === undefined ? 'An amount, or nothing' : undefined} />
          <div className="form-foot"><Submit icon={Check} busy={save.busy} disabled={same || !!problem || units === undefined}>Save</Submit></div>
          <Problem>{save.error}</Problem>
        </form>
        {/* With a guardian, both keys must sign a change of notice: that is done from the command line. */}
        {!state.guardian && (
          <div className="form">
            <Choice label="How long everyone sees a payout before it can go" value={current} onPick={seconds => void wait.run(onStage => setNotice(id, state.owner, BigInt(seconds), onStage)).then(() => refresh(id))}
              options={(Object.keys(NOTICES) as Notice[]).filter(k => k !== '0' || current === '0' || !byPasskey(state.owner)).map(k => ({ id: k, name: NOTICES[k] }))} />
            <p className="form-note">{wait.busy ?? 'Notice gives your group time to speak up. It also rules out “Send now”.'}</p>
            <Problem>{wait.error}</Problem>
          </div>
        )}
      </div>
    </section>
  )
}
