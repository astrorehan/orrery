// Owning treasuries with a LetMeIn account: opening one, getting back in on a
// new phone, and the alarm when another phone asks for it. In the account
// window, and the alarm on every page of the app.

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Fingerprint, FlaskConical, LogIn } from 'lucide-react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Avatar } from './Avatar.tsx'
import { Account, External } from './Bits.tsx'
import { Choice, Field, Problem, Submit } from './Form.tsx'
import { Icon3D } from './Icon3D.tsx'
import { useAction, type Action } from './useAction.ts'
import { keepLetMeIn, letmeinKey, useAccounts } from '../data/account.ts'
import { duration } from '../data/format.ts'
import { isName, notYet, type LetMeInKey } from '../data/letmein.ts'
import type { Spare, Standing } from '../data/letmein-key.ts'
import '../styles/letmein.css'

const key = () => import('../data/letmein-key.ts')

/** How the account stands, asked again every so often while someone looks. `why` says what kept the last look from an answer. */
function useStanding(kept: LetMeInKey | undefined, seconds: number, again: unknown): { now?: Standing; why?: string } {
  const [standing, setStanding] = useState<{ of: string; now?: Standing; why?: string }>()
  const of = kept && `${kept.home.account}/${kept.rule ?? 'asking'}`
  useEffect(() => {
    if (!of) return
    let here = true
    const look = () => void key().then(m => { const now = letmeinKey(); return now && m.standing(now) }).then(now => { if (here && now) setStanding({ of, now }) },
      (error: Error) => { if (here) setStanding(last => ({ of, now: last?.of === of ? last.now : undefined, why: error.message })) })
    look()
    const timer = window.setInterval(look, seconds * 1000)
    return () => { here = false; window.clearInterval(timer) }
  }, [of, seconds, again])
  return standing && standing.of === of ? standing : {}
}

export function LetMeIn() {
  // The accounts change whenever what is kept does.
  useAccounts()
  const kept = letmeinKey()
  const action = useAction()
  return (
    <section className="letmein" aria-labelledby="letmein-title">
      {!kept ? <Outside action={action} /> : kept.rule === undefined ? <Asking kept={kept} action={action} /> : <Inside kept={kept} action={action} />}
      <Problem>{action.error}</Problem>
    </section>
  )
}

/** What the chosen spare key means, before anyone uses it. */
const about = (spare: Spare, lost: boolean) => spare === 'practice'
  ? 'For trying things out: anyone who knows the name can ask for the account, and your phone has a minute to say no.'
  : lost ? 'Asking writes your Google account’s number on Stellar, where anyone can read it for good. The old phone then has seven days to say no.'
  : 'Google tells this page your account’s number, not your name or email. Only a hash of it goes on Stellar, until the day you need the spare key.'

/** Google's window opens only from a click, so the job that needs it waits here for one. */
function useGoogle() {
  const [ready, setReady] = useState<{ go: (signal: AbortSignal) => void }>()
  const [open, setOpen] = useState<AbortController>()
  const latest = useRef<AbortController>(undefined)
  useEffect(() => () => latest.current?.abort(new Error('Closed before Google answered.')), [])
  const begin = () => {
    const controller = latest.current = new AbortController()
    setOpen(controller)
    return controller.signal
  }
  return {
    /** Shows the button, and goes on once it is pressed. */
    click: () => new Promise<AbortSignal>(go => setReady({ go })),
    waiting: !!ready,
    press: () => { ready?.go(begin()); setReady(undefined) },
    begin,
    open: !!open,
    end: () => { setOpen(undefined); setReady(undefined) },
    /** Nobody tells a page that somebody closed Google's window. */
    cancel: () => open?.abort(new Error('Google’s window was closed.')),
  }
}

function Outside({ action }: { action: Action }) {
  const [lost, setLost] = useState(false)
  const [spare, setSpare] = useState<Spare>('google')
  /** Google's number for the visitor. It is kept nowhere but here. */
  const [owner, setOwner] = useState<string>()
  const [name, setName] = useState('')
  const google = useGoogle()
  // A passkey has to follow the click, and not a download.
  useEffect(() => { void key().catch(() => {}) }, [])
  const ready = isName(name)
  /** Opening takes two clicks with Google: the browser wants one for Google's window, and one for the passkey. */
  const signIn = spare === 'google' && !lost && !owner
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    void action.run(async say => {
      say(signIn ? 'Waiting for Google' : 'One moment')
      const m = await key()
      if (signIn) { setOwner(await m.googleOwner(google.begin())) }
      else if (lost) await m.askFor(name, spare, say, google.click)
      else await m.openAccount(name, spare === 'google' ? owner : undefined, say)
    }).then(google.end)
  }
  return (
    <form className="form" onSubmit={submit}>
      <div className="letmein-head"><Fingerprint size={22} aria-hidden="true" /><div><b id="letmein-title">Own treasuries with a passkey</b><small>Lose the phone, and a login gets you back in</small></div></div>
      <Field label={lost ? 'Name of the account' : 'A name for it'} note="Only for getting back in. Treasuries never show it" value={name} placeholder="ada" spellCheck={false} maxLength={20}
        onChange={e => { setName(e.target.value.toLowerCase().trim()); action.clear() }} disabled={!!action.busy}
        problem={name && !ready ? '3 to 20 letters and numbers, with single dashes between them' : undefined} />
      <Choice label="Spare key" value={spare} onPick={pick => { if (!action.busy) { setSpare(pick); action.clear() } }} options={[{ id: 'google', name: 'My Google login', icon: LogIn }, { id: 'practice', name: 'A practice login', icon: FlaskConical }]} />
      <p className="form-note">{about(spare, lost)}</p>
      {spare === 'google' && notYet(lost) && <p className="form-note"><b>{notYet(lost)}</b></p>}
      <div className="form-foot">
        {google.waiting
          ? <button type="button" className="glass-button lm-rim head-action" autoFocus onClick={google.press}><LogIn size={17} aria-hidden="true" />Ask with Google</button>
          : <Submit icon={signIn ? LogIn : Fingerprint} busy={action.busy} disabled={!ready}>{lost ? 'Ask for it' : signIn ? 'Sign in with Google' : 'Make the passkey'}</Submit>}
        {google.open && <button type="button" className="more" onClick={google.cancel}>I closed Google’s window</button>}
        {!action.busy && <button type="button" className="more" onClick={() => setLost(!lost)}>{lost ? 'Open a new one' : 'I lost my phone'}</button>}
        {!action.busy && <button type="button" className="more" onClick={() => void action.run(async say => { say('passkey'); await (await key()).comeBack() })}>I have its passkey</button>}
      </div>
      <p className="form-note"><External href="https://useletmein.xyz">LetMeIn</External> is a separate project. Its account is a contract that your passkey opens.</p>
    </form>
  )
}

