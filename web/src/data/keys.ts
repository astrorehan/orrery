// The treasury's two keys, held by two people. Naming a guardian, or a new
// owner, takes the signature of whoever asks and of whoever is named, and
// those two are rarely at one screen. So the one who is named agrees in their
// own browser, and their signature goes back in a link: good for that one
// change of that one treasury, once, for a week, and only together with the
// signature of whoever asked.

import { packAgreement, type Agreement } from './agreement.ts'
import { landed } from './desk.ts'
import { AuthError } from './rpc.ts'
import { agree, call, type OnStage, type Sent } from './signer.ts'
import type { Arg } from './xdr.ts'

export type Key = 'guardian' | 'owner'
export const isKey = (text: string | null): text is Key => text === 'guardian' || text === 'owner'

/** How long everyone sees a payout before it can go, in seconds. */
export const NOTICES = { '0': 'None', '3600': '1 hour', '86400': '1 day', '259200': '3 days' }
export type Notice = keyof typeof NOTICES

/** Seconds one key alone must wait to replace the other, on a treasury opened here. The contract wants it at least as long as the notice. */
export const RECOVERY = 259_200n

/** The call that both sign. A new owner is proposed: the present one has the recovery delay to object. */
const change = (key: Key, notice: number): [fn: string, args: (who: string) => Arg[]] => key === 'guardian'
  ? ['set_guardian', who => [{ address: who }, { u64: BigInt(notice) }, { u64: RECOVERY }]]
  : ['propose_owner', who => [{ address: who }]]

/** Agree to hold a key of this treasury. Returns what to send back. */
export async function agreeTo(treasury: string, key: Key, notice: number, onStage?: OnStage): Promise<string> {
  const [fn, args] = change(key, notice)
  return packAgreement({ ...await agree(treasury, fn, args, onStage), notice })
}

/** Name whoever agreed: `by` is the owner for a guardian, the guardian for a new owner. */
export async function nameKey(treasury: string, key: Key, by: string, { notice, ...agreed }: Agreement, onStage?: OnStage): Promise<Sent> {
  const [fn, args] = change(key, notice)
  try {
    return landed(await call(treasury, fn, () => args(agreed.who), { as: by, with: agreed, onStage }), 'Naming them')
  } catch (error) {
    if (error instanceof AuthError) throw new Error('That link is too old, or was used already. Ask for a new one.', { cause: error })
    throw error
  }
}

/** The owner alone asks to drop the guardian. It applies after the recovery delay. */
export const dropGuardian = async (treasury: string, owner: string, onStage?: OnStage): Promise<Sent> =>
  landed(await call(treasury, 'propose_guardian', () => [{ none: true }], { as: owner, onStage }), 'Asking for it')

/** The owner takes back a change that is waiting, or refuses the guardian's. */
export const withdrawChange = async (treasury: string, owner: string, key: Key, onStage?: OnStage): Promise<Sent> =>
  landed(await call(treasury, 'withdraw_proposal', () => [{ symbol: key }], { as: owner, onStage }), 'Withdrawing it')

/** Anyone applies a change that has waited long enough. */
export const applyChange = async (treasury: string, key: Key, onStage?: OnStage): Promise<Sent> =>
  landed(await call(treasury, 'apply_proposal', () => [{ symbol: key }], { onStage }), 'Applying it')
