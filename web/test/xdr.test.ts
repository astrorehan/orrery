import { test } from 'node:test'
import assert from 'node:assert/strict'
import { strkey, unstrkey, invocation, scval, toBase64 } from '../src/data/xdr.ts'

const HUB = 'CANUURID45SIBM446NJ2SJC66EBROEJ62S355F4ZRKISEFVQKIUV5UYK'
const ACCOUNT = 'GBUD4HPC7FKX77K3DSZ4M3VQVYE2YHGPABRYF2WONGR655YHVOGJH7RI'

test('strkey round-trips accounts and contracts', () => {
  assert.equal(strkey('G', unstrkey(ACCOUNT)), ACCOUNT)
  assert.equal(strkey('C', unstrkey(HUB)), HUB)
  assert.equal(strkey('G', new Uint8Array(32)), 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF')
})

test('a damaged address fails its checksum', () => {
  const bad = ACCOUNT.slice(0, 10) + (ACCOUNT[10] === 'A' ? 'B' : 'A') + ACCOUNT.slice(11)
  assert.throws(() => unstrkey(bad))
})

test('an invocation envelope carries the contract and function', () => {
  const envelope = invocation(ACCOUNT, HUB, 'quote_move', [{ symbol: 'vault' }, { symbol: 'arc' }, { i128: -10_000_000n }])
  const bytes = Uint8Array.from(atob(envelope), c => c.charCodeAt(0))
  assert.equal(new DataView(bytes.buffer).getUint32(0), 2, 'ENVELOPE_TYPE_TX')
  const text = new TextDecoder('latin1').decode(bytes)
  assert.ok(text.includes('quote_move') && text.includes('vault') && text.includes('arc'))
  assert.ok(toBase64(unstrkey(HUB)).length > 0)
})

test('SCVal decoding: a symbol-keyed map becomes an object', () => {
  // ScVal::Map { "a": U32(7), "b": Bool(true) }
  const w: number[] = []
  const u32 = (n: number) => w.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
  const sym = (s: string) => { u32(15); u32(s.length); for (const c of s) w.push(c.charCodeAt(0)); while (w.length % 4) w.push(0) }
  u32(17); u32(1); u32(2)
  sym('a'); u32(3); u32(7)
  sym('b'); u32(0); u32(1)
  const value = scval(toBase64(Uint8Array.from(w))) as Record<string, unknown>
  assert.deepEqual(value, { a: 7, b: true })
})
