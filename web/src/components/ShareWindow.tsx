// The link that lets others in: whoever has it sees the treasury and can put
// money in. It carries no key.

import { Coins, Eye, Lock } from 'lucide-react'
import { GlassWindow } from '../lumen/components/Glass.tsx'
import { CopyButton } from '../lumen/components/Copy.tsx'
import { Qr } from './Qr.tsx'
import { treasuryHref } from '../data/route.ts'
import { useVisit } from '../data/visit.ts'

export const linkTo = (id: string) => `${window.location.origin}${window.location.pathname}${treasuryHref(id)}`

export function ShareWindow({ onClose, opened }: { onClose: () => void; opened?: boolean }) {
  const { id, card, role } = useVisit()
  const link = linkTo(id)
  return (
    <GlassWindow title={opened ? `${card?.name ?? 'It'} is open` : 'Share'} onClose={onClose}>
      <div className="form">
        <div className="address-card">
          <Qr text={link} label="QR code of the link" />
          <div>
            <b>{opened ? 'Send this to your group' : 'One link for everyone'}</b>
            <code>{link}</code>
            <CopyButton value={link} name="link" withText="Copy link" />
          </div>
        </div>
        <ul className="can">
          <li><Eye size={18} aria-hidden="true" />See the pot, the plan and every payment</li>
          <li><Coins size={18} aria-hidden="true" />Put money in</li>
          <li className="cannot"><Lock size={18} aria-hidden="true" />Not send money out: only {role === 'owner' ? 'you' : 'the owner'} can</li>
        </ul>
      </div>
    </GlassWindow>
  )
}
