// USDC on its way to a treasury from another network, as Circle's CCTP V2
// writes it. ts/test/wallet.test.ts checks this against the codec the agents
// use (ts/cctp.ts), on a message Circle signed.

import { unstrkey } from './xdr.ts'
import type { Burn } from './wallet.ts'

/** Under this, a transfer between networks is mostly its own fees, and no relayer carries it. In USDC with 6 decimals. */
export const LEAST6 = 10_000n

/** What Circle asks for a signature within seconds: its finality, and its fee in hundredths of a percent. */
export interface Fast { finality: number; bps: number }

/** The most Circle may keep of an amount: twice what it asks now, so a small change on the way holds nothing up. */
export const feeCap = (amount6: bigint, bps: number) => (amount6 * BigInt(Math.ceil(bps * 100)) / 1_000_000n + 1n) * 2n

/** A burn only this treasury can collect. The desk reads the giver's name from what travels with it. */
export const burnFor = (treasury: string, domain: number, usdc: string, amount6: bigint, name: string, fast: Fast): Burn => ({
  amount6, usdc, domain, to: unstrkey(treasury), maxFee6: feeCap(amount6, fast.bps), finality: fast.finality,
  hook: new TextEncoder().encode(`name${name}`),
})

export interface Arrival {
  nonce: Uint8Array
  /** What the treasury receives: the amount burned, less Circle's fee. */
  amount6: bigint
  /** The Stellar ledger it can still be collected in; 0 for no limit. Circle signs again after it. */
  until: number
}

const NONCE_AT = 12
/** After the header (148 bytes): the burn's version and token, then these. */
const RECIPIENT_AT = 184
const AMOUNT_AT = 216
const FEE_AT = 312
const EXPIRES_AT = 344
const HOOK_AT = 376

/** What a message brings to `treasury`; undefined for a message about anything else. */
export function arrivalOf(message: Uint8Array, treasury: string): Arrival | undefined {
  const word = (at: number) => message.subarray(at, at + 32)
  const uint = (at: number) => word(at).reduce((n, byte) => n << 8n | BigInt(byte), 0n)
  const to = unstrkey(treasury)
  if (message.length < HOOK_AT || !word(RECIPIENT_AT).every((byte, i) => byte === to[i])) return undefined
  return { nonce: message.slice(NONCE_AT, NONCE_AT + 32), amount6: uint(AMOUNT_AT) - uint(FEE_AT), until: Number(uint(EXPIRES_AT)) }
}
