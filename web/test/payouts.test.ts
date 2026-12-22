import { test } from 'node:test'
import assert from 'node:assert/strict'
import { U, type HubState, type Obligation } from '../src/data/model.ts'
import { batches, collected, parseList, planOf, roleOf } from '../src/data/payouts.ts'

const G = 'GBUD4HPC7FKX77K3DSZ4M3VQVYE2YHGPABRYF2WONGR655YHVOGJH7RI'
const EVM = '0x3E0748F2280038357D25f800D2135651d4497D87'
const usdc = (n: number) => BigInt(Math.round(n * 1e7))
const payout = (id: number, amount: number, due: number, more: Partial<Obligation> = {}): Obligation =>
  ({ id: BigInt(id), payee: { tag: 'Stellar', address: G }, amount: usdc(amount), max_fee: 0n, due: BigInt(due), every: 0n, left: 1, ...more })

/** A treasury with `here` USDC on Stellar and `away` on another network, at time 100. */
const world = (here: number, away: number, obligations: Obligation[], more: Partial<HubState> = {}): HubState => ({
  now: 100n, d: 0n, flights: [], obligations, frozen: false, tips_owed: 0n, vault_balance: usdc(here), owner: 'OWNER', notice: 0n, recovery: 0n, proposals: [],
  pockets: [{ e: usdc(here) }, ...(away ? [{ e: usdc(away) }] : [])] as HubState['pockets'],
  params: {} as HubState['params'], budget: { day: 0n, fee_left: 0n, tip_left: 0n }, ...more,
})
const said = (st: HubState) => planOf(st).lines.map(l => [Number(l.o.id), l.status, Number(l.missing) / Number(U)])

test('a plan the pot covers: what is due can go, the rest waits for its day', () => {
  const st = world(20, 0, [payout(2, 5, 500), payout(1, 10, 50)])
  assert.deepEqual(said(st), [[1, 'ready', 0], [2, 'scheduled', 0]])
  assert.deepEqual([planOf(st).promised, planOf(st).short, planOf(st).runsOut], [usdc(15), 0n, undefined])
})

test('earlier payouts take their share first; one that is short takes nothing', () => {
  const st = world(12, 0, [payout(1, 10, 50), payout(2, 5, 60), payout(3, 2, 70)])
  assert.deepEqual(said(st), [[1, 'ready', 0], [2, 'short', 3], [3, 'ready', 0]])
  assert.equal(planOf(st).short, usdc(5))
  assert.equal(planOf(st).runsOut, 60)
})

test('money on another network counts for the plan, but has to come home before a payout can go', () => {
  assert.deepEqual(said(world(2, 10, [payout(1, 5, 50)])), [[1, 'gathering', 0]])
  assert.deepEqual(said(world(2, 10, [payout(1, 5, 500)])), [[1, 'scheduled', 0]])
})

test('rewards owed to helpers are not there to be paid out', () => {
  assert.deepEqual(said(world(5, 1, [payout(1, 5, 50)], { tips_owed: usdc(0.5) })), [[1, 'gathering', 0]])
})

test('a repeating payout promises every instalment with its fees, and says when the pot runs out', () => {
  const plan = planOf(world(10, 0, [payout(1, 3, 1000, { every: 100n, left: 5, max_fee: usdc(1) })]))
  assert.equal(plan.promised, usdc(20))
  assert.equal(plan.short, usdc(10))
  assert.equal(plan.runsOut, 1200, 'the third instalment is the first the pot does not cover')
})

test('what came in is the named total, or the pot when more came without a name', () => {
  assert.equal(collected(usdc(3), [{ total: usdc(10) }, { total: usdc(4) }], usdc(1)), usdc(15))
  assert.equal(collected(usdc(20), [{ total: usdc(10) }], 0n), usdc(20))
})

test('a visitor is the owner, the guardian or a guest', () => {
  const st = world(0, 0, [], { guardian: 'GUARD' })
  assert.equal(roleOf(st, a => a === 'OWNER'), 'owner')
  assert.equal(roleOf(st, a => a === 'GUARD'), 'guardian')
  assert.equal(roleOf(st, () => false), 'guest')
  assert.equal(roleOf(world(0, 0, []), a => a === undefined), 'guest', 'no guardian is nobody')
  assert.equal(roleOf(undefined, () => true), 'guest')
})

test('batches keep the order and never overfill a transaction', () => {
  assert.deepEqual(batches([1, 1, 1, 1, 1], () => 1 / 2), [[1, 1], [1, 1], [1]])
  assert.deepEqual(batches(['big', 'a', 'b'], x => (x === 'big' ? 1 : 0.25)), [['big'], ['a', 'b']])
  assert.deepEqual(batches([], () => 1), [])
})

test('a pasted list: address and amount wherever they stand, the rest is the label', () => {
  const want = [{ label: '1st place', to: G, amount: '50' }, { label: '2nd place', to: EVM, amount: '30.5' }]
  assert.deepEqual(parseList(`1st place\t${G}\t50\n2nd place\t${EVM}\t30.5`), want)
  assert.deepEqual(parseList(`Label,Address,Amount\n1st place,${G},50\n2nd place,${EVM},$30.5\n`), want)
  assert.deepEqual(parseList(`1st place ${G} 50\r\n\r\n2nd place ${EVM} 30.5`), want)
  assert.deepEqual(parseList(`${G};50;USDC;1st place\n30.5;2nd place;${EVM}`), want)
  assert.deepEqual(parseList(`1\tAna\t${G}\t50\n2\tBima\t${G}\t25`).map(e => [e.label, e.amount]), [['1 Ana', '50'], ['2 Bima', '25']], 'a rank is not the amount')
})

test('an amount in a list is read as it was meant, or left to type', () => {
  const amounts = (...lines: string[]) => parseList(lines.join('\n')).map(e => e.amount)
  assert.deepEqual(amounts(`Ana\t${G}\t1,000.00`, `Bima\t${G}\t1.000,50`, `Citra ${G} 30,5 USDC`), ['1000.00', '1000.50', '30.5'])
  assert.deepEqual(amounts(`Ana,${G},"1,500.25"`, `Bima, ${G}, 1,500`, `Citra,${G},1,000`), ['1500.25', '1500', '1000'])
  assert.deepEqual(amounts(`1,500,${G}`, `Bima\t${G}\t1.000`), ['', ''], 'first with 500, or 1,500? One, or a thousand?')
})

test('a list says who has no address, or a wrong one, and on which network the others are', () => {
  const list = parseList(`Winners 2026\nAna\t${EVM}@base\t50\nBima\t${EVM}\t25\tArc testnet\nCitra\t\t10\nDewi\t${G.slice(0, 40)}\t5\nTotal\t\t90`, ['arc', 'Arc testnet'])
  assert.deepEqual(list, [
    { label: 'Ana', to: EVM, amount: '50', on: 'base' },
    { label: 'Bima', to: EVM, amount: '25', on: 'Arc testnet' },
    { label: 'Citra', to: '', amount: '10' },
    { label: 'Dewi', to: G.slice(0, 40), amount: '5' },
  ])
})

test('a single address is a paste into one field, not a list', () => {
  assert.deepEqual(parseList(G), [])
  assert.deepEqual(parseList('1st place'), [])
  assert.deepEqual(parseList(''), [])
  assert.deepEqual(parseList(`Ana ${G}`), [{ label: 'Ana', to: G, amount: '' }])
})
