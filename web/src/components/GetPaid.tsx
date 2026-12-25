// The link somebody was sent about their payout. First it asks where the
// money should go: they need no wallet, since a passkey or an account made here
// will do, and what they get is one line to send back, which the owner pastes into the plan
// (answers in payouts.ts). From then on it shows them what became of it.

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Fingerprint, Reply as ReplyIcon } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { Avatar } from './Avatar.tsx'
import { Choice, Field, Problem, Submit } from './Form.tsx'
import { LetMeIn } from './LetMeIn.tsx'
import { PassOn } from './PassOn.tsx'
import { Picker } from './Picker.tsx'
import { Receipt } from './Receipt.tsx'
import { World } from './World.tsx'
import { useAction } from './useAction.ts'
import { useAccounts } from '../data/account.ts'
import { SPOKES, networkOf } from '../data/config.ts'
import { keepReply, replyTo, type Reply } from '../data/draft.ts'
import { short } from '../data/format.ts'
import { partyKey, type Payee } from '../data/model.ts'
import { EVM, answer, payoutsNamed, planOf } from '../data/payouts.ts'
import { allowUsdc, canSign, usdcOf } from '../data/signer.ts'
import { useVisit } from '../data/visit.ts'
import { isStrkey } from '../data/xdr.ts'

const NETWORKS = SPOKES.map(s => ({ id: s.name, label: s.short, title: s.label, picture: <World info={s} size={50} /> }))
/** How long the history may take before the form is shown without it: longer for someone who may have been here. */
const PATIENCE_MS = { back: 8000, first: 2500 }

const isReply = (p: Payee, r?: Reply) => !!r && (p.tag === 'Stellar' ? p.address === r.to : networkOf(p.domain)?.name === r.on && p.address.slice(-40).toLowerCase() === r.to.slice(-40).toLowerCase())

/** `label` is what the payout is for, as the owner wrote it; `after` is the newest payout there was when they asked. */
export function GetPaid({ label, after, onClose }: { label: string; after: bigint; onClose: () => void }) {
  const { id, card, state, events, history, labels, me, isMe } = useVisit('history')
  const { letmein } = useAccounts()
  const [reply, setReply] = useState(() => replyTo(id, label))
  /** The form is wanted, whatever is known already. */
  const [form, setForm] = useState(false)
  const [late, setLate] = useState(false)
  const [patience] = useState(reply || me ? PATIENCE_MS.back : PATIENCE_MS.first)
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), patience)
    return () => window.clearTimeout(timer)
  }, [patience])
  const payouts = useMemo(() => (state ? payoutsNamed(label, labels, planOf(state).lines, events, after) : []), [state, label, labels, events, after])
  const own = payouts.find(p => isMe(p.payee) || isReply(p.payee, reply))
  // When only one payee has been paid by that name, the link is about them, whoever opens it.
  const lone = !!label && payouts.every(p => partyKey(p.payee) === partyKey(payouts[0].payee))
  const found = own ?? (lone ? payouts[0] : undefined)
  const title = `Get paid by ${card?.name ?? 'this treasury'}`

  if (found && !form) {
    return (
      <GlassWindow title={`A payout from ${card?.name ?? 'this treasury'}`} onClose={onClose}>
        <div className="form">
          <Receipt payout={found} name={label} mine={!!own && isMe(own.payee)} />
          {letmein && found.payee.address === letmein && found.paid.length > 0 && <p className="form-note">It is in your LetMeIn account. To send it on, open “You”.</p>}
          <div className="form-foot center">
            {own ? <button type="button" className="glass-button lm-rim" onClick={onClose}>Done</button>
              : reply ? <p className="form-problem">That is not the address you sent back ({short(reply.to, 6, 4)}). Ask the owner about it.</p>
              : <button type="button" className="more" onClick={() => setForm(true)}>Not yours? Say where yours should go</button>}
          </div>
        </div>
      </GlassWindow>
    )
  }
  if (!form && !history && !late) return <GlassWindow title={title} onClose={onClose}><p className="empty">Looking for your payout…</p></GlassWindow>
  if (reply && !form) {
    const line = answer(label, reply.to, reply.on)
    return (
      <GlassWindow title={title} onClose={onClose}>
        <div className="form" aria-live="polite">
          <div className="address-card one-line">
            <div><b>Send this back to whoever asked</b><code>{line}</code><PassOn text={line} name="line" copy="Copy" /></div>
          </div>
          <Mute to={reply.to} />
          <p className="form-note">Once the owner has approved the payout, this link shows where the money is. <button type="button" className="to-me" onClick={() => setForm(true)}>another address</button></p>
        </div>
      </GlassWindow>
    )
  }
  return (
    <GlassWindow title={title} onClose={onClose}>
      <Ask label={label} before={reply} onTouch={() => setForm(true)} onReply={given => { keepReply(id, label, given); setReply(given); setForm(false) }} />
    </GlassWindow>
  )
}

