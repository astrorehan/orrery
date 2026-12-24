// Handing out a key: the owner names a guardian, or the guardian names a new
// owner. One window for its three steps: asking (a link to send), agreeing
// (a link to send back), and finishing it.

import { useState, type FormEvent } from 'react'
import { Clock3, KeyRound, Lock, ScrollText, ShieldCheck, type LucideIcon } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { Avatar } from './Avatar.tsx'
import { Account, Tx } from './Bits.tsx'
import { Choice, Problem, Submit } from './Form.tsx'
import { Icon3D } from './Icon3D.tsx'
import { PassOn } from './PassOn.tsx'
import { Qr } from './Qr.tsx'
import { Route } from './Route.tsx'
import { linkTo } from './ShareWindow.tsx'
import { useAction } from './useAction.ts'
import { activeOf, holds, useAccounts, type Accounts } from '../data/account.ts'
import { unpackAgreement, type Agreement } from '../data/agreement.ts'
import { duration, short } from '../data/format.ts'
import { LACK, NOTICES, byPasskey, isWait, lackOf, recoveryFor, type Notice } from '../data/guard.ts'
import { agreeTo, nameKey, type Key } from '../data/keys.ts'
import type { HubState } from '../data/model.ts'
import { canSign } from '../data/signer.ts'
import { refresh } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'

/** Notices to choose from: without one a guardian has no time to stop anything. */
const WAITS = (Object.keys(NOTICES) as Notice[]).filter(k => k !== '0').map(k => ({ id: k, name: NOTICES[k] }))
const TITLE = { guardian: 'Name a guardian', owner: 'Name a new owner' }

type Step = { at: 'ask' } | { at: 'agree' } | { at: 'finish'; agreement: Agreement; by: string } | { at: 'no'; why: string }

/** What this visitor has to do here, from the link they came with and the key they hold. */
function stepFor(be: Key, link: URLSearchParams, state: HubState, mine: Accounts): Step {
  const by = be === 'guardian' ? state.owner : state.guardian
  const lack = lackOf(state, address => holds(mine, address))
  /** Its guardian stays, and agrees to a wait. */
  const again = be === 'guardian' && state.guardian && state.notice === 0n
  if (be === 'guardian' && state.guardian && !again) return { at: 'no', why: lack ? LACK[lack] : 'It has a guardian already.' }
  if (!by) return { at: 'no', why: 'Only a guardian can name a new owner, and it has none.' }
  if (be === 'owner' && holds(mine, state.owner)) return { at: 'no', why: 'You are the owner already.' }
  const agreed = link.get('agreed')
  if (agreed === null) {
    if (holds(mine, by)) return { at: 'ask' }
    if (again && activeOf(mine) !== state.guardian) return { at: 'no', why: 'Only its guardian can agree to this. Open the link where you hold that key.' }
    return { at: 'agree' }
  }
  const agreement = unpackAgreement(agreed)
  if (!agreement) return { at: 'no', why: 'Part of that link is missing. Copy all of it, or ask for it again.' }
  if (be === 'guardian' && !isWait(agreement.notice)) return { at: 'no', why: 'That link gives the guardian no time to stop a payout. Ask them for a new one.' }
  if (again && agreement.who !== state.guardian) return { at: 'no', why: 'That is not from its guardian. Remove the guardian first, to name another.' }
  if (be === 'guardian' && byPasskey(state.owner) && holds(mine, agreement.who)) return { at: 'no', why: 'That key is in this browser too, so whoever takes it has both. Ask someone with a key of their own.' }
  return holds(mine, by) ? { at: 'finish', agreement, by } : { at: 'no', why: `This link is for the ${be === 'guardian' ? 'owner' : 'guardian'}. Open it where you hold that key.` }
}

export function KeyWindow({ be, link, state, onClose }: { be: Key; link: URLSearchParams; state: HubState; onClose: () => void }) {
  const { card } = useVisit()
  const mine = useAccounts()
  // Settled as it opens: agreeing makes an account, and finishing changes the keys.
  const [step] = useState(() => stepFor(be, link, state, mine))
  const name = card?.name ?? 'this treasury'
  return (
    <GlassWindow title={step.at === 'agree' ? be === 'guardian' ? `Be the guardian of ${name}?` : `Become the owner of ${name}?` : TITLE[be]} onClose={onClose}>
      {step.at === 'ask' ? <Ask be={be} state={state} />
        : step.at === 'agree' ? <Agree be={be} notice={isWait(Number(link.get('notice'))) ? Number(link.get('notice')) : 86_400} state={state} />
        : step.at === 'finish' ? <Finish be={be} {...step} state={state} onClose={onClose} />
        : <div className="done"><Icon3D name="guardian" size={104} /><p>{step.why}</p></div>}
    </GlassWindow>
  )
}

/** A link to send, and what to say with it. */
function LinkCard({ title, link }: { title: string; link: string }) {
  return (
    <div className="address-card">
      <Qr text={link} label="QR code of the link" />
      <div><b>{title}</b><code>{link}</code><PassOn link={link} name="link" copy="Copy link" /></div>
    </div>
  )
}