const OVER = {
  refused: 'The owner’s phone said no.',
  overtaken: 'Another phone got in first.',
  withdrawn: 'The request was taken back.',
  late: 'The request ran out: it had seven days.',
}

function Asking({ kept, action }: { kept: LetMeInKey; action: Action }) {
  const request = useStanding(kept, 4, action.busy).now?.request
  const over = request && request.state in OVER ? OVER[request.state as keyof typeof OVER] : undefined
  return (
    <div className="form">
      <div className="account-card">
        <Avatar seed={kept.home.account} size={62} />
        <div><b id="letmein-title">Asked for {kept.home.name}</b><span className="account-line" aria-live="polite">
          {over ?? (!request ? 'Looking…' : request.state === 'waiting' ? `Its other phone can say no for ${duration(Math.max(5, request.seconds))} more` : 'The wait is over')}
        </span></div>
      </div>
      <div className="form-foot">
        {over
          ? <button type="button" className="glass-button lm-rim head-action" onClick={() => keepLetMeIn(undefined)}>All right</button>
          : <button type="button" className="glass-button lm-rim head-action" disabled={!!action.busy || request?.state !== 'ready' && request?.state !== 'in'} onClick={() => void action.run(async say => { say('Coming in'); await (await key()).comeIn() })}>{action.busy ?? 'Come in'}</button>}
      </div>
    </div>
  )
}

function Inside({ kept, action }: { kept: LetMeInKey; action: Action }) {
  const { now, why } = useStanding(kept, 10, action.busy)
  const more = [...now?.others ?? [], ...now?.strange ?? []]
  return (
    <div className="form">
      <div className="account-card">
        <Avatar seed={kept.home.account} size={62} />
        <div>
          <b id="letmein-title">LetMeIn account {kept.home.name}</b>
          <span className="account-line"><Account address={kept.home.account} /><CopyButton value={kept.home.account} name="address" /></span>
        </div>
      </div>
      {now?.out ? <p className="form-problem" role="alert">Another phone took this one out of the account. It can do nothing here now.</p>
        : !!more.length && (
          <div className="account-key">
            <p><b>{now!.strange.length ? 'Something LetMeIn did not add can use this account too.' : more.length === 1 ? 'Another phone is in this account too.' : `${more.length} other phones are in this account too.`}</b> If that is not you, or that phone is lost, take it out.</p>
            <div className="form-foot"><button type="button" className="glass-button lm-rim head-action" disabled={!!action.busy} onClick={() => void action.run(async say => { say('passkey'); await (await key()).takeOut(more) })}>{action.busy ?? 'Take it out'}</button></div>
          </div>
        )}
      {why && <p className="form-problem" role="status">Could not check who can use this account: {why}</p>}
      <p className="form-note"><b>Look in here at least every few days.</b> If another phone asks for the account, the alarm shows only while this site is open in this browser. Nothing is sent to you, and Stellar’s nodes forget a request after about a week.</p>
      <p className="form-note">It can own treasuries. The account above pays the fees, and has no say in them. This passkey works only on this site.</p>
      <div className="form-foot"><button type="button" className="more" onClick={() => keepLetMeIn(undefined)}>Forget it in this browser</button></div>
    </div>
  )
}

/** Someone asked for the visitor's account with its spare key. Saying no in time is what keeps a thief out. */
export function LetMeInAlarm() {
  const { letmein } = useAccounts()
  const action = useAction()
  const { now } = useStanding(letmein ? letmeinKey() : undefined, 20, action.busy)
  if (!now?.asking) return null
  return (
    <p className="letmein-alarm" role="alert">
      <Icon3D name="passkey" size={28} />
      <span><b>Another phone asked for your LetMeIn account</b>{' · '}{action.error ?? action.busy ?? 'it gets in, and owns your treasuries, unless you say no'}</span>
      {!action.busy && <span className="sure"><button type="button" onClick={() => void action.run(async say => { say('passkey'); await (await key()).refuse() })}>It was not me</button></span>}
    </p>
  )
}
