// The link that lets others in: whoever has it sees the treasury and can put
// money in. It carries no key. It can ask for an amount, so that whoever is
// asked finds it filled in.

import { useState } from 'react'
import { Coins, Eye, Lock } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { Field } from './Form.tsx'
import { PassOn } from './PassOn.tsx'
import { Qr } from './Qr.tsx'
import { useAccounts } from '../data/account.ts'
import { usdcPlain } from '../data/format.ts'
import { treasuryHref, type SectionId } from '../data/route.ts'
import { useVisit } from '../data/visit.ts'
import { parseUsdc6 } from '../data/wallet.ts'

export const linkTo = (id: string, section?: SectionId) => `${window.location.origin}${window.location.pathname}${treasuryHref(id, section)}`

export function ShareWindow({ onClose, opened }: { onClose: () => void; opened?: boolean }) {
  const { id, card, role, state } = useVisit()
  const { browser, kept } = useAccounts()
  const [ask, setAsk] = useState('')
  const units = parseUsdc6(ask)
  const wrong = !!ask.trim() && !units
  const link = `${linkTo(id)}${units ? `?put&amount=${usdcPlain(units * 10n)}` : ''}`
  /** The owner's key is in this browser and nowhere else. */
  const only = !!browser && !kept && browser === state?.owner
  return (
    <GlassWindow title={opened ? `${card?.name ?? 'It'} is open` : 'Share'} onClose={onClose}>
      <div className="form">
        <div className="address-card" inert={wrong}>
          <Qr text={link} label="QR code of the link" />
          <div>
            <b>{opened ? 'Send this to your group' : 'One link for everyone'}</b>
            <code>{link}</code>
            <PassOn link={link} name="link" copy="Copy link" />
          </div>
        </div>
        <Field label="Ask each of them for" note="Optional" unit="USDC" inputMode="decimal" value={ask} onChange={e => setAsk(e.target.value)} placeholder="5.00" problem={wrong ? 'An amount above zero, or leave this empty to ask for none' : undefined} />
        <ul className="can">
          <li><Eye size={18} aria-hidden="true" />See the pot, the plan and every payment</li>
          <li><Coins size={18} aria-hidden="true" />Put money in</li>
          <li className="cannot"><Lock size={18} aria-hidden="true" />Not choose who gets paid: only {role !== 'owner' ? 'the owner can' : only ? 'you can, from this browser' : 'you can'}</li>
        </ul>
      </div>
    </GlassWindow>
  )
}
