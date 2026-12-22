import { test } from 'node:test'
import assert from 'node:assert/strict'
import sample from '../../demo/bill.json' with { type: 'json' }
import { billCard, billPayout, checkContribution, collection, FORWARD_FEE, splitBill } from '../src/data/bill.ts'
import type { Card } from '../src/data/desk.ts'
import { kindOfCard, PEOPLE_MAX, sharesFrom } from '../src/data/kinds.ts'
import { U, fromNative, type HubState, type Obligation } from '../src/data/model.ts'
import { planOf } from '../src/data/payouts.ts'
import { scval, type Native } from '../src/data/xdr.ts'

const cent = U / 100n
const owner = 'GBSFGSAVOGQTGNPT4APS7LLWGVTUXM3RPIKV3B35V6OI7CAGM2S7RAOV'
const to = { tag: 'Stellar' as const, address: owner }
const bill = splitBill(10n * U, 3, true)!
const card = billCard('Team dinner', bill)
const one: Obligation = { id: 1n, payee: to, amount: bill.amount, max_fee: 0n, due: 160n, every: 0n, left: 1 }

function state(pot = 0n, obligations = [one]): HubState {
  return { now: 100n, owner, pockets: [{ e: pot }], vault_balance: pot, tips_owed: 0n, obligations } as HubState
}

test('the owner already paid, so their share and the odd cent stay out of the pot', () => {
  assert.deepEqual(bill, {
    total: 10n * U, people: 3, own: 334n * cent, amount: 666n * cent, fee: 0n, goal: 666n * cent,
    shares: { count: 2, low: 333n * cent, high: 333n * cent, extra: 0 },
  })
  assert.deepEqual(card, { name: 'Team dinner', about: '10.00 USDC split 3 ways. The owner’s share is 3.34.', kind: 'pool', goal: 666n * cent, shares: 2 })
  assert.deepEqual(billPayout(card.name, bill, to, 100n), {
    payee: to, label: card.name, amount: 666n * cent, maxFee: 0n, due: 160n, every: 0n, count: 1,
  })
  assert.equal(collection(card, state())?.ask, 333n * cent)
  assert.equal(planOf(state()).short, card.goal)
  assert.equal(planOf(state(card.goal)).lines[0].status, 'scheduled')
  assert.equal(planOf(state(card.goal), 160).lines[0].status, 'ready')
})

test('a payment to Base adds delivery to the shares but keeps the recipient’s amount', () => {
  const bill = splitBill(101n * cent, 2, false, FORWARD_FEE)!
  const card = billCard('Entry fee', bill)
  const payee = { tag: 'Cctp' as const, domain: 6, address: '0x9f312c04b51c7bBEABB1F4e05279de932C823569' }
  const payout = billPayout(card.name, bill, payee, 100n)
  assert.deepEqual([bill.own, payout.amount, payout.maxFee, card.goal], [0n, 101n * cent, 10n * cent, 111n * cent])
  const open = [{ ...one, payee, amount: payout.amount, max_fee: payout.maxFee }]
  assert.equal(collection(card, state(0n, open))?.ask, 56n * cent)
  assert.equal(collection(card, state(56n * cent, open))?.ask, 55n * cent)
  assert.equal(collection(card, state(111n * cent, open))?.ask, 0n)
})

test('every possible remainder balances, with and without an advance, through the largest group', () => {
  for (let n = 2; n <= PEOPLE_MAX; n++) {
    for (let rem = 0; rem < n; rem++) {
      for (const self of [false, true]) {
        const total = BigInt(123 * n + rem) * cent
        const b = splitBill(total, n, self)!
        const c = billCard('Test', b)
        const open = [{ ...one, amount: b.amount }]
        assert.equal(b.shares.count, n - Number(self))
        let pot = 0n
        for (let i = 0; i < b.shares.count; i++) {
          const amount = collection(c, state(pot, open))!.ask
          assert.equal(amount, i < b.shares.extra ? b.shares.high : b.shares.low)
          assert.ok(amount === 123n * cent || amount === 124n * cent)
          pot += amount
        }
        assert.equal(pot + b.own, total)
        assert.equal(collection(c, state(pot, open))?.gap, 0n)
      }
    }
  }
})

