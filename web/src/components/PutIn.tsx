// Putting money in. Anyone can, from Stellar or from another network: the USDC
// goes straight from their account to the treasury, with the name they want
// everyone to see next to it.

import { useEffect, useState, type FormEvent } from 'react'
import { Coins, Wallet } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { useUsdc } from './AccountWindow.tsx'
import { Avatar } from './Avatar.tsx'
import { External, Tx } from './Bits.tsx'
import { Choice, Field, Problem, Submit } from './Form.tsx'
import { Icon3D } from './Icon3D.tsx'
import { NoWallet } from './NoWallet.tsx'
import { Picker } from './Picker.tsx'
import { Qr } from './Qr.tsx'
import { Route } from './Route.tsx'
import { World } from './World.tsx'
import { useAction } from './useAction.ts'
import { useAccounts } from '../data/account.ts'
import { drop, fastFrom, follow, useTrips } from '../data/arriving.ts'
import { checkContribution, collection, type Collection } from '../data/bill.ts'
import { LEAST6, burnFor } from '../data/cctp.ts'
import { DESK, FAUCET, FROM, chainLabel, pocketInfo, stellar } from '../data/config.ts'
import { NAME_MAX, bytesIn, putIn, readPage } from '../data/desk.ts'
import { centUp, short, shortOf, usdc, usdcExact, usdcPlain } from '../data/format.ts'
import { KINDS } from '../data/kinds.ts'
import { planOf } from '../data/payouts.ts'
import { treasuryHref } from '../data/route.ts'
import { canSign } from '../data/signer.ts'
import { refresh } from '../data/store.ts'
import { useVisit } from '../data/visit.ts'
import { Reverted, Short, burnData, injected, mined, parseUsdc6, ready, send, walletProblem } from '../data/wallet.ts'

const AMOUNTS = ['5', '10', '25', '50']
const NAME_KEY = 'orrery.name'
/** More than this and testnet's exchange has too little test USDC to sell. */
const MOST = 200_0000000n
const NETWORKS = FROM.map(n => ({ id: n.name, label: n.short, title: n.label, picture: <World info={n} size={50} /> }))

export type Way = 'here' | 'network' | 'address'

/** What covers all that is planned. */
const gapOf = (short = 0n) => (short > 0n ? usdcPlain(centUp(short)) : undefined)

