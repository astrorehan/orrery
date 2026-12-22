// Names for the accounts a treasury's lists show: the visitor's own, its owner
// and guardian, and, for the live treasury, the project's agents and the
// accounts its recorded runs used.

import { useMemo } from 'react'
import { AGENT_ACCOUNTS } from './config.ts'
import { breakerMover, challengeRun, injectionRun, passkeyRun, venueRun } from './evidence.ts'
import { calledNow, guardiansOff, settledAtOnce, type Words } from './history.ts'
import type { ChainEvent } from './model.ts'
import { useVisit } from './visit.ts'

const PILOT = 'Pilot, this project’s helper'

const KNOWN: [string | undefined, string][] = [
  [AGENT_ACCOUNTS.pilot, PILOT],
  [AGENT_ACCOUNTS.relayer, 'Relayer, this project’s helper'],
  [challengeRun()?.attacker, 'Challenge run'],
  [injectionRun()?.mover, 'Injection demo'],
  [venueRun()?.move?.mover, 'Yield payout run'],
  [breakerMover(), 'Breaker drill'],
  [passkeyRun()?.previousOwner, 'Owner key, before the passkey'],
]

/**
 * The Pilot's account when deployments.json does not name it, from the
 * console's agent log: the helper of an event whose transaction the log
 * reports as the Pilot's.
 */
function pilotAccount(agents: string[] | null, events: ChainEvent[]): string | undefined {
  if (AGENT_ACCOUNTS.pilot) return undefined
  // The log holds only the lines since the agents last started, so a tip
  // claim names the Pilot too: both events carry the mover first.
  const hashes = new Set((agents ?? []).flatMap(line => /pilot: (?:moved|claimed) .*stellar tx ([0-9a-f]{64})/.exec(line)?.[1] ?? []))
  return hashes.size ? events.find(e => (e.name === 'moved' || e.name === 'tip_claimed') && hashes.has(e.txHash))?.topics[0] as string | undefined : undefined
}

export function useNames(): Map<string, string> {
  const { agents, events, me, state, givers } = useVisit()
  const owner = state?.owner
  const guardian = state?.guardian
  return useMemo(() => {
    const names = [
      ...KNOWN, [pilotAccount(agents, events), PILOT],
      ...givers.map(g => [g.who.address, g.name] as const),
      [owner, 'Owner'], [guardian, 'Guardian'], [me, me && me === owner ? 'You, the owner' : 'You'],
    ] as [string | undefined, string][]
    return new Map(names.filter((entry): entry is [string, string] => !!entry[0] && !!entry[1]))
  }, [agents, events, me, owner, guardian, givers])
}

/** What the lines of a treasury's history need besides the events (describe). */
export function useWords(): Words {
  const { events, labels, givers } = useVisit()
  return useMemo(() => ({ atOnce: settledAtOnce(events), off: guardiansOff(events), labels, called: calledNow(givers) }), [events, labels, givers])
}