test('a bill needs whole cents and a whole group, with at least one cent for each person', () => {
  for (const n of [0, 1, 2.5, NaN, Infinity, PEOPLE_MAX + 1]) assert.equal(splitBill(U, n, true), undefined)
  for (const total of [-U, 0n, 5n, cent, 2n * cent - 1n, U + 10n]) assert.equal(splitBill(total, 2, true), undefined)
  assert.equal(splitBill(2n * cent, 2, true)?.amount, cent)
  assert.equal(splitBill(U, 2, true, FORWARD_FEE), undefined, 'reimbursement is on Stellar')
  const large = splitBill(999_999_999_999n * U + 99n * cent, 2, true)!
  assert.equal(large.amount, 499_999_999_999n * U + 99n * cent)
})

test('only an explicit split on the desk carries a headcount', () => {
  for (let n = 1; n <= PEOPLE_MAX; n++) assert.equal(sharesFrom(kindOfCard({ ...card, shares: n })), n)
  for (const kind of ['pool', 'cash', 'prizes', 'split', 'split_0', 'split_01', 'split_65', 'split_1.2', 'split_2_', 'split_-1', 'xsplit_4']) {
    assert.equal(sharesFrom(kind), undefined)
  }
  assert.equal(kindOfCard({ ...card, kind: 'prizes' }), 'prizes')
  assert.equal(kindOfCard({ ...card, shares: undefined }), 'pool')
})

test('a removed, replaced or competing payout cannot collect on the old bill', () => {
  for (const obligations of [[], [{ ...one, id: 2n }], [one, { ...one, id: 2n }], [{ ...one, amount: U }], [{ ...one, left: 3 }], [{ ...one, every: 60n }]]) {
    assert.equal(collection(card, state(0n, obligations)), undefined)
  }
  const st = state()
  assert.equal(collection(card, { ...st, pockets: [...st.pockets, ...st.pockets] }), undefined)
  for (const change of [{ kind: 'cash' }, { shares: undefined }, { shares: -1 }, { shares: 1.5 }, { shares: 65 }, { goal: 0n }, { goal: U }, { goal: -U }] as Partial<Card>[]) {
    assert.equal(collection({ ...card, ...change }, st), undefined)
  }
  assert.equal(collection(card, undefined), undefined)
})

test('the next contribution follows the gap, down to a millionth, and stops when covered', () => {
  const before = collection(card, state())!
  const small = collection(card, state(card.goal - 1_239n))!
  assert.equal(small.ask, 1_240n, 'round a final fractional millionth up')
  assert.equal(checkContribution(before, small, 1_240n), undefined)
  assert.match(checkContribution(before, small, before.ask)!, /0\.000124 USDC/)
  assert.equal(checkContribution(before, before, before.goal), undefined, 'one contributor can cover more')
  for (const pot of [card.goal, card.goal + U]) {
    const now = collection(card, state(pot))!
    assert.deepEqual([now.gap, now.ask, now.limit], [0n, 0n, 0n])
    assert.match(checkContribution(before, now, 10n)!, /already covers/)
  }
  assert.match(checkContribution(before, undefined, before.ask)!, /plan changed/)
  assert.match(checkContribution(before, collection({ ...card, shares: 3 }, state()), before.ask)!, /plan changed/)
  for (const change of [{ payee: { ...to, address: 'someone else' } }, { due: one.due + 60n }, { amount: one.amount - cent, max_fee: cent }]) {
    const changed = collection(card, state(0n, [{ ...one, ...change }]))!
    assert.match(checkContribution(before, changed, before.ask)!, /plan changed/)
  }
})

test('two people looking at the same odd cent must see the new share before sending', () => {
  const c = billCard('Room', splitBill(U, 3, false)!)
  const open = [{ ...one, amount: U }]
  const first = collection(c, state(0n, open))!
  const next = collection(c, state(first.ask, open))!
  assert.deepEqual([first.ask, next.ask, next.gap], [34n * cent, 33n * cent, 66n * cent])
  assert.match(checkContribution(first, next, first.ask)!, /new share/)
  assert.equal(checkContribution(first, next, next.ask), undefined)
})

test('the same public testnet bill as it filled, became due and left the pot', () => {
  const frames = [sample.open, sample.partial, sample.covered, sample.paid].map(({ xdr }) => {
    const { card, state } = scval(xdr) as { card: Card; state: Native }
    const st = fromNative(state)
    const current = collection({ ...card, kind: 'pool', shares: sharesFrom(card.kind) }, st)
    return [st.vault_balance, current?.ask, planOf(st).lines[0]?.status]
  })
  assert.deepEqual(frames, [
    [0n, 56n * cent, 'short'], [56n * cent, 55n * cent, 'short'],
    [111n * cent, 0n, 'ready'], [0n, undefined, undefined],
  ])
})
