// A treasury as this visitor sees it: what is in it, and what they may do.

import { activeOf, holds, useAccounts } from './account.ts'
import { HUB } from './config.ts'
import type { Card } from './desk.ts'
import type { Payee } from './model.ts'
import { roleOf, type Role } from './payouts.ts'
import { useTreasury, type Reading, type Snapshot } from './store.ts'

/** The live treasury's words, where the desk has none for it. */
const LIVE: Card = { name: 'The live treasury', about: 'An example, on seven networks.', kind: 'cash', goal: 0n }

export interface Visit extends Snapshot {
  role: Role
  /** The account this visitor signs with, once they have one. */
  me?: string
  /** Whether a giver or a payee is this visitor, by an account of theirs. */
  isMe: (who: Payee) => boolean
}

export function useVisit(reading: Reading = 'state'): Visit {
  const treasury = useTreasury(reading)
  const mine = useAccounts()
  return {
    ...treasury,
    card: treasury.card ?? (treasury.id === HUB.contractId ? LIVE : undefined),
    role: roleOf(treasury.state, address => holds(mine, address)),
    me: activeOf(mine),
    isMe: who => who.tag === 'Stellar' && holds(mine, who.address),
  }
}