function Ask({ be, state }: { be: Key; state: HubState }) {
  const { id } = useVisit()
  const now = String(state.notice) as Notice
  const [notice, setNotice] = useState<Notice>(WAITS.some(w => w.id === now) ? now : '86400')
  return (
    <div className="form">
      {be === 'guardian' && byPasskey(state.owner) && <p className="form-note">{state.guardian ? LACK.notice : 'A passkey owns this treasury, so this site approves no payout before it has a guardian. That is a rule of this site: the contract itself does not ask for one.'}</p>}
      {be === 'guardian' && <Choice label="Every payout waits first, so there is time to stop it" value={notice} onPick={setNotice} options={WAITS} />}
      <LinkCard title={be === 'guardian' ? state.guardian ? 'Send this to your guardian' : 'Send this to someone you trust' : 'Send this to whoever takes over'} link={`${linkTo(id, 'people')}?be=${be}${be === 'guardian' ? `&notice=${notice}` : ''}`} />
      <p className="form-note">They agree in their own browser and send you a link back. Nothing changes before you open that one.</p>
      {be === 'guardian' && !state.guardian && <p className="form-note">Set up other networks first: with a guardian, this site cannot add or change them yet.</p>}
    </div>
  )
}

const MAY: Record<Key, (wait: number) => [LucideIcon, string][]> = {
  guardian: notice => [
    [ShieldCheck, `Stop a payout: each one waits ${duration(notice)} first`],
    [ScrollText, 'Agree to every change of the rules, or not'],
    [KeyRound, 'Name a new owner, if this one loses the key'],
  ],
  owner: wait => [
    [KeyRound, 'Choose who gets paid, how much and when'],
    [ScrollText, 'Change the rules, if the guardian agrees'],
    [Clock3, `From ${duration(wait)} after this is proposed, unless the present owner objects`],
  ],
}

function Agree({ be, notice, state }: { be: Key; notice: number; state: HubState }) {
  const { id, me } = useVisit()
  const [agreed, setAgreed] = useState<string>()
  const action = useAction()
  if (agreed) {
    return (
      <div className="form" aria-live="polite">
        <LinkCard title={`Send this back to the ${be === 'guardian' ? 'owner' : 'guardian'}`} link={`${linkTo(id, 'people')}?be=${be}&agreed=${agreed}`} />
        <p className="form-note">It counts once they open it and sign too. The link is good for a week.</p>
      </div>
    )
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void action.run(async say => setAgreed(await agreeTo(id, be, notice, state, say)))
  }
  return (
    <form className="form" onSubmit={submit}>
      <ul className="can">
        {MAY[be](be === 'guardian' ? notice : Number(state.recovery)).map(([Icon, text]) => <li key={text}><Icon size={18} aria-hidden="true" />{text}</li>)}
        {be === 'guardian' && <li className="cannot"><Lock size={18} aria-hidden="true" />Not pay anyone: only the owner can</li>}
      </ul>
      <div className="form-foot">
        <Submit icon={be === 'guardian' ? ShieldCheck : KeyRound} busy={action.busy} disabled={!canSign}>I agree</Submit>
        <p className="form-note">{me ? `As ${short(me, 4, 4)}.` : 'With a test account made in this browser.'} It costs nothing.</p>
      </div>
      <Problem>{action.error}</Problem>
    </form>
  )
}

function Finish({ be, agreement, by, state, onClose }: { be: Key; agreement: Agreement; by: string; state: HubState; onClose: () => void }) {
  const { id } = useVisit()
  const [hash, setHash] = useState<string>()
  const action = useAction()
  const who = short(agreement.who, 4, 4)
  const wait = Number(state.recovery)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void action.run(async say => {
      setHash((await nameKey(id, be, by, agreement, state, say)).hash)
      refresh(id)
    })
  }
  return (
    <form className="done" onSubmit={submit}>
      <Route coin="key" state={hash ? 'done' : action.busy ? 'busy' : 'idle'} label={hash ? 'Done' : 'Two keys, two people'} from={<Avatar seed={agreement.who} size={92} />} to={<Icon3D name={be === 'guardian' ? 'guardian' : 'passkey'} size={92} />} />
      {hash ? (
        <>
          <h3>{be === 'guardian' ? `${who} is the guardian.` : `${who} takes over in ${duration(wait)}.`}</h3>
          <p>{be === 'guardian' ? `Every payout now waits ${duration(agreement.notice)}, and they can stop it.` : 'Unless the present owner objects before then.'} <Tx hash={hash}>Transaction</Tx></p>
          <div className="form-foot"><button type="button" className="glass-button lm-rim" onClick={onClose}>Done</button></div>
        </>
      ) : (
        <>
          <h3>They agree.</h3>
          <p><Account address={agreement.who} /> {be === 'guardian' ? `can then stop a payout, and every payout waits ${duration(agreement.notice)}. The rules change only if you both sign, and to remove them alone you wait ${duration(Number(recoveryFor(state)))}.` : `becomes the owner in ${duration(wait)}, unless the present one objects.`}</p>
          <div className="form-foot"><Submit icon={be === 'guardian' ? ShieldCheck : KeyRound} busy={action.busy} disabled={!canSign}>{be === 'guardian' ? 'Name them guardian' : 'Propose them'}</Submit></div>
          <Problem>{action.error}</Problem>
        </>
      )}
    </form>
  )
}
