// The visitor's account: the one this browser made, its balance and its key,
// or a wallet of their own; and a LetMeIn account to own treasuries with.

import { useEffect, useState } from 'react'
import { KeyRound, Wallet } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Account, External } from './Bits.tsx'
import { Avatar } from './Avatar.tsx'
import { Field, Problem, Submit } from './Form.tsx'
import { Icon3D } from './Icon3D.tsx'
import { LetMeIn } from './LetMeIn.tsx'
import { activeOf, connectWallet, create, disconnectWallet, hasWallet, markKept, restore, secret, useAccounts } from '../data/account.ts'
import { usdc } from '../data/format.ts'
import { canSign, usdcOf } from '../data/signer.ts'
import '../styles/account.css'

const WALLET_HOME = 'https://docs.varialwallet.com/'

/** An account's test USDC, read when it is shown. */
export function useUsdc(address?: string, again?: unknown): bigint | undefined {
  const [held, setHeld] = useState<{ of: string; usdc: bigint }>()
  useEffect(() => {
    if (!address) return
    const controller = new AbortController()
    usdcOf(address, controller.signal).then(usdc => setHeld({ of: address, usdc: usdc ?? 0n }), () => {})
    return () => controller.abort()
  }, [address, again])
  return held && held.of === address ? held.usdc : undefined
}

export function AccountWindow({ onClose }: { onClose: () => void }) {
  const accounts = useAccounts()
  const me = activeOf(accounts)
  const held = useUsdc(me)
  const [wallet, setWallet] = useState<boolean>()
  const [seed, setSeed] = useState('')
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string>()
  useEffect(() => { void hasWallet().then(setWallet, () => setWallet(false)) }, [])
  const attempt = (job: () => Promise<unknown>) => { setProblem(undefined); job().catch(e => setProblem((e as Error).message)) }

  return (
    <GlassWindow title="Your account" onClose={onClose} className="account">
      <div className="form">
        {me ? (
          <div className="account-card">
            <Avatar seed={me} size={62} />
            <div>
              <b>{accounts.wallet ? 'Your wallet' : 'Test account in this browser'}</b>
              <span className="account-line"><Account address={me} /><CopyButton value={me} name="address" /></span>
            </div>
            <p className="num">{held === undefined ? '…' : usdc(held)}<small>USDC</small></p>
          </div>
        ) : (
          <div className="account-card">
            <Icon3D name="key" size={62} />
            <div><b>No sign-up</b><span className="account-line">A test account is made here the first time you do something.</span></div>
          </div>
        )}

        {accounts.browser && !accounts.wallet && (
          <div className="account-key">
            <p><b>Its key lives only in this browser.</b> Whoever has the key is you, so keep a copy somewhere safe and give it to no one.</p>
            <div className="form-foot">
              <CopyButton value={secret() ?? ''} name="secret key" withText="Copy the key" onCopied={markKept} />
              {!asking && <button type="button" className="more" onClick={() => setAsking(true)}>Use another key</button>}
            </div>
          </div>
        )}
        {(asking || !accounts.browser) && !accounts.wallet && (
          asking ? (
            <form className="account-restore" onSubmit={e => { e.preventDefault(); attempt(async () => { await restore(seed.trim()); setSeed(''); setAsking(false) }) }}>
              <Field label="Secret key" type="password" value={seed} onChange={e => setSeed(e.target.value)} placeholder="S…" spellCheck={false}
                note={accounts.browser ? 'Replaces the account above' : undefined} />
              <Submit icon={KeyRound} disabled={!seed.trim()}>Use this key</Submit>
            </form>
          ) : (
            <div className="form-foot">
              <button type="button" className="glass-button lm-rim head-action" disabled={!canSign} onClick={() => attempt(create)}>Make one now</button>
              <button type="button" className="more" onClick={() => setAsking(true)}>I have a key</button>
            </div>
          )
        )}

        <div className="account-wallet">
          <Wallet size={20} aria-hidden="true" />
          <span><b>Varial wallet</b><small>Freighter, by its new name</small></span>
          {accounts.wallet
            ? <button type="button" className="glass-button lm-rim head-action" onClick={disconnectWallet}>Disconnect</button>
            : wallet
              ? <button type="button" className="glass-button lm-rim head-action" onClick={() => attempt(connectWallet)}>Connect</button>
              : wallet === false && <External href={WALLET_HOME}>Not in this browser</External>}
        </div>
        <Problem>{problem ?? (canSign ? undefined : 'This page can sign only over https.')}</Problem>
        {canSign && <LetMeIn />}
      </div>
    </GlassWindow>
  )
}
