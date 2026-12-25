// The visitor's LetMeIn account (https://github.com/astrorehan/letmein): a
// Stellar account that is a contract. A passkey opens it, and a login is its
// spare key when the phone is gone. Here it can own treasuries, be paid by
// one, and send that USDC on. This file is what the browser remembers of it, as text: pure, so
// web/test/letmein.test.ts checks it without a browser. What needs the package,
// and with it Stellar's SDK, is in letmein-key.ts and loads when it is used.

import type { Claim, Home } from 'letmein-stellar'
import type { Passkey } from 'letmein-stellar/browser'
import { parseUsdc6 } from './wallet.ts'
import { fromBase64, isStrkey, toBase64 } from './xdr.ts'

/** An account, this browser's passkey, and what that passkey is to the account: `rule` once it is in, `claim` while it waits. */
export interface LetMeInKey { home: Home; passkey: Passkey; rule?: number; claim?: Claim }

/** A name LetMeIn's directory takes: 3 to 20 letters and digits, with single dashes between them. */
export const isName = (text: string): boolean => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(text) && text.length >= 3 && text.length <= 20

/**
 * Google's keys on Stellar wait a day before any contract believes them, and
 * the ones Orrery reads were posted on 24 December. Until then an account can
 * be opened with a Google login, but not asked for with one.
 */
export const GOOGLE_FROM = Date.parse('2026-12-25T17:03:24Z')
const FROM = '25 December 2026, 17:04 UTC'
/** What to tell someone who wants Google as the spare key, while it cannot get anyone back in yet. */
export const notYet = (lost: boolean, now = Date.now()): string | undefined => now >= GOOGLE_FROM ? undefined
  : lost ? `Google logins can ask for an account from ${FROM}: Google’s keys wait a day on Stellar’s testnet first.`
  : `You can open the account now. Getting back in with Google works on testnet from ${FROM}.`

/** What is wrong with sending `amount` to `to` from an account that holds `held`. Nothing is said of a field that is still empty. */
export function sendProblem(from: string, to: string, amount: string, held?: bigint): { to?: string; amount?: string } {
  const units = parseUsdc6(amount)
  return {
    to: !to ? undefined : to === from ? 'That is this account'
      : to.startsWith('0x') ? 'From here it goes to Stellar addresses only' : !isStrkey(to, 'G', 'C') ? 'Not a Stellar address: it starts with G or C' : undefined,
    amount: !amount.trim() ? undefined : units === undefined ? 'An amount above zero, with up to 6 decimals'
      : held !== undefined && units * 10n > held ? 'The account does not hold that much' : undefined,
  }
}

/** Bytes in JSON, under a name no account or passkey uses. */
export const toText = (key: LetMeInKey): string =>
  JSON.stringify(key, (_, value: unknown) => value instanceof Uint8Array ? { base64: toBase64(value) } : value)
export const fromText = (text: string): LetMeInKey =>
  JSON.parse(text, (_, value: unknown) => value && typeof value === 'object' && 'base64' in value ? fromBase64(value.base64 as string) : value) as LetMeInKey
