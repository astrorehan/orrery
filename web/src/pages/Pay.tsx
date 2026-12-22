// A payment link for the live treasury: someone pays in from whichever of its
// networks holds their USDC, with their own wallet. The page sends at most two
// transactions through that wallet (approve, then the spoke's `pay`) and never
// sees a key. The treasury counts the money at that network's next report.
//
//   #/pay?amount=2&ref=INV-2026-0003[&to=base]
//
// Without an amount and a reference, the page makes such a link.

import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, Copy, Orbit, Wallet } from 'lucide-react'
import { ChainLogo } from '../components/ChainLogo.tsx'
import { Icon3D } from '../components/Icon3D.tsx'
import { NoWallet } from '../components/NoWallet.tsx'
import { Picker } from '../components/Picker.tsx'
import { Qr } from '../components/Qr.tsx'
import { PageHead } from '../components/Shell.tsx'
import { AnyWorld, Route } from '../components/Route.tsx'
import { World } from '../components/World.tsx'
import { External, Tx } from '../components/Bits.tsx'
import { FAUCET, FROM, HUB, VAULT, pocketInfo, type PayingNetwork, type PocketInfo } from '../data/config.ts'
import { ago, duration, short, usdc6Exact } from '../data/format.ts'
import { refProblem } from '../data/payments.ts'
import { queryOf, treasuryHref } from '../data/route.ts'
import { useReceived } from '../data/received.ts'
import { measured, median } from '../data/stats.ts'
import { useVisit } from '../data/visit.ts'
import { SELECTOR, Short, injected, mined, parseUsdc6, payData, read, ready, receiptLog, receiptSeq, ref32, send, walletProblem } from '../data/wallet.ts'
import '../styles/pay.css'

function query() {
  const q = queryOf(window.location.hash)
  return { amount: q.get('amount') ?? '', ref: (q.get('ref') ?? '').trim(), to: q.get('to') ?? '' }
}

const refOk = (ref: string) => ref.length > 0 && !refProblem(ref)

export function Pay() {
  const { amount, ref, to } = query()
  const amount6 = parseUsdc6(amount)
  const checkout = amount6 !== undefined && refOk(ref)
  return (
    <main id="main" className={`page ${checkout ? 'pay' : 'pay-make'}`} tabIndex={-1}>
      {checkout
        ? <Payment amount6={amount6} reference={ref} fixed={FROM.find(s => s.name === to)} />
        : <MakeLink key={`${amount}|${ref}|${to}`} chain={FROM.some(s => s.name === to) ? to : ''} amount={amount} reference={ref} />}
    </main>
  )
}

const CHAINS = FROM.map(s => ({ id: s.name, label: s.short, title: s.label, picture: <World info={s} size={50} /> }))

const ToHub = ({ from, state }: { from?: PocketInfo; state?: 'idle' | 'busy' | 'done' }) => (
  <Route state={state} label={`From ${from?.label ?? 'any network'} to the treasury`} to={<World info={VAULT} />}
    from={from ? <World key={from.name} info={from} /> : <AnyWorld />} />
)

/** The accounts the visitor's wallet lets this page see already. It is not asked for more. */
function useMyWallets(wallet: ReturnType<typeof injected>): string[] {
  const [mine, setMine] = useState<string[]>([])
  useEffect(() => {
    void wallet?.request({ method: 'eth_accounts' }).then(list => setMine((list as string[]).map(a => a.toLowerCase())), () => {})
  }, [wallet])
  return mine
}

type Step =
  | { kind: 'idle' }
  | { kind: 'busy'; what: string }
  | { kind: 'error'; text: string; faucet?: boolean }
  | { kind: 'paid'; tx: string; spoke: PocketInfo; seq: bigint; carried: boolean }

