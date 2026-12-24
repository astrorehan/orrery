// What the site wants before it approves a payout for a treasury that a passkey owns.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LACK, NOTICES, isWait, lackOf, mayPlan, recoveryFor } from '../src/data/guard.ts'

const [KEY, PASSKEY, OTHER] = ['G1', 'C1', 'G2']
const nobody = () => false
const DAY = 86_400n

test('a passkey’s treasury lacks something until it has a wait and a guardian', () => {
  const at = (notice: bigint, guardian?: string) => lackOf({ owner: PASSKEY, notice, guardian }, nobody)
  assert.equal(at(0n), 'guardian')
  assert.equal(at(DAY), 'guardian', 'a wait alone is not enough')
  assert.equal(at(0n, OTHER), 'notice', 'nor a guardian with no time to act')
  assert.equal(at(DAY, OTHER), undefined)
})

test('a guardian’s key in the owner’s own browser does not count', () => {
  const state = { owner: PASSKEY, notice: DAY, guardian: OTHER }
  assert.equal(lackOf(state, address => address === OTHER), 'apart')
  assert.equal(lackOf(state, address => address === PASSKEY), undefined)
  assert.equal(lackOf({ ...state, guardian: PASSKEY }, nobody), 'apart')
})

test('the site approves a payout only for the owner the chain names', () => {
  const state = { owner: PASSKEY, notice: DAY, guardian: OTHER }
  assert.equal(mayPlan(state, PASSKEY, nobody), undefined)
  assert.equal(mayPlan({ ...state, notice: 0n }, PASSKEY, nobody), LACK.notice)
  // An ordinary key's treasury lacks nothing, so only this check stands between a passkey and somebody else's rules.
  for (const owner of [KEY, 'C2']) assert.match(mayPlan({ ...state, owner, notice: 0n }, PASSKEY, nobody) ?? '', /another owner/)
})

test('an owner with an ordinary key goes on as before', () => {
  assert.equal(lackOf({ owner: KEY, notice: 0n, guardian: undefined }, nobody), undefined)
  assert.equal(lackOf({ owner: KEY, notice: 0n, guardian: OTHER }, () => true), undefined)
  assert.equal(recoveryFor({ owner: KEY, recovery: 0n }), 3n * DAY, 'links that are on their way still fit')
})

test('a guardian of a passkey’s treasury outlasts the week a new phone waits', () => {
  assert.equal(recoveryFor({ owner: PASSKEY, recovery: 0n }), 14n * DAY)
  assert.equal(recoveryFor({ owner: PASSKEY, recovery: 30n * DAY }), 30n * DAY, 'a longer wait stays')
  assert.ok(recoveryFor({ owner: PASSKEY, recovery: 0n }) >= BigInt(Math.max(...Object.keys(NOTICES).map(Number))), 'the contract wants no less than the notice')
})

test('a link cannot name a guardian with no time to act', () => {
  for (const ok of [3600, 86_400, 259_200]) assert.ok(isWait(ok))
  for (const no of [0, -1, 1, 3599, 86_401, NaN, Infinity, 4_294_967_295]) assert.ok(!isWait(no), String(no))
})
