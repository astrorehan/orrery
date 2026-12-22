// An agreement to hold a key, as a link carries it (keys.ts). Pure, so
// web/test/agreement.test.ts checks it without a browser.

import { fromBase64, strkey, toBase64, unstrkey, type SignedConsent } from './xdr.ts'

/** The signed consent, and the payout notice it is for. */
export interface Agreement extends SignedConsent { notice: number }

/** Account, nonce, last ledger, notice and signature: 112 bytes, in base64 that an address can hold. */
export function packAgreement({ who, nonce, until, notice, signature }: Agreement): string {
  const bytes = new Uint8Array(112)
  const view = new DataView(bytes.buffer)
  bytes.set(unstrkey(who))
  view.setBigInt64(32, nonce)
  view.setUint32(40, until)
  view.setUint32(44, notice)
  bytes.set(signature, 48)
  return toBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

/** Undefined when the link was cut short. */
export function unpackAgreement(text: string): Agreement | undefined {
  if (!/^[\w-]{150}$/.test(text)) return undefined
  const bytes = fromBase64(text.replaceAll('-', '+').replaceAll('_', '/'))
  const view = new DataView(bytes.buffer)
  return { who: strkey('G', bytes.slice(0, 32)), nonce: view.getBigInt64(32), until: view.getUint32(40), notice: view.getUint32(44), signature: bytes.slice(48) }
}
