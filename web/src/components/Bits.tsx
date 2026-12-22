// Small pieces every page uses: outbound links, transaction links, law codes
// and a clock that follows the ledger.

import { useEffect, useState, type ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { lawCode, stellarAccount, txUrl } from '../data/config.ts'
import { countdown, short, shortHash } from '../data/format.ts'

export function External({ href, children, className = '', label }: { href: string; children: ReactNode; className?: string; label?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`ext ${className}`} title={label}>
      {children}<ArrowUpRight size={14} aria-hidden="true" />
    </a>
  )
}

/** A transaction on Stellar (or on the pocket's EVM chain for 0x hashes). */
export function Tx({ hash, pocket, children }: { hash: string; pocket?: string; children?: ReactNode }) {
  return <External href={txUrl(hash, pocket)} className={children ? '' : 'mono'} label={`Transaction ${hash}`}>{children ?? shortHash(hash)}</External>
}

export function Account({ address }: { address: string }) {
  return <External href={stellarAccount(address)} className="mono" label={address}>{short(address, 4, 4)}</External>
}

/** A refusal: its code and what it says, e.g. `301 That would not help`. The docs show the contract's `name` for it instead. */
export function Code({ code, named }: { code: number; named?: boolean }) {
  const info = lawCode(code)
  return (
    <span className={`code law-${Math.floor(code / 100)}`} title={info.meaning.replaceAll('`', '') || undefined}>
      <b>{code}</b>{named ? info.name : info.say}
    </span>
  )
}

/** Unix seconds on the ledger's clock, ticking once a second. */
export function useLedgerNow(offset: number): number {
  const [now, setNow] = useState(() => Date.now() / 1000 + offset)
  useEffect(() => {
    const tick = () => setNow(Date.now() / 1000 + offset)
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [offset])
  return now
}

/** Seconds left until `deadline` (ledger time), as `4:05`; `overdue` once it passes. */
export function Countdown({ deadline, offset, done = 'due now' }: { deadline: number; offset: number; done?: string }) {
  const now = useLedgerNow(offset)
  const left = deadline - now
  return <span className="num">{left > 0 ? countdown(left) : done}</span>
}

/** A code's meaning from errors.rs, with its `backticked` names set as code. */
export function Meaning({ text }: { text: string }) {
  return <>{text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</>
}
