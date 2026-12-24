// A group can try the split with just two numbers. Only the last button
// opens a treasury and signs the one payout the group will see.

import { useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { ArrowRight, Minus, Plus, UsersRound } from 'lucide-react'
import { IconButton } from '../lumen/components/Glass.tsx'
import { Avatar } from '../components/Avatar.tsx'
import { Choice, Field, Problem, Submit } from '../components/Form.tsx'
import { Icon3D } from '../components/Icon3D.tsx'
import { Picker } from '../components/Picker.tsx'
import { PageHead } from '../components/Shell.tsx'
import { World } from '../components/World.tsx'
import { useAction } from '../components/useAction.ts'
import { useUnready } from '../components/useUnready.ts'
import { activeOf, useAccounts } from '../data/account.ts'
import { billCard, billPayout, splitBill, FORWARD_FEE, type Bill } from '../data/bill.ts'
import { DESK, PAID_BILL, SPOKES } from '../data/config.ts'
import { NAME_MAX, bytesIn, newSalt, openTreasury, planPayouts } from '../data/desk.ts'
import { keepPlan } from '../data/draft.ts'
import { CENT, short, usdcExact, usdcPlain } from '../data/format.ts'
import { PEOPLE_MAX } from '../data/kinds.ts'
import { remember } from '../data/mine.ts'
import type { Payee } from '../data/model.ts'
import { EVM } from '../data/payouts.ts'
import { treasuryHref } from '../data/route.ts'
import { allowUsdc, canSign } from '../data/signer.ts'
import { parseUsdc6 } from '../data/wallet.ts'
import { isStrkey } from '../data/xdr.ts'
import '../styles/bill.css'

const NETWORKS = SPOKES.map(s => ({ id: s.name, label: s.short, title: s.label, picture: <World info={s} size={50} /> }))

export function Split() {
  const me = activeOf(useAccounts())
  const [amount, setAmount] = useState('24')
  const [people, setPeople] = useState('4')
  const [name, setName] = useState('')
  const [who, setWho] = useState<'me' | 'other'>('me')
  const [address, setAddress] = useState('')
  const [network, setNetwork] = useState('')
  const [tried, setTried] = useState(false)
  const [opened, setOpened] = useState<string>()
  const [salt] = useState(newSalt)
  const action = useAction()
  const mine = who === 'me'
  const to = address.trim()
  const unready = useUnready(mine ? [] : [to])
  const away = !mine && EVM.test(to)
  const chain = away ? SPOKES.find(s => s.name === network) : undefined
  const persons = /^\d{1,2}$/.test(people) ? Number(people) : 0
  const total = (parseUsdc6(amount) ?? 0n) * 10n
  const bill = splitBill(total, persons, mine, away ? FORWARD_FEE : 0n)
  const label = name.trim()
  const frozen = !!action.busy || !!opened
  const wrongCount = persons < 2 || persons > PEOPLE_MAX
  const wrongAmount = !total || total % CENT ? 'Use a positive amount in whole cents'
    : !bill && !wrongCount ? 'Allow at least a cent per person' : undefined
  const wrongName = !label ? 'What is the bill for?' : bytesIn(label) > NAME_MAX ? 'That name is too long' : undefined
  const wrongAddress = mine ? undefined
    : !to ? 'Who gets paid?' : /^0x0{40}$/.test(to) ? 'The zero address cannot receive this payment'
    : to === me ? 'Select “Pay me back” to use your own account' : !away && !isStrkey(to, 'G') ? 'Use a Stellar account starting with G or a 0x address' : undefined
  const disabled = frozen || !canSign || !DESK

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (disabled) return
    if (!bill || wrongAmount || wrongCount || wrongName || wrongAddress || (away && !chain)) {
      flushSync(() => setTried(true))
      const selector = away && !chain && !wrongAmount && !wrongCount ? '.picker input' : '[aria-invalid="true"]'
      e.currentTarget.querySelector<HTMLInputElement>(selector)?.focus()
      return
    }
    await action.run(async say => {
      const owner = mine ? await allowUsdc(say) : me
      const result = await openTreasury(billCard(label, bill), salt, say, owner)
      const { id } = result
      setOpened(id)
      remember(id)
      const payee: Payee = chain ? { tag: 'Cctp', address: to, domain: chain.domain }
        : { tag: 'Stellar', address: mine ? result.owner : to }
      // If the wallet declines the second call, the owner still has the
      // treasury and can finish its draft without creating another one.
      keepPlan(id, [{ label, to: payee.address, amount: usdcPlain(bill.amount), domain: chain?.domain, firstBill: true }])
      const payout = billPayout(label, bill, payee, result.now)
      const sent = await planPayouts(id, result.owner, [payout], say)
      keepPlan(id, [])
      const approved = sent.events.find(e => e.name === 'obligation')
      window.location.hash = treasuryHref(id) + (approved ? `?payout=${approved.topics[0]}` : '')
    })
  }

  return (
    <main id="main" className="page bill" tabIndex={-1}>
      <PageHead title="Split a bill">
        {PAID_BILL && <a className="more" href={`${treasuryHref(PAID_BILL)}?payout=1`}>See a paid bill<ArrowRight size={16} aria-hidden="true" /></a>}
      </PageHead>
      <p className="bill-lead">Anyone can see the bill and chip in. As owner, only you approve the payout.</p>
      <form className="bill-stage" onSubmit={submit} onChange={action.clear} noValidate>
        <div className="bill-numbers">
          <Field label="Bill total" unit="USDC" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)}
            onFocus={e => e.target.select()} disabled={frozen} problem={amount || tried ? wrongAmount : undefined} />
          <Field label="People" note="Including you" inputMode="numeric" className="bill-people" value={people}
            onChange={e => setPeople(e.target.value)} onFocus={e => e.target.select()} disabled={frozen}
            problem={(tried || people) && wrongCount ? `2 to ${PEOPLE_MAX} people` : undefined}
            tool={<>
              <IconButton label="One fewer person" disabled={frozen || persons <= 2} onClick={() => setPeople(String(persons - 1))}><Minus size={17} /></IconButton>
              <IconButton label="One more person" disabled={frozen || persons >= PEOPLE_MAX} onClick={() => setPeople(String(Math.max(2, persons + 1)))}><Plus size={17} /></IconButton>
            </>} />
        </div>

        <fieldset className="bill-to" disabled={frozen}>
          <Choice label="Who gets paid?" value={who} onPick={setWho} options={[{ id: 'me', name: 'Pay me back' }, { id: 'other', name: 'Someone else' }]} />
          {!mine && <>
            <Field label="Their address" value={address} onChange={e => { setAddress(e.target.value); setNetwork('') }} placeholder="G… or 0x…"
              spellCheck={false} problem={to || tried ? wrongAddress : undefined} />
            {!wrongAddress && unready.has(to) && <p className="form-note" role="status">The payout will wait until this account accepts USDC.</p>}
            {away && <Picker label="On which test network" options={NETWORKS} value={network} onPick={setNetwork} />}
            {away && tried && !chain && <p className="field-problem" role="alert">Pick the recipient’s network</p>}
          </>}
        </fieldset>

        <Ticket bill={bill} mine={mine} address={mine ? me : !wrongAddress ? to : undefined} network={chain?.short} />

        <div className="bill-open">
          <Field label="What for?" note="Public" placeholder="Team dinner" value={name} disabled={frozen}
            onChange={e => setName(e.target.value)} problem={name || tried ? wrongName : undefined} />
          {opened && !action.busy ? (
            <a className="glass-button lm-rim" href={treasuryHref(opened)}>Check the treasury<ArrowRight size={16} aria-hidden="true" /></a>
          ) : (
            <Submit busy={action.busy} disabled={disabled}>Open &amp; approve</Submit>
          )}
          <p className="form-note">{opened && action.error ? 'The treasury opened. Check its payouts before trying again.'
            : action.busy ? opened ? 'Approving the payout…' : 'Opening your treasury…'
            : 'Opens a testnet treasury. The payout is due a minute later.'}</p>
          <Problem>{action.error ?? (canSign ? undefined : 'Use HTTPS to open a treasury.')}</Problem>
        </div>
      </form>
    </main>
  )
}