function Ask({ label, before, onTouch, onReply }: { label: string; before?: Reply; onTouch: () => void; onReply: (reply: Reply) => void }) {
  const { me } = useVisit()
  const { wallet, letmein } = useAccounts()
  const [way, setWay] = useState<'here' | 'passkey' | 'own'>(!canSign ? 'own' : letmein && (!before || before.to === letmein) ? 'passkey' : !before || before.to === me ? 'here' : 'own')
  const [own, setOwn] = useState(before && before.to !== me && before.to !== letmein ? before.to : '')
  const [network, setNetwork] = useState(before?.on ?? '')
  const [tried, setTried] = useState(false)
  const action = useAction()
  const address = own.trim()
  const abroad = EVM.test(address)
  const problem = address && !abroad && !isStrkey(address, 'G') && !isStrkey(address, 'C') ? 'Not an address: on Stellar it starts with G, elsewhere with 0x'
    : tried && !address ? 'Where should it go?' : undefined

  function submit(e: FormEvent) {
    e.preventDefault()
    setTried(true)
    if (way === 'own' && (!address || problem || (abroad && !network))) return
    onTouch()
    void action.run(async say => {
      if (way === 'own') return onReply({ to: address, on: abroad ? network : undefined })
      if (way === 'here') return onReply({ to: await allowUsdc(say) })
      say('Checking your account')
      // A phone that was taken out of the account could never send the money on.
      await (await import('../data/letmein-key.ts')).mustBeClean()
      onReply({ to: letmein! })
    })
  }
  return (
    <div className="form">
      {label && <p className="get-for"><Avatar name={label} seed={label} size={42} /><span><small>For</small><b>{label}</b></span></p>}
      <Choice label="Where should it go?" value={way} onPick={next => { if (action.busy) return; onTouch(); setWay(next); setTried(false); action.clear() }} options={[
        ...(canSign ? [{ id: 'here' as const, name: wallet ? 'My wallet' : 'An account here' }, { id: 'passkey' as const, name: 'A passkey', icon: Fingerprint }] : []),
        { id: 'own', name: 'Another address' },
      ]} />
      {/* Making the passkey's account is a form of its own. Once it exists, the reply follows. */}
      {way === 'passkey' && !letmein ? <LetMeIn paid /> : (
        <form className="form" style={{ padding: 0 }} onSubmit={submit} noValidate>
          {way === 'passkey' ? <p className="form-note">{short(letmein!, 4, 4)}, your LetMeIn account. You send the money on from here with your passkey.</p>
            : way === 'here' ? <p className="form-note">{me ? `${short(me, 4, 4)}, ${wallet ? 'the wallet you connected' : 'your account in this browser'}.` : 'No wallet and no sign-up: a test account is made in this browser.'}</p> : (
              <>
                <Field label="Address" value={own} onChange={e => { onTouch(); setOwn(e.target.value); action.clear() }} placeholder="G… or 0x…" spellCheck={false} problem={problem} disabled={!!action.busy} autoFocus />
                {abroad && <Picker label="On which test network" value={network} onPick={setNetwork} options={NETWORKS} disabled={!!action.busy} />}
              </>
            )}
          <div className="form-foot">
            <Submit icon={ReplyIcon} busy={action.busy} disabled={way === 'own' && abroad && !network}>Prepare my reply</Submit>
            <p className="form-note">You send it back, and the owner approves the payout.</p>
          </div>
          <Problem>{action.error}</Problem>
        </form>
      )}
    </div>
  )
}

/** A Stellar account that takes no USDC yet would keep its payout waiting. */
function Mute({ to }: { to: string }) {
  const [mute, setMute] = useState(false)
  useEffect(() => {
    let left = false
    if (isStrkey(to, 'G')) usdcOf(to).then(held => { if (!left) setMute(held === undefined) }, () => {})
    return () => { left = true }
  }, [to])
  return mute ? <p className="form-problem">That account does not accept USDC yet. Add USDC in your wallet, or the payout waits.</p> : null
}
