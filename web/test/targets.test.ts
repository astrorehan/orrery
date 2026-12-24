// What an owner chooses for a network, against the rules the contract keeps (laws.rs, validate_mandate).

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BPS, PPM, U, type Band, type Params } from '../src/data/model.ts'
import { HALF, mostOnItsWay, targetFrom, withReward, withTarget } from '../src/data/targets.ts'

const LEAST = U / 10n
/** The rules a treasury is opened with (contracts/desk). */
const FRESH: Params = { min_move: LEAST, epsilon: U / 100n, kappa: 10n, fee_budget: 0n, tip_budget: 0n, tip_rate_ppm: 0n, tip_cap: 0n }
const band = (lo: bigint, hi: bigint, floor = 0n): Band => ({ lo, hi, floor, weight_bps: HALF, lead_secs: 0n, sla_secs: 300n })

test('a target is read as typed, and the upper amount is twice the lower one when left out', () => {
  const read = (lo: string, hi = '') => targetFrom(lo, hi, LEAST)
  assert.deepEqual(read('10').target, { lo: 10n * U, hi: 20n * U })
  assert.deepEqual(read('2.5', '4').target, { lo: 25_000_000n, hi: 4n * U })
  for (const zero of ['0', '0.00', ' 0 ']) assert.deepEqual(read(zero, zero).target, { lo: 0n, hi: 0n }, 'everything home')
  assert.deepEqual(read('0', '5').target, { lo: 0n, hi: 5n * U })
  assert.deepEqual(read('3', '3').target, { lo: 3n * U, hi: 3n * U })
  assert.ok(read('').lo)
  assert.ok(read('.').lo)
  assert.ok(read('ten').lo)
  assert.ok(read('0.09').lo, 'no transfer is that small')
  assert.ok(read('0.1').target)
  assert.ok(read('5', '4.99').hi)
  assert.ok(read('5', 'x').hi)
})

test('a changed target leaves every other network and its settings alone', () => {
  const pockets = [{ name: 'vault', band: band(0n, -1n) }, { name: 'arc', band: band(5n * U, 9n * U, 2n * U) }, { name: 'base', band: band(U, 2n * U) }]
  const bands = withTarget(pockets, 'arc', U, 3n * U)
  assert.deepEqual(bands, [pockets[0].band, { ...pockets[1].band, lo: U, hi: 3n * U, floor: U }, pockets[2].band])
})

test('rewards keep the rule that no donation can be drained through them', () => {
  // donation_rule_holds: 2 * weight * (PPM + kappa * rate) <= BPS * PPM * kappa, for the heaviest network.
  for (const aDay of [0n, U / 100n, U / 2n, 1000n * U]) {
    const p = withReward(FRESH, aDay)
    assert.ok(2n * BPS * (PPM + p.kappa * p.tip_rate_ppm) <= BPS * PPM * p.kappa)
    assert.ok(p.tip_cap <= p.tip_budget, 'one transfer never takes more than the day has')
    assert.equal(p.min_move, FRESH.min_move)
  }
  assert.deepEqual(withReward(withReward(FRESH, U), 0n), FRESH, 'and they can be turned off again')
})

test('a full target always fits in one transfer', () => {
  assert.equal(mostOnItsWay(0n), 100n * U)
  assert.equal(mostOnItsWay(50n * U), 100n * U)
  assert.equal(mostOnItsWay(700n * U), 1400n * U)
})
