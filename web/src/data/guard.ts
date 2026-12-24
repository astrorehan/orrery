// What this site wants before it approves a payout for a treasury that a
// LetMeIn passkey owns: every payout waits in public first, and a guardian
// with a key of their own can stop it. Whoever takes the phone, or gets in
// with the spare key, could otherwise pay themselves at once. These are rules
// of the site. The treasury's contract does not ask for them, and it takes an
// approval that some other program had the passkey sign. Pure, so
// web/test/guard.test.ts checks it without a browser.

import type { HubState } from './model.ts'

/** How long everyone sees a payout before it can go, in seconds. */
export const NOTICES = { '0': 'None', '3600': '1 hour', '86400': '1 day', '259200': '3 days' }
export type Notice = keyof typeof NOTICES

/** Whether this is a notice a guardian can be named with. Links carry one, and a link can say anything. */
export const isWait = (seconds: number): boolean => seconds > 0 && Object.hasOwn(NOTICES, String(seconds))

/** An owner that is a contract (C…). On this site that is a LetMeIn account: no other contract can sign here. */
export const byPasskey = (owner: string): boolean => owner.startsWith('C')

const DAY = 86_400n
/**
 * Seconds one key alone must wait to replace the other. For a passkey it is
 * twice the week in which a new phone waits: an owner whose phone is stolen
 * gets back in before the thief can be rid of the guardian. The contract wants
 * it at least as long as the notice, and at most 30 days. One that is longer already stays.
 */
export const recoveryFor = ({ owner, recovery }: Pick<HubState, 'owner' | 'recovery'>): bigint => {
  const least = byPasskey(owner) ? 14n * DAY : 3n * DAY
  return recovery > least ? recovery : least
}

/** What a treasury lacks: `guardian`, `notice`, or `apart` when its guardian's key is one of this browser's own. */
export type Lack = 'guardian' | 'notice' | 'apart'

/** The first thing to do before this site approves a payout; nothing when all is well, or when no passkey owns it. */
export function lackOf(state: Pick<HubState, 'owner' | 'guardian' | 'notice'>, here: (address: string) => boolean): Lack | undefined {
  if (!byPasskey(state.owner)) return undefined
  if (!state.guardian) return 'guardian'
  if (state.guardian === state.owner || here(state.guardian)) return 'apart'
  return state.notice > 0n ? undefined : 'notice'
}

/**
 * Whether the site may approve a payout by this owner on what the chain says
 * now. The page the visitor looks at may be older, or come from elsewhere, so
 * an owner who is not the treasury's own is turned away before any rule is read.
 */
export function mayPlan(state: Pick<HubState, 'owner' | 'guardian' | 'notice'>, owner: string, here: (address: string) => boolean): string | undefined {
  if (state.owner !== owner) return 'This treasury has another owner now. Load the page again.'
  const lack = lackOf(state, here)
  return lack && LACK[lack]
}

export const LACK: Record<Lack, string> = {
  guardian: 'Name a guardian first: someone who can stop a payout if your phone is stolen.',
  notice: 'Payouts leave at once here, so nobody could stop one. Have them wait first: your guardian has to agree.',
  apart: 'Your guardian’s key is in this browser too, so whoever takes it has both. Remove them under People, and name someone with a key of their own.',
}