/** `cover` starts with what the plan still lacks, `ask` with what the link asks for. */
export function PutIn({ from = 'here', cover, ask = '', bill, onClose }: { from?: Way; cover?: boolean; ask?: string; bill?: Collection; onClose: () => void }) {
  const { id, card, me, state, givers, isMe } = useVisit()
  const { wallet: connected } = useAccounts()
  const gap = gapOf(state && planOf(state).short)
  const [way, setWay] = useState<Way>(DESK ? from : 'address')
  const current = bill && collection(card, state)
  const asked = bill ? usdcPlain(bill.ask) : parseUsdc6(ask) ? ask : undefined
  const [amount, setAmount] = useState(asked ?? ((cover && gap) || '10'))
  const [name, setName] = useState(() => { try { return localStorage.getItem(NAME_KEY) ?? '' } catch { return '' } })
  /** Someone who comes back to the link has perhaps done what it asks. */
  const given = givers.filter(g => isMe(g.who)).reduce((sum, g) => sum + g.total, 0n)
  const again = !!asked && given > 0n
  const [sent, setSent] = useState<{ hash: string; amount: bigint }>()
  /** A burn on another network, followed until the treasury has it. */
  const [burn, setBurn] = useState<string>()
  const [picked, setPicked] = useState<string>()
  const [broke, setBroke] = useState(false)
  const trip = useTrips(id).find(t => t.tx === burn)
  const action = useAction()
  const held = useUsdc(me)
  const wallet = injected()
  const network = FROM.find(n => n.name === picked) ?? FROM[0]
  const units = parseUsdc6(amount)
  const value = units === undefined ? undefined : units * 10n
  const who = name.trim()
  const tooLong = bytesIn(who) > NAME_MAX
  const abroad = way === 'network'
  const byWallet = bill ? `payout=${bill.o.id}&via=network` : `put=network${asked ? `&amount=${asked}` : ''}`
  const minimum = current && current.limit < LEAST6 * 10n ? 'Use Stellar for the last fraction of a cent.' : 'At least 0.01 between networks'
  const wrong = (bill && value && checkContribution(bill, current, value)) || (
    amount.trim() && value === undefined ? 'An amount above zero, with up to 6 decimals'
      : abroad ? (units !== undefined && units < LEAST6 ? minimum : undefined)
      : value !== undefined && value > MOST && (held ?? 0n) < value ? `This account holds ${usdc(held ?? 0n)}. The site can get you up to ${usdc(MOST, 0)} test USDC at a time.` : undefined)

  /** Whose money it is, or where it comes from when they have none. */
  const source = !me ? 'No wallet and no sign-up: you get the test USDC here.'
    : held === undefined ? `From ${short(me, 4, 4)}.`
    : held === 0n ? 'You get the test USDC here, free.'
    : held < (value ?? 0n) ? `Your account holds ${usdc(held)}. The rest you get here, free.`
    : `From ${short(me, 4, 4)}, which holds ${usdc(held)}.`

  // The network the visitor's wallet is on already, until they pick another.
  useEffect(() => {
    void wallet?.request({ method: 'eth_chainId' }).then(chain => {
      const on = FROM.find(n => n.chainId === Number(chain))
      if (on) setPicked(now => now ?? on.name)
    }, () => {})
  }, [wallet])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!value || !units || tooLong || wrong) return
    const check = bill && (async () => {
      const page = await readPage(id)
      const problem = checkContribution(bill, collection(page.card, page.state), value)
      if (problem) { refresh(id); throw new Error(problem) }
    })
    setBroke(false)
    if (!abroad) {
      await action.run(async say => {
        const { hash } = await putIn(id, value, who, say, check)
        setSent({ hash, amount: value })
        refresh(id)
      })
      return
    }
    if (!wallet) return
    await action.run(async say => {
      try {
        const fast = await fastFrom(network.domain)
        const from = await ready(wallet, network, network.tokenMessenger, units, say)
        await check?.()
        const tx = await send(wallet, network, from, network.tokenMessenger, burnData(burnFor(id, stellar.domain, network.usdc, units, who, fast)))
        follow({ treasury: id, from: network.name, tx, name: who, amount6: String(units), at: Date.now() })
        setBurn(tx)
        await mined(wallet, tx, 'The transfer failed on chain. The money is still in your wallet.').catch(error => {
          // Circle says when a burn is there. Only one that failed for good is let go.
          if (!(error instanceof Reverted)) return
          drop(tx)
          throw error
        })
      } catch (error) {
        setBroke(error instanceof Short)
        throw new Error(walletProblem(error), { cause: error })
      }
    })
  }

  if (sent || trip) {
    const got = sent?.amount ?? (trip?.in && trip.in.amount6 * 10n)
    const hash = sent?.hash ?? trip?.in?.hash
    const fee = trip?.in ? BigInt(trip.amount6) - trip.in.amount6 : 0n
    const network = trip && pocketInfo(trip.from)
    return (
      <GlassWindow title="Put money in" onClose={onClose}>
        <div className="done" aria-live="polite">
          <Route state={got ? 'done' : 'busy'} label={got ? 'Your money is in the pot' : `Your money is on its way from ${network?.label}`}
            from={network ? <World info={network} /> : <Avatar name={name} seed={me ?? ''} />} to={<Icon3D name={KINDS[card?.kind ?? 'cash'].icon} size={92} />} />
          {got ? (
            <>
              <h3>{usdcExact(got)} USDC is in{who && `, ${who}`}.</h3>
              <p>{fee > 0n && `Circle kept ${usdcExact(fee * 10n)} for the trip. `}Everyone with the link sees it. {hash && <Tx hash={hash}>Transaction</Tx>}</p>
            </>
          ) : trip && (
            <>
              <h3>{usdcExact(BigInt(trip.amount6) * 10n)} USDC is on its way</h3>
              <p>{trip.now} <Tx hash={trip.tx} pocket={trip.from}>Transaction on {network?.short}</Tx></p>
            </>
          )}
          <div className="form-foot">
            <button type="button" className="glass-button lm-rim" onClick={onClose} autoFocus>{got ? bill ? 'Back to bill' : 'Done' : 'Close, it carries on'}</button>
          </div>
        </div>
      </GlassWindow>
    )
  }

  return (
    <GlassWindow title={`Put money in ${card?.name ?? 'the pot'}`} onClose={onClose} className={bill ? 'bill-window' : undefined}>
      <div className="form">
        <Choice label="Pay with" quiet value={way} onPick={next => { setWay(next); action.clear() }} options={[
          ...(DESK ? [{ id: 'here' as const, name: connected ? 'Your wallet' : 'Free test USDC' }, { id: 'network' as const, name: 'Another network' }] : []),
          ...(!bill ? [{ id: 'address' as const, name: 'Stellar address' }] : []),
        ]} />

        {way === 'address' ? (
          <div className="address-card">
            <Qr text={id} label="QR code of the treasury’s address" />
            <div>
              <b>Send USDC on Stellar testnet</b>
              <code>{id}</code>
              <CopyButton value={id} name="address" withText="Copy" />
              <p className="form-note">It counts at once, without a name.</p>
            </div>
          </div>
        ) : abroad && !wallet ? (
          <NoWallet link={`${location.origin}${location.pathname}${treasuryHref(id)}?${byWallet}`} networks />
        ) : (
          <form className="form" style={{ padding: 0 }} onSubmit={submit}>
            {abroad ? <Picker label="Your USDC is on" value={network.name} onPick={setPicked} options={NETWORKS} disabled={!!action.busy} />
              : <p className="form-note">{again && <b>You have put in {usdc(given)} USDC already. </b>}{source}</p>}
            <Field label="Amount" note={bill ? 'Your contribution' : amount === asked ? 'What you are asked for' : undefined} big unit="USDC" inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); action.clear() }} disabled={!!action.busy} problem={wrong} autoFocus />
            {current && current.ask > 0n && value !== current.ask && <button type="button" className="more" disabled={!!action.busy} onClick={() => { setAmount(usdcPlain(current.ask)); action.clear() }}>Use {usdcExact(current.ask)} USDC</button>}
            {bill && <p className="form-note">The owner approved {usdcExact(bill.o.amount)} USDC to {shortOf(bill.o.payee)}{bill.o.payee.tag === 'Cctp' && ` on ${chainLabel(bill.o.payee.domain)}`}. They can still cancel.{abroad && ' Circle takes its fee from your contribution.'}</p>}
            {!asked && <Choice label="Quick amounts" quiet value={amount} onPick={setAmount} options={[...(gap ? [{ id: gap, name: `${gap} covers the plan` }] : []), ...AMOUNTS.map(a => ({ id: a, name: a }))]} />}
            <Field label="Your name" note="Optional. Everyone sees it." value={name} onChange={e => { setName(e.target.value); try { localStorage.setItem(NAME_KEY, e.target.value.trim()) } catch { /* Asked again next time. */ } }} placeholder="Rani" disabled={!!action.busy}
              problem={tooLong ? 'That name is too long' : undefined} />
            <div className="form-foot">
              <Submit icon={abroad ? Wallet : Coins} busy={action.busy} disabled={!value || !!wrong || tooLong || !canSign}>Put in {again && 'another '}{value ? `${usdcExact(value)} USDC` : ''}</Submit>
              {abroad && <p className="form-note">Your wallet signs on {network.short}. Testnet USDC only.</p>}
            </div>
            <Problem>{action.error}{action.error && broke && <> <External href={FAUCET}>Get testnet USDC</External></>}</Problem>
          </form>
        )}
      </div>
    </GlassWindow>
  )
}
