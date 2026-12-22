// A payment link: a customer pays an invoice into the treasury from whichever
// spoke's chain holds their USDC, with their own wallet. The page sends at
// most two transactions through that wallet (approve, then the spoke's `pay`)
// and never sees a key. The hub counts the money at the spoke's next receipt.
//
//   #/pay?amount=2&ref=INV-2026-0003[&to=base]
//
// Without an amount and a reference, the page makes such a link.

import { useState, type CSSProperties, type FormEvent } from 'react'
import { ArrowRight, Check, Copy, Wallet } from 'lucide-react'
import { ChainLogo } from '../components/ChainLogo.tsx'
import { Qr } from '../components/Qr.tsx'
import { External, Tx } from '../components/Bits.tsx'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { SPOKES, pocketInfo, type PocketInfo } from '../data/config.ts'
import { ago, duration, usdc6Exact } from '../data/format.ts'
import { refProblem } from '../data/payments.ts'
import { useReceived } from '../data/received.ts'
import { measured, median } from '../data/stats.ts'
import { useTreasury } from '../data/store.ts'
import { SELECTOR, allowanceData, approveData, balanceOfData, connect, injected, mined, parseUsdc6, payData, read, receiptLog, receiptSeq, ref32, rejected, send, switchChain } from '../data/wallet.ts'
import '../styles/pay.css'

const FAUCET = 'https://faucet.circle.com'
/** Spokes a wallet can pay into. */
const PAYABLE = SPOKES.filter(s => s.chainId && s.usdc)
/** A mouse and a hover: a computer, where a code to scan with a phone helps. */
const DESKTOP = typeof window !== 'undefined' && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches

function query() {
  const q = new URLSearchParams(window.location.hash.split('?')[1] ?? '')
  return { amount: q.get('amount') ?? '', ref: (q.get('ref') ?? '').trim(), to: q.get('to') ?? '' }
}

const refOk = (ref: string) => ref.length > 0 && !refProblem(ref)

export function Pay() {
  const { amount, ref, to } = query()
  const amount6 = parseUsdc6(amount)
  return (
    <main id="main" className="page pay" tabIndex={-1}>
      {amount6 !== undefined && refOk(ref)
        ? <Payment amount6={amount6} reference={ref} fixed={PAYABLE.find(s => s.name === to)} />
        : <MakeLink key={`${amount}|${ref}|${to}`} chain={PAYABLE.some(s => s.name === to) ? to : ''} amount={amount} reference={ref} />}
    </main>
  )
}

type Step =
  | { kind: 'idle' }
  | { kind: 'busy'; what: string }
  | { kind: 'error'; text: string; faucet?: boolean }
  | { kind: 'paid'; tx: string; spoke: PocketInfo; seq: bigint; carried: boolean }