function Payment({ amount6, reference, fixed }: { amount6: bigint; reference: string; fixed?: PayingNetwork }) {
  const [chosen, setChosen] = useState(FROM[0])
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const { events, card } = useVisit(step.kind === 'paid' ? 'history' : 'state')
  const wallet = injected()
  const spoke = fixed ?? chosen
  const busy = step.kind === 'busy'
  const shown = usdc6Exact(amount6)
  const paid = step.kind === 'paid' ? step : undefined
  // Payments already made with this reference, on any chain. Anyone may have made them: whose they
  // are is said only when the wallet already shows this page its accounts.
  const received = useReceived('checkout')
  const mine = useMyWallets(wallet)
  const ref = ref32(reference)
  const all = paid ? [] : (received?.payments ?? []).filter(p => p.ref === ref)
  const own = all.filter(p => mine.includes(p.payer))
  const before = own.length ? own : all
  const paidSoFar = before.reduce((sum, p) => sum + BigInt(p.amount6), 0n)
  const latest = before.at(-1)

  // The treasury counts the payment with the receipt that carries it, once that chain is final.
  const counted = paid && events.find(e => e.name === 'receipt' && String(e.topics[0]) === paid.spoke.name && BigInt(String(e.data.seq)) >= paid.seq)
  const usual = paid && median(measured(events).rails.find(r => r.way === 'out' && r.rail === spoke.name)?.seconds ?? [])

  async function pay() {
    if (!wallet) return
    try {
      const from = await ready(wallet, spoke, spoke.address, amount6, what => setStep({ kind: 'busy', what }))
      const tx = await send(wallet, spoke, from, spoke.address, payData(amount6, reference))
      setStep({ kind: 'busy', what: 'Paying' })
      const receipt = await mined(wallet, tx, 'The payment failed on chain.')
      const seq = await receiptSeq(receipt, spoke.address, block => read(wallet, spoke.address, SELECTOR.seq, block))
      setStep({ kind: 'paid', tx, spoke, seq, carried: Boolean(receiptLog(receipt, spoke.address)) })
    } catch (error) {
      setStep({ kind: 'error', text: walletProblem(error), faucet: error instanceof Short })
    }
  }

  return (
    <section className="panel pay-card" aria-labelledby="pay-title">
      <ToHub from={spoke} state={paid ? 'done' : busy ? 'busy' : 'idle'} />
      <p className="eyebrow">To {card?.name ?? 'the treasury'} · {reference}</p>
      <h1 id="pay-title" className="pay-amount num" style={{ '--chars': shown.length } as CSSProperties}>{shown}<small>USDC</small></h1>

      {!fixed && !paid && (
        <Picker label="Pay on" value={spoke.name} disabled={busy} onPick={name => setChosen(FROM.find(s => s.name === name) ?? FROM[0])} options={CHAINS} />
      )}
      {fixed && !paid && <p className="pay-fixed"><ChainLogo info={fixed} size={20} />on {fixed.label}</p>}

      {latest && (
        <p className="pay-prior" role="status">
          {own.length ? `You have paid ${usdc6Exact(paidSoFar)} USDC of this` : `${usdc6Exact(paidSoFar)} USDC came in with this reference`}
          {' · '}<span className="nowrap">{before.length > 1 ? 'the last ' : ''}{ago(Date.now() / 1000 - latest.at)}</span>
          {' · '}<span className="nowrap">from {own.length ? 'your wallet' : short(latest.payer, 6, 4)} on {pocketInfo(latest.spoke).label}</span> · <Tx hash={latest.tx} pocket={latest.spoke} />
        </p>
      )}

      {paid ? (
        <div className="pay-done" aria-live="polite">
          <p><Check size={18} aria-hidden="true" />Paid on {paid.spoke.label} · <Tx hash={paid.tx} pocket={paid.spoke.name} /></p>
          <p className="muted">{counted
            ? <>Counted in the pot · <Tx hash={counted.txHash} /></>
            : paid.carried
              ? <>It shows in the pot once {paid.spoke.short} is final{usual ? `, usually ${duration(usual)} after payment` : ''}.</>
              : <>It shows in the pot with {paid.spoke.short}’s next report, usually within {duration(paid.spoke.sla)}.</>}</p>
        </div>
      ) : wallet ? (
        <button type="button" className="lm-slide lm-rim pay-button" onClick={() => void pay()} disabled={busy}>
          <span className="lm-slide-arrow"><Wallet size={18} aria-hidden="true" /></span>
          <span className="lm-slide-label">{busy ? `${step.what}…` : `Pay on ${spoke.short}`}</span>
        </button>
      ) : (
        <NoWallet link={location.href} />
      )}

      <p className="pay-status" aria-live="polite">
        {step.kind === 'error' && <>{step.text}{step.faucet && <> <External href={FAUCET}>Testnet USDC</External></>}</>}
      </p>
      <p className="pay-fine">Testnet USDC only. Your wallet signs; this page never sees a key.</p>
    </section>
  )
}

