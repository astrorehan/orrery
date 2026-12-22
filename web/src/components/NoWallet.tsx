// No Ethereum wallet in this browser. On a computer: a code for the wallet on
// the visitor's phone. On a phone: where to open the page instead.

import { Wallet } from 'lucide-react'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Qr } from './Qr.tsx'
import '../styles/form.css'

/** A mouse and a hover: a computer, where a code to scan with a phone helps. */
const DESKTOP = typeof window !== 'undefined' && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches

export function NoWallet({ link }: { link: string }) {
  return (
    <div className="address-card">
      {DESKTOP ? <Qr text={link} label="QR code of this page" /> : <Wallet size={26} aria-hidden="true" />}
      <div>
        <b>{DESKTOP ? 'Scan with your phone’s wallet' : 'Open this in your wallet’s browser'}</b>
        <p className="form-note">No Ethereum wallet in this browser.</p>
        <CopyButton value={link} name="link" withText="Copy link" />
      </div>
    </div>
  )
}
