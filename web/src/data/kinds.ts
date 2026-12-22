// What a treasury is for. The desk stores one of three kinds with its name;
// each has its own picture and its own first question.

import type { IconName } from '../components/Icon3D.tsx'
import type { Kind } from './desk.ts'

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
  cash: { name: 'Shared cash', icon: 'vault', line: 'A club’s or a team’s money', example: 'Comet Club', about: 'Dues in, hosting and stipends out', plan: [''] },
}
export const KIND_IDS = Object.keys(KINDS) as Kind[]
