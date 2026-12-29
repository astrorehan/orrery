import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterContribution } from '../src/data/agentActivity.ts'
import { bestMove, checkMove, plan, type Side } from '../src/data/laws.ts'
import { projection, suggestion } from '../src/data/suggestion.ts'
import { BPS, U, UNBOUNDED, type Band, type HubState, type Pocket } from '../src/data/model.ts'

/** The `return NNN` codes of a function, in source order. */
function order(file: string, name: string): number[] {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8')
  const start = text.search(new RegExp(`function ${name}\\(`))
  assert.ok(start >= 0, `${name} in ${file}`)
  const body = text.slice(start, text.indexOf('\n}', start))
  return [...body.matchAll(/return (\d{3})\b/g)].map(m => Number(m[1]))
}

test('the checks run in the same order as ts/laws.ts (and so the contract)', () => {
  for (const name of ['checkMove', 'plan']) {
    assert.deepEqual(order('../src/data/laws.ts', name), order('../../ts/laws.ts', name), name)
  }
  assert.deepEqual(order('../src/data/laws.ts', 'checkMove'), [405, 401, 403, 402, 301, 407, 406])
})

const band = (lo: number, hi: number, floor = 0) => ({ lo: BigInt(lo) * U, hi: hi < 0 ? UNBOUNDED : BigInt(hi) * U, floor: BigInt(floor) * U, weight_bps: 10_000n, lead_secs: 0n, sla_secs: 300n })
function pocket(index: number, name: string, e: number, b: ReturnType<typeof band>, kind?: Pocket['kind']): Pocket {
  const value = BigInt(Math.round(e * 1e7))
  return {
    index, name, kind: kind ?? (index === 0 ? { tag: 'Vault' } : { tag: 'Spoke', domain: index, address: '0x' }),
    band: b, route: { max_fee_out: U / 100n, max_fee_home: U / 100n, cap: 100n * U },
    e: value, w: value, owed: 0n, lo_eff: b.lo, hi_eff: b.hi, dev: 0n, suspense: 0n, backlog: 0n, quarantined: false, impaired: false,
    book: { pushed_min: 0n, recalled: 0n, seq: 0n, bal: 0n, in_min_total: 0n, out_total: 0n, last_report: 0n },
  }
}
const world = (pockets: Pocket[]): HubState => ({
  now: 1_000n, d: 0n, pockets, flights: [], obligations: [],
  params: { min_move: U / 10n, epsilon: U / 1000n, kappa: 10n, fee_budget: 5n * U, tip_budget: U / 2n, tip_rate_ppm: 10_000n, tip_cap: U / 20n },
  budget: { day: 0n, fee_left: 5n * U, tip_left: U / 2n }, frozen: false, tips_owed: 0n, vault_balance: 0n, owner: '',
})

test('a suggestion shows the fee once and never counts a credit twice against overdue money', () => {
  const st = world([pocket(0, 'vault', 18, band(10, 12)), pocket(1, 'arc', 0, band(3, 100))])
  st.pockets[1].backlog = U
  const choice = suggestion(st)!
  const { expected } = choice
  const [from, to] = projection(choice, expected)!
  assert.equal(from.after, 18n * U - expected.amount)
  assert.equal(to.after, expected.amount - U / 100n - U)
  assert.equal(projection(choice, { ...expected, fee: 0n }), undefined)
  assert.equal(projection(choice, { ...expected, gain: expected.gain + 1n }), undefined)
  assert.equal(projection(choice, { ...expected, tip: 0n }), undefined)
})

test('a new target invalidates a quote even when the balances did not change. A tick alone does not', () => {
  const st = world([pocket(0, 'vault', 18, band(10, 12)), pocket(1, 'arc', 0, band(3, 100))])
  const key = suggestion(st)!.key
  st.now += 5n
  assert.equal(suggestion(st)!.key, key)
  st.pockets[1].hi_eff += U
  assert.notEqual(suggestion(st)!.key, key)
  st.pockets[1].quarantined = true
  assert.equal(suggestion(st), undefined)
})

test('a balanced treasury has no lawful move', () => {
  const st = world([pocket(0, 'vault', 11, band(10, 12, 2)), pocket(1, 'arc', 3.5, band(3, 100))])
  assert.equal(bestMove(st), undefined)
  assert.equal(plan(st, 0, 1, U), 301)
  assert.equal(plan(st, 0, 0, U), 102)
  assert.equal(plan(st, 0, 1, -U), 405)
  assert.equal(plan(st, 0, 1, U / 50n), 401)
  assert.equal(plan(st, 0, 1, 10n * U), 402)
})

