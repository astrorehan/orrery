// An agreement to hold a key travels in a link: what is packed must come back
// the same, and a link that lost its end must not pass for one.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { packAgreement, unpackAgreement, type Agreement } from '../src/data/agreement.ts'
import { strkey } from '../src/data/xdr.ts'

const agreement: Agreement = {
  who: strkey('G', Uint8Array.from({ length: 32 }, (_, i) => i * 7)),
  nonce: -4_611_686_018_427_387_905n,
  until: 4_102_444_800,
  notice: 259_200,
  signature: Uint8Array.from({ length: 64 }, (_, i) => 255 - i),
}

test('an agreement survives its link, whatever its bytes', () => {
  const text = packAgreement(agreement)
  assert.match(text, /^[\w-]{150}$/, 'nothing in it needs escaping in an address')
  assert.deepEqual(unpackAgreement(text), agreement)
  assert.deepEqual(unpackAgreement(new URLSearchParams(`be=guardian&agreed=${text}`).get('agreed')!), agreement)
})

test('a link cut short is no agreement', () => {
  const text = packAgreement(agreement)
  for (const cut of ['', text.slice(0, -1), text.slice(0, 40), text + 'A', text.replace(/.$/, ' ')]) assert.equal(unpackAgreement(cut), undefined)
})
