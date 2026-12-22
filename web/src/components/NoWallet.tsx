// No Ethereum wallet in this browser. On a computer: a code for the wallet on
// the visitor's phone. On a phone: where to open the page instead.

import { Wallet } from 'lucide-react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Qr } from './Qr.tsx'
import { World } from './World.tsx'
import { FROM } from '../data/config.ts'
import '../styles/form.css'

/** A mouse and a hover: a computer, where a code to scan with a phone helps. */
const DESKTOP = typeof window !== 'undefined' && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches

/** `networks`: also from which ones a wallet can send. */
export function NoWallet({ link, networks }: { link: string; networks?: boolean }) {
  return (
    <div className="address-card">
      {DESKTOP ? <Qr text={link} label="QR code of this page" /> : <Wallet size={26} aria-hidden="true" />}
      <div>
        <b>{DESKTOP ? 'Scan with your phone’s wallet' : 'Open this in your wallet’s browser'}</b>
        <p className="form-note">No Ethereum wallet in this browser.</p>
        {networks && <span className="from-worlds" role="img" aria-label={`From ${FROM.map(n => n.label).join(', ')}`}>{FROM.map(n => <World key={n.name} info={n} size={30} />)}</span>}
        <CopyButton value={link} name="link" withText="Copy link" />
      </div>
    </div>
  )
}