function Payment({ amount6, reference, fixed }: { amount6: bigint; reference: string; fixed?: PocketInfo }) {
  const [chosen, setChosen] = useState<PocketInfo | undefined>(fixed ?? PAYABLE[0])
  const [account, setAccount] = useState<string>()
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const { events } = useTreasury()
  const wallet = injected()
  const spoke = fixed ?? chosen
  const busy = step.kind === 'busy'
  const shown = usdc6Exact(amount6)
  const paid = step.kind === 'paid' ? step : undefined
  // Payments already made with this reference, on any chain: a customer about to pay twice is told.
  const received = useReceived()
  const ref = ref32(reference)
  const before = paid ? [] : (received?.payments ?? []).filter(p => p.ref === ref)
  const paidSoFar = before.reduce((sum, p) => sum + BigInt(p.amount6), 0n)
  const latest = before.at(-1)

  // The hub counts the payment with the receipt that carries it, once that chain is final.
  const counted = paid && events.find(e => e.name === 'receipt' && String(e.topics[0]) === paid.spoke.name && BigInt(String(e.data.seq)) >= paid.seq)
  const usual = spoke && median(measured(events).rails.find(r => r.way === 'out' && r.rail === spoke.name)?.seconds ?? [])

  async function pay() {
    if (!wallet || !spoke?.chainId || !spoke.usdc) return
    try {
      setStep({ kind: 'busy', what: 'Connecting' })
      const from = account ?? await connect(wallet)
      setAccount(from)
      setStep({ kind: 'busy', what: `Switching to ${spoke.label}` })
      await switchChain(wallet, { chainId: spoke.chainId, label: spoke.label, rpc: spoke.rpc, explorer: spoke.explorer, gas: spoke.gas })
      const balance = await read(wallet, spoke.usdc, balanceOfData(from))
      if (balance < amount6) {
        setStep({ kind: 'error', text: `This account holds ${usdc6Exact(balance)} USDC on ${spoke.label}.`, faucet: true })
        return
      }
      if (await read(wallet, spoke.usdc, allowanceData(from, spoke.address)) < amount6) {
        setStep({ kind: 'busy', what: 'Approve in your wallet' })
        const approval = await send(wallet, from, spoke.usdc, approveData(spoke.address, amount6))
        setStep({ kind: 'busy', what: 'Approving' })
        await mined(wallet, approval, 'The approval failed on chain.')
      }
      setStep({ kind: 'busy', what: 'Confirm in your wallet' })
      const tx = await send(wallet, from, spoke.address, payData(amount6, reference))
      setStep({ kind: 'busy', what: 'Paying' })
      const receipt = await mined(wallet, tx, 'The payment failed on chain.')
      const seq = await receiptSeq(receipt, spoke.address, block => read(wallet, spoke.address, SELECTOR.seq, block))
      setStep({ kind: 'paid', tx, spoke, seq, carried: Boolean(receiptLog(receipt, spoke.address)) })
    } catch (error) {
      setStep({ kind: 'error', text: rejected(error) ? 'Cancelled in the wallet.' : (error as Error).message })
    }
  }

  return (
    <section className="panel pay-card" aria-labelledby="pay-title">
      <p className="eyebrow">Invoice {reference}</p>
      <h1 id="pay-title" className="pay-amount num" style={{ '--chars': shown.length } as CSSProperties}>{shown}<small>USDC</small></h1>
      <p className="pay-to">to the Orrery treasury</p>

      {!fixed && !paid && (
        <div className="pay-chains" role="radiogroup" aria-label="Pay on">
          {PAYABLE.map(s => (
            <button key={s.name} type="button" role="radio" aria-checked={s.name === spoke?.name} disabled={busy} onClick={() => setChosen(s)}>
              <ChainLogo info={s} size={20} />{s.short}
            </button>
          ))}
        </div>
      )}
      {fixed && <p className="pay-fixed"><ChainLogo info={fixed} size={20} />on {fixed.label}</p>}

      {latest && (
        <p className="pay-prior" role="status">
          {paidSoFar >= amount6 ? 'Already paid' : `${usdc6Exact(paidSoFar)} of ${shown} USDC paid so far`}
          {' · '}<span className="nowrap">{before.length > 1 ? 'the last ' : ''}{ago(Date.now() / 1000 - latest.at)} on {pocketInfo(latest.spoke).label}</span> · <Tx hash={latest.tx} pocket={latest.spoke} />
        </p>
      )}

      {paid ? (
        <div className="pay-done" aria-live="polite">
          <p><Check size={18} aria-hidden="true" />Paid on {paid.spoke.label} · <Tx hash={paid.tx} pocket={paid.spoke.name} /></p>
          <p className="muted">{counted
            ? <>Counted by the hub · <Tx hash={counted.txHash} /></>
            : paid.carried
              ? <>The hub counts it once {paid.spoke.short} is final{usual ? `, usually ${duration(usual)} after payment` : ''}.</>
              : <>The hub counts it at {paid.spoke.short}’s next receipt. The Pilot asks for one if none comes within {duration(paid.spoke.sla)}.</>}</p>
        </div>
      ) : wallet ? (
        <button type="button" className="lm-slide lm-rim pay-button" onClick={() => void pay()} disabled={busy || !spoke}>
          <span className="lm-slide-arrow"><Wallet size={18} aria-hidden="true" /></span>
          <span className="lm-slide-label">{busy ? `${step.what}…` : `Pay on ${spoke?.short ?? ''}`}</span>
        </button>
      ) : (
        <div className="pay-note">
          {DESKTOP
            ? <><p>No EVM wallet in this browser. Scan to pay from your phone’s wallet app.</p><Qr text={location.href} label="QR code of this payment page" /></>
            : <p>No EVM wallet in this browser. On a phone, open this link in your wallet app’s browser.</p>}
          <CopyButton value={location.href} name="link" withText="Copy link" />
        </div>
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

  return (
    <section className="panel pay-card" aria-labelledby="link-title">
      <p className="eyebrow">Get paid on any chain</p>
      <h1 id="link-title" className="pay-title">Payment link</h1>
      <form className="pay-form" onSubmit={copy}>
        <label>
          <span>USDC</span>
          <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="2.00" aria-invalid={!!amountProblem} aria-describedby={amountProblem ? 'amount-problem' : undefined} />
          {amountProblem && <small id="amount-problem" className="pay-problem">{amountProblem}</small>}
        </label>
        <label>
          <span>Invoice</span>
          <input value={ref} onChange={e => setRef(e.target.value)} placeholder="INV-2026-0003" spellCheck={false} aria-invalid={!!refIssue} aria-describedby={refIssue ? 'ref-problem' : undefined} />
          {refIssue && <small id="ref-problem" className="pay-problem">{refIssue}</small>}
        </label>
        <label>
          <span>Chain</span>
          <select value={to} onChange={e => setTo(e.target.value)}>
            <option value="">The customer picks</option>
            {PAYABLE.map(s => <option key={s.name} value={s.name}>{s.label}</option>)}
          </select>
        </label>
        <div className="pay-link">
          <button type="submit" className="lm-slide lm-rim" disabled={!link}>
            <span className="lm-slide-arrow">{copied ? <Check size={18} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}</span>
            <span className="lm-slide-label">{copied ? 'Copied' : 'Copy link'}</span>
          </button>
          {link && <a className="more" href={link.slice(link.indexOf('#'))}>Open <ArrowRight size={16} aria-hidden="true" /></a>}
        </div>
        {link && <Qr text={link} label="QR code of the payment link" />}
      </form>
    </section>
  )
}