/** The form, filled in from a link that could not be paid, so it says what is wrong. */
function MakeLink({ chain, amount: linkAmount, reference: linkRef }: { chain: string; amount: string; reference: string }) {
  const [amount, setAmount] = useState(linkAmount)
  const [ref, setRef] = useState(linkRef)
  const [to, setTo] = useState(chain)
  const [copied, setCopied] = useState(false)
  const { card } = useVisit()
  const amount6 = parseUsdc6(amount)
  const reference = ref.trim()
  const params = new URLSearchParams({ amount: amount.trim(), ref: reference, ...(to ? { to } : {}) })
  const link = amount6 !== undefined && refOk(reference) ? `${window.location.origin}${window.location.pathname}#/pay?${params}` : ''
  const amountProblem = amount.trim() && amount6 === undefined ? 'A positive amount, up to 6 decimals' : undefined
  const refIssue = reference ? refProblem(reference) : undefined

  function copy(e: FormEvent) {
    e.preventDefault()
    if (!link) return
    void navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600) })
  }

  const chosen = FROM.find(s => s.name === to)
  const shown = amount6 !== undefined ? usdc6Exact(amount6) : '0.00'
  return (
    <>
      <PageHead title="Ask for a payment"><a className="glass-button lm-rim head-action" href={treasuryHref(HUB.contractId, 'people')}><ArrowLeft size={16} aria-hidden="true" />Who paid in</a></PageHead>
      <form className="pay-maker" onSubmit={copy}>
        <section className="panel pay-form" aria-label="What to ask for">
          <label className="pay-field pay-field-amount">
            <Icon3D name="dollar" size={52} />
            <span>USDC</span>
            <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="2.00" aria-invalid={!!amountProblem} aria-describedby={amountProblem ? 'amount-problem' : undefined} />
          </label>
          {amountProblem && <small id="amount-problem" className="pay-problem">{amountProblem}</small>}
          <label className="pay-field">
            <Icon3D name="invoice" size={52} />
            <span>What for</span>
            <input value={ref} onChange={e => setRef(e.target.value)} placeholder="Dues, January, Ana" spellCheck={false} aria-invalid={!!refIssue} aria-describedby={refIssue ? 'ref-problem' : 'ref-hint'} />
          </label>
          {refIssue ? <small id="ref-problem" className="pay-problem">{refIssue}</small>
            : <small id="ref-hint" className="pay-hint">One link for each person shows who has paid.</small>}
          <Picker label="Paid on" value={to} onPick={setTo} options={[{ id: '', label: 'Any', title: 'The payer picks', picture: <span className="picker-out"><Orbit size={24} aria-hidden="true" /></span> }, ...CHAINS]} />
        </section>
        <aside className="pay-ticket" data-ready={link ? '' : undefined} aria-label="The link">
          <ToHub from={chosen} />
          <div className="pay-ticket-sum">
            <small>To {card?.name ?? 'the treasury'} · {reference || 'what for'}</small>
            <b className="num" style={{ '--chars': shown.length } as CSSProperties}>{shown}<i>USDC</i></b>
          </div>
          <div className="pay-ticket-code">
            {link ? <Qr text={link} label="QR code of the payment link" /> : <span aria-hidden="true" />}
          </div>
          <div className="pay-link">
            <button type="submit" className="lm-slide lm-rim" disabled={!link}>
              <span className="lm-slide-arrow">{copied ? <Check size={18} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}</span>
              <span className="lm-slide-label">{copied ? 'Copied' : 'Copy link'}</span>
            </button>
            {link && <a className="more" href={link.slice(link.indexOf('#'))}>Open <ArrowRight size={16} aria-hidden="true" /></a>}
          </div>
        </aside>
      </form>
    </>
  )
}