test('a simulated contribution changes Pilot’s choice without changing the live balances', () => {
  const st = world([pocket(0, 'vault', 12, band(10, 12, 2)), pocket(1, 'arc', 3, band(3, 100))])
  const original = structuredClone(st)
  assert.equal(suggestion(st), undefined)
  const choice = afterContribution(st, 5n * U)!
  assert.equal(choice.from.e, 17n * U)
  assert.equal(choice.from.w, 17n * U)
  assert.equal(choice.to.name, 'arc')
  assert.equal(choice.expected.credit, 5n * U)
  assert.equal(choice.expected.amount, 5n * U + st.pockets[1].route.max_fee_out)
  assert.equal(afterContribution({ ...st, frozen: true }, 5n * U), undefined)
  assert.deepEqual(st, original)
})

test('a short pocket gets the move that closes its gap', () => {
  const st = world([pocket(0, 'vault', 12, band(10, 12, 2)), pocket(1, 'arc', 2, band(3, 100))])
  const best = bestMove(st)
  assert.ok(best)
  assert.equal(best.from, 0)
  assert.equal(best.to, 1)
  assert.equal(best.quote.amount, U + U / 100n)
})

test('a venue trades only with the vault, for no fee, and its breaker stops deposits', () => {
  const venue = { tag: 'Venue', address: 'C' } as const
  const st = world([pocket(0, 'vault', 12, band(10, 12, 2)), pocket(1, 'arc', 3, band(3, 100)), pocket(2, 'yield', 0, band(5, 100), venue)])
  assert.equal(plan(st, 2, 1, U), 108)
  assert.equal(plan(st, 1, 2, U), 108)
  const deposit = plan(st, 0, 2, U)
  assert.ok(typeof deposit !== 'number')
  assert.equal(deposit.fee, 0n)
  st.pockets[2].impaired = true
  assert.equal(plan(st, 0, 2, U), 414)
  st.pockets[2] = { ...st.pockets[2], e: 10n * U, w: 10n * U, impaired: true }
  st.pockets[0] = { ...st.pockets[0], e: 9n * U, w: 9n * U }
  assert.ok(typeof plan(st, 2, 0, U) !== 'number', 'withdrawals still work')
})

test('an unknown pocket kind still plans like a spoke', () => {
  const st = world([pocket(0, 'vault', 12, band(10, 12, 2)), pocket(1, 'next', 2, band(3, 100), { tag: 'Other', name: 'Next' })])
  assert.ok(bestMove(st))
})

test('each move law at its exact edge, with the numbers of laws_props.rs', () => {
  const params = { min_move: 10n * U, epsilon: U, kappa: 10n, fee_budget: U, tip_budget: 0n, tip_rate_ppm: 0n, tip_cap: 0n }
  const b = (lo: bigint, hi: bigint): Band => ({ lo, hi, floor: 50n * U, weight_bps: BPS, lead_secs: 0n, sla_secs: 600n })
  const NOW = 1_000_000n
  const ok = (p: Side, q: Side, credit: bigint, fee: bigint) => checkMove(params, params.fee_budget, NOW, p, q, credit, fee)
  const calm: Side = { band: b(0n, 100n * U), e: 100n * U, w: 100n * U, owed: 0n, backlog: 0n }
  const shortBy = (gap: bigint): Side => ({ band: b(500n * U, UNBOUNDED), e: 500n * U - gap, w: 500n * U - gap, owed: 0n, backlog: 0n })
  assert.deepEqual(ok(calm, shortBy(U), 10n * U, 0n), { gain: U * BPS, required: U * BPS })
  assert.equal(ok(calm, shortBy(U - 1n), 10n * U, 0n), 301)
  const p: Side = { band: b(0n, 100n * U), e: 1_000n * U, w: 1_000n * U, owed: 0n, backlog: 0n }
  const dueIn = (secs: bigint): Side => ({ ...shortBy(500n * U), nextDue: NOW + secs })
  assert.equal(typeof ok(p, dueIn(1_200n), 400n * U, 0n), 'object')
  assert.equal(ok(p, dueIn(1_199n), 400n * U, 0n), 407)
  assert.equal(typeof ok({ ...p, w: 451n * U }, shortBy(500n * U), 400n * U, U), 'object')
  assert.equal(ok({ ...p, w: 451n * U - 1n }, shortBy(500n * U), 400n * U, U), 406)
  assert.equal(typeof ok(p, shortBy(500n * U), 400n * U, U), 'object')
  assert.equal(ok(p, shortBy(500n * U), 400n * U, U + 1n), 403)
})
