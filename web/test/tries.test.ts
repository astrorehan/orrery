import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bestMove, plan } from '../src/data/laws.ts'
import { U, type HubState, type Pocket } from '../src/data/model.ts'
import { ASKED, ME, QUESTIONS, allOn, giftFor, ideas, stoppedAt, why } from '../src/data/tries.ts'

const cents = (n: number) => BigInt(Math.round(n * 100)) * (U / 100n)
function pocket(index: number, name: string, e: number, [lo, hi, floor]: [number, number, number], kind?: Pocket['kind']): Pocket {
  const band = { lo: cents(lo), hi: cents(hi), floor: cents(floor), weight_bps: 10_000n, lead_secs: 0n, sla_secs: index ? 300n : 0n }
  return {
    index, name, kind: kind ?? (index === 0 ? { tag: 'Vault' } : { tag: 'Spoke', domain: index, address: '0x' }),
    band, route: { max_fee_out: 0n, max_fee_home: 0n, cap: 50n * U },
    e: cents(e), w: cents(e), owed: 0n, lo_eff: band.lo, hi_eff: band.hi, dev: 0n, suspense: 0n, backlog: 0n, quarantined: false, impaired: false,
    book: { pushed_min: 0n, recalled: 0n, seq: 0n, bal: 0n, in_min_total: 0n, out_total: 0n, last_report: 0n },
  }
}
/** Comet Club, as it stood on 23 December. */
const club = (vault = 11.73): HubState => ({
  now: 1_000n, d: 0n, flights: [], obligations: [],
  pockets: [pocket(0, 'vault', vault, [10, 12, 2]), pocket(1, 'yield', 88.78, [5, 100, 0], { tag: 'Venue', address: 'C' }), pocket(2, 'arc', 6, [3, 100, 0])],
  params: { min_move: U / 10n, epsilon: U / 100n, kappa: 10n, fee_budget: 5n * U, tip_budget: U / 2n, tip_rate_ppm: 10_000n, tip_cap: U / 20n },
  budget: { day: 0n, fee_left: 5n * U, tip_left: U / 2n }, frozen: false, tips_owed: 0n, vault_balance: 0n, owner: '', notice: 600n, recovery: 3600n, proposals: [],
})
const NAMES: Record<string, string> = { vault: 'Stellar', yield: 'Yield', arc: 'Arc' }
/** A move's code from the laws, and what the page says about it. */
function refused(st: HubState, from: string, to: string, amount: bigint) {
  const at = (name: string) => st.pockets.findIndex(p => p.name === name)
  const code = plan(st, at(from), at(to), amount)
  assert.equal(typeof code, 'number', `${from} → ${to} is refused`)
  return { code: code as number, says: why(st, { from, to, amount }, code as number, n => NAMES[n] ?? n) }
}

test('the questions come in the order in which the contract checks', () => {
  const source = readFileSync(new URL('../src/data/laws.ts', import.meta.url), 'utf8')
  const codes = (name: string) => {
    const start = source.indexOf(`function ${name}(`)
    return [...source.slice(start, source.indexOf('\n}', start)).matchAll(/return (\d{3})\b/g)].map(m => Number(m[1]))
  }
  assert.deepEqual(ASKED.flat(), [...new Set([...codes('plan'), ...codes('checkMove')])])
  assert.equal(ASKED.length, QUESTIONS.length)
  assert.equal(stoppedAt(101), 0)
  assert.equal(QUESTIONS[stoppedAt(301)], 'Does it help?')
  assert.equal(stoppedAt(999), 0, 'a code no question knows passed none')
})

test('a refusal is told in the treasury’s own numbers', () => {
  const st = club()
  assert.deepEqual(refused(st, 'vault', ME, 5n * U), { code: 101, says: 'Its money only goes to the 3 places its owner added. You are not one of them.' })
  assert.deepEqual(refused(st, 'arc', 'arc', U), { code: 102, says: 'It is on Arc already.' })
  assert.deepEqual(refused(st, 'yield', 'arc', U), { code: 108, says: 'Money on Yield only goes back to Stellar.' })
  assert.deepEqual(refused(st, 'arc', 'yield', U), { code: 108, says: 'Yield only takes money from Stellar.' })
  assert.deepEqual(refused(st, 'vault', 'arc', -U), { code: 405, says: 'An amount has to be more than nothing.' })
  assert.deepEqual(refused(st, 'vault', 'yield', 60n * U), { code: 409, says: 'At most 50.00 may be on its way to or from Yield at once.' })
  assert.deepEqual(refused(st, 'vault', 'arc', cents(0.05)), { code: 401, says: 'A transfer carries at least 0.10 USDC, so nobody farms rewards with crumbs.' })
  assert.deepEqual(refused(st, 'vault', 'arc', cents(10.73)), { code: 402, says: 'That would leave 1.00 on Stellar. 2.00 always stays there.' })
  assert.deepEqual(refused(st, 'vault', 'arc', 20n * U), { code: 402, says: 'Stellar only has 11.73, and 2.00 of it always stays.' })
  assert.deepEqual(refused(st, 'arc', 'vault', 7n * U), { code: 402, says: 'Arc only has 6.00.' })
})

test('a move that does not help says how far off target it would leave things', () => {
  assert.deepEqual(refused(club(), 'vault', 'arc', U), { code: 301, says: 'Stellar and Arc are on target already, so there is nothing to earn a reward for.' })
  assert.deepEqual(refused(club(), 'vault', 'arc', cents(5.73)), { code: 301, says: 'Stellar and Arc are on target. This would put them 4.00 off.' })
  assert.deepEqual(refused(club(9), 'vault', 'arc', 2n * U), { code: 301, says: 'Stellar and Arc are 1.00 off target. This would make it 3.00.' })
})

test('nothing is said in numbers once the treasury has changed under a try', () => {
  assert.equal(why(club(), { from: 'vault', to: 'arc', amount: U }, 402, n => n), undefined)
})

test('a treasury on target has no move that helps until somebody puts money in', () => {
  const st = club()
  assert.equal(bestMove(st), undefined)
  assert.equal(giftFor(st), 2n * U)
  const after = club(13.73)
  const best = bestMove(after)
  assert.ok(best)
  assert.equal(after.pockets[best.from].name, 'vault')
  assert.equal(giftFor({ ...st, frozen: true }), undefined, 'nothing helps while the owner has stopped transfers')
})

test('every idea is refused by a treasury on target, each for another reason', () => {
  const st = club()
  const codes = ideas(st).map(({ move }) => refused(st, move.from, move.to, move.amount).code)
  assert.deepEqual(codes, [402, 301, 108, 405])
  assert.equal(allOn(st, 'vault'), cents(11.73))
})
