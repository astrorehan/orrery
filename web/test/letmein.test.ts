// What this browser remembers of a LetMeIn account, bytes and all.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GOOGLE_FROM, fromText, isName, notYet, sendProblem, toText, type LetMeInKey } from '../src/data/letmein.ts'

const bytes = (n: number, from: number) => Uint8Array.from({ length: n }, (_, i) => (from + i * 13) % 256)
const home: LetMeInKey['home'] = { name: 'ada', realm: 'practice', account: 'C1', guardian: 'C2', identity: bytes(32, 5), wait: 12 }

test('a LetMeIn account comes back from storage as it went in', () => {
  const inside: LetMeInKey = { home, passkey: { id: 'abc', key: bytes(65, 4) }, rule: 0 }
  assert.deepEqual(fromText(toText(inside)), inside)
  const asking: LetMeInKey = { home, passkey: { id: 'abc', key: bytes(65, 4) }, claim: { epoch: 2, newest: 3 } }
  assert.deepEqual(fromText(toText(asking)), asking)
  assert.equal(fromText(toText(asking)).rule, undefined, 'a phone that still waits is not in')
})

test('only a name the directory would take is asked for', () => {
  for (const name of ['ada', 'ada-2', 'a-b-c', 'a'.repeat(20), '007']) assert.ok(isName(name), name)
  for (const name of ['', 'ab', '-ada', 'ada-', 'a--b', '---', 'Ada', 'a_b', 'a b', 'ádá', 'a'.repeat(21)]) assert.ok(!isName(name), name)
})

test('until Google’s keys count, the site says from when a Google login gets someone back in', () => {
  for (const lost of [true, false]) {
    assert.match(notYet(lost, GOOGLE_FROM - 1) ?? '', /25 December 2026, 17:04 UTC/)
    assert.equal(notYet(lost, GOOGLE_FROM), undefined)
  }
})

test('USDC leaves a LetMeIn account only for another Stellar address, and no more than it holds', () => {
  const me = 'CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP'
  const friend = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'
  const held = 2_0000000n
  assert.deepEqual(sendProblem(me, '', '', held), { to: undefined, amount: undefined }, 'an empty form has no problem yet')
  assert.deepEqual(sendProblem(me, friend, '2', held), { to: undefined, amount: undefined })
  assert.match(sendProblem(me, me, '1', held).to ?? '', /this account/)
  assert.match(sendProblem(me, '0x' + '1'.repeat(40), '1', held).to ?? '', /Stellar addresses only/)
  assert.match(sendProblem(me, friend.slice(0, -1) + 'A', '1', held).to ?? '', /Not a Stellar address/, 'a typing mistake breaks the checksum')
  assert.match(sendProblem(me, friend, '2.000001', held).amount ?? '', /does not hold/)
  for (const amount of ['0', 'two', '-1', '1.0000001']) assert.match(sendProblem(me, friend, amount, held).amount ?? '', /above zero/, amount)
  assert.equal(sendProblem(me, friend, '5').amount, undefined, 'before the balance is known, the contract decides')
})
