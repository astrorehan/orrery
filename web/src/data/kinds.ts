// What a treasury is for. The site shows three kinds. A bill is a pool
// with a number of shares, stored on the desk alongside its name.

import type { IconName } from '../components/Icon3D.tsx'
import type { Card, Kind } from './desk.ts'

export const KINDS: Record<Kind, {
  name: string
  icon: IconName
  /** What it is, under its name. */
  line: string
  /** Names it might have. */
  example: string
  about: string
  /** Asks for a goal when it is opened. */
  goal?: string
  /** Labels a plan starts with. */
  plan: string[]
}> = {
  pool: { name: 'Chip in', icon: 'tin', line: 'Collect from everyone in the group', example: 'Team Halley', about: 'Our entry fee and the train tickets', goal: 'To collect', plan: ['Entry fee'] },
  prizes: { name: 'Prizes', icon: 'trophy', line: 'Show the prizes, then pay the winners', example: 'Comet Cup', about: 'Prizes for our spring hackathon', goal: 'Prizes in all', plan: ['1st place', '2nd place', '3rd place'] },
  cash: { name: 'Payments', icon: 'vault', line: 'Pay once or on a schedule, for yourself or a team', example: 'My payments', about: 'Send money home every Friday', plan: [''] },
}
export const KIND_IDS = Object.keys(KINDS) as Kind[]

/** The desk lists up to 64 individual contributors. */
export const PEOPLE_MAX = 64

/** `kind` is a free-form symbol on the desk. Keep the number of contributions
 *  with the goal so every visitor can work out the split from the same read. */
export function sharesFrom(kind: string): number | undefined {
  const count = Number(/^split_([1-9]\d?)$/.exec(kind)?.[1])
  return count <= PEOPLE_MAX ? count : undefined
}

export const kindOfCard = (card: Card) => card.kind === 'pool' && card.shares ? `split_${card.shares}` : card.kind
