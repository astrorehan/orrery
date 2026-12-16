import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accountKey, contractEvent, envelope, invocation, scval, signaturePayload, strkey, toBase64, transaction, transactionResultCode, trustline, trustlineKey, unstrkey } from '../src/data/xdr.ts'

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

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), c => c.charCodeAt(0))

test('a signed envelope ends with one decorated signature', () => {
  const tx = transaction({ source: ACCOUNT, contract: HUB, fn: 'move_funds', args: [{ address: ACCOUNT }], fee: 1234, seq: 42n, maxTime: 1_800_000_000n, auth: [new Uint8Array(8)], resources: new Uint8Array(12) })
  const view = new DataView(tx.buffer)
  assert.equal(view.getUint32(36), 1234, 'fee after the source account')
  assert.equal(view.getBigUint64(40), 42n, 'sequence number')
  assert.equal(view.getUint32(48), 1, 'PRECOND_TIME')
  const hint = unstrkey(ACCOUNT).slice(28)
  const signed = bytesOf(envelope(tx, [{ hint, signature: new Uint8Array(64).fill(7) }]))
  const tail = new DataView(signed.buffer, signed.length - 76)
  assert.equal(new DataView(signed.buffer).getUint32(0), 2, 'ENVELOPE_TYPE_TX')
  assert.equal(signed.length, 4 + tx.length + 4 + 4 + 4 + 64)
  assert.equal(tail.getUint32(0), 1, 'one signature')
  assert.deepEqual(signed.slice(signed.length - 72, signed.length - 68), hint)
  assert.equal(tail.getUint32(8), 64, 'signature length')
  const payload = signaturePayload(new Uint8Array(32).fill(1), tx)
  assert.equal(payload.length, 32 + 4 + tx.length)
  assert.equal(new DataView(payload.buffer).getUint32(32), 2)
})

test('an account ledger key is the account type, the key type and the key', () => {
  const key = bytesOf(accountKey(ACCOUNT))
  assert.equal(key.length, 40)
  assert.deepEqual(key.slice(8), unstrkey(ACCOUNT))
})

test('a contract event decodes its emitter, topics and data', () => {
  // ContractEvent { ext: 0, contractID: HUB, type: CONTRACT, v0 { topics: [Symbol("rejected"), Address(ACCOUNT)], data: U32(101) } }
  const w: number[] = []
  const u32 = (n: number) => w.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
  const raw = (b: Uint8Array) => w.push(...b)
  u32(0); u32(1); raw(unstrkey(HUB)); u32(1); u32(0); u32(2)
  u32(15); u32(8); for (const c of 'rejected') w.push(c.charCodeAt(0))
  u32(18); u32(0); u32(0); raw(unstrkey(ACCOUNT))
  u32(3); u32(101)
  const event = contractEvent(toBase64(Uint8Array.from(w)))
  assert.equal(event.contract, HUB)
  assert.deepEqual(event.topics, ['rejected', ACCOUNT])
  assert.equal(event.data, 101)
})

test('a transaction result gives its code after the fee', () => {
  const w = new Uint8Array(12)
  new DataView(w.buffer).setInt32(8, -5)
  assert.equal(transactionResultCode(toBase64(w)), -5)
})

test('a trustline transaction holds one changeTrust for USDC with no limit', () => {
  const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'
  const tx = trustline({ source: ACCOUNT, seq: 7n, code: 'USDC', issuer: ISSUER })
  const view = new DataView(tx.buffer)
  // source 36, fee 4, seq 8, PRECOND_NONE 4, MEMO_NONE 4, one op 4, no op source 4
  assert.equal(view.getUint32(64), 6, 'CHANGE_TRUST')
  assert.equal(view.getUint32(68), 1, 'ASSET_TYPE_CREDIT_ALPHANUM4')
  assert.equal(new TextDecoder().decode(tx.slice(72, 76)), 'USDC')
  assert.deepEqual(tx.slice(80, 112), unstrkey(ISSUER))
  assert.equal(view.getBigUint64(112), 0x7fffffffffffffffn, 'limit')
  assert.equal(tx.length, 124, 'ends with ext v0')
  const key = bytesOf(trustlineKey(ACCOUNT, 'USDC', ISSUER))
  assert.equal(new DataView(key.buffer).getUint32(0), 1, 'TRUSTLINE')
  assert.equal(key.length, 4 + 36 + 4 + 4 + 36)
})
