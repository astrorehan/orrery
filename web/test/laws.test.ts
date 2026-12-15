import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bestMove, plan } from '../src/data/laws.ts'
import { U, UNBOUNDED, type HubState, type Pocket } from '../src/data/model.ts'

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
function pocket(index: number, name: string, e: number, b: ReturnType<typeof band>): Pocket {
  const value = BigInt(Math.round(e * 1e7))
  return {
    index, name, kind: index === 0 ? { tag: 'Vault' } : { tag: 'Spoke', domain: index, address: '0x' },
    band: b, route: { max_fee_out: 0n, max_fee_home: 0n, cap: 100n * U },
    e: value, w: value, owed: 0n, lo_eff: b.lo, hi_eff: b.hi, dev: 0n, suspense: 0n, backlog: 0n, quarantined: false,
    book: { pushed_min: 0n, recalled: 0n, seq: 0n, bal: 0n, in_min_total: 0n, out_total: 0n, last_report: 0n },
  }
}
const world = (pockets: Pocket[]): HubState => ({
  now: 1_000n, d: 0n, pockets, flights: [], obligations: [],
  params: { min_move: U / 10n, epsilon: U / 1000n, kappa: 10n, fee_budget: 5n * U, tip_budget: U / 2n, tip_rate_ppm: 10_000n, tip_cap: U / 20n },
  budget: { day: 0n, fee_left: 5n * U, tip_left: U / 2n }, frozen: false, tips_owed: 0n, vault_balance: 0n, owner: '',
})

test('a balanced treasury has no lawful move', () => {
  const st = world([pocket(0, 'vault', 11, band(10, 12, 2)), pocket(1, 'arc', 3.5, band(3, 100))])
  assert.equal(bestMove(st), undefined)
  assert.equal(plan(st, 0, 1, U), 301)
  assert.equal(plan(st, 0, 0, U), 102)
  assert.equal(plan(st, 0, 1, -U), 405)
  assert.equal(plan(st, 0, 1, U / 100n), 401)
  assert.equal(plan(st, 0, 1, 10n * U), 402)
})

test('a short pocket gets the move that closes its gap', () => {
  const st = world([pocket(0, 'vault', 12, band(10, 12, 2)), pocket(1, 'arc', 2, band(3, 100))])
  const best = bestMove(st)
  assert.ok(best)
  assert.equal(best.from, 0)
  assert.equal(best.to, 1)
  assert.equal(best.quote.amount, U)
})