/** The others' shares and the amount the owner will approve, even when
 *  they do not divide evenly. The card is only a preview. */
function Ticket({ bill, mine, address, network }: { bill?: Bill; mine: boolean; address?: string; network?: string }) {
  const { shares, own, fee } = bill ?? {}
  const people = bill?.people ?? 0
  const share = shares ? usdcExact(shares.high) : '…'
  const rest = shares ? shares.count - shares.extra : 0
  const caption = shares?.extra
    ? `${shares.extra} at this amount · ${rest} at ${usdcExact(shares.low)}`
    : mine && shares ? shares.count === 1 ? 'From one friend' : `From each of ${shares.count} friends` : 'Per person'
  return (
    <section className="bill-ticket" aria-label="Split preview">
      <div className="bill-paper">
        <div className="bill-stack" aria-hidden="true">
          {Array.from({ length: Math.min(people, 6) }, (_, i) => <Avatar key={i} seed={`member${i}`} size={38} />)}
          {people > 6 && <span>+{people - 6}</span>}
        </div>
        <div className="bill-out" aria-live="polite" aria-atomic="true">
          <p className="bill-each num" data-long={share.length > 6 || undefined}>
            {share}<small>USDC</small>
          </p>
          <p>{caption}</p>
          <dl>
            <div><dt>Bill</dt><dd>{bill ? usdcExact(bill.total) : '…'}</dd></div>
            {!!own && <div><dt>Your share</dt><dd>−{usdcExact(own)}</dd></div>}
            {!!fee && <div><dt>Delivery, up to</dt><dd>+{usdcExact(fee)}</dd></div>}
            <div><dt>{mine ? 'Back to you' : 'To collect'}</dt><dd>{bill ? usdcExact(bill.goal) : '…'}</dd></div>
          </dl>
        </div>
        <p className="bill-target"><UsersRound size={16} aria-hidden="true" />{address ? <span title={address}>{short(address, 6, 5)} · {network ?? (EVM.test(address) ? 'Pick a network' : 'Stellar')}</span> : mine ? 'Your test account on Stellar' : 'Choose a recipient'}</p>
      </div>
      <Icon3D name="invoice" size={108} />
    </section>
  )
}
