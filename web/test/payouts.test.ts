import { test } from 'node:test'
import assert from 'node:assert/strict'
import { U, type ChainEvent, type HubState, type Obligation } from '../src/data/model.ts'
import { checkPlan } from '../src/data/personalAgent.ts'
import { limitOf, policyOf, type AgentPolicy } from '../src/data/agentProtocol.ts'
import { deliveryOf, type CircleMessage } from '../src/data/cctp.ts'
import { answer, answers, batches, collected, comesHomeIn, feeOf, newest, parseList, payoutsNamed, planOf, roleOf, storiesOf, type Story } from '../src/data/payouts.ts'

const G = 'GBUD4HPC7FKX77K3DSZ4M3VQVYE2YHGPABRYF2WONGR655YHVOGJH7RI'
const EVM = '0x3E0748F2280038357D25f800D2135651d4497D87'
const usdc = (n: number) => BigInt(Math.round(n * 1e7))
const payout = (id: number, amount: number, due: number, more: Partial<Obligation> = {}): Obligation =>
  ({ id: BigInt(id), payee: { tag: 'Stellar', address: G }, amount: usdc(amount), max_fee: 0n, due: BigInt(due), every: 0n, left: 1, ...more })

/** A treasury with `here` USDC on Stellar and `away` on another network, at time 100. */
const world = (here: number, away: number, obligations: Obligation[], more: Partial<HubState> = {}): HubState => ({
  now: 100n, d: 0n, flights: [], obligations, frozen: false, tips_owed: 0n, vault_balance: usdc(here), owner: 'OWNER', notice: 0n, recovery: 0n, proposals: [],
  pockets: [{ e: usdc(here), kind: { tag: 'Vault' } }, ...(away ? [{ e: usdc(away), kind: { tag: 'Spoke' }, band: { sla_secs: 300n } }] : [])] as HubState['pockets'],
  params: {} as HubState['params'], budget: { day: 0n, fee_left: 0n, tip_left: 0n }, ...more,
})
const said = (st: HubState) => planOf(st).lines.map(l => [Number(l.o.id), l.status, Number(l.missing) / Number(U)])

const agent: AgentPolicy = {
  name: 'Rent', mode: 'auto', minimum: '6', maximum: '5', reviewAbove: '', payouts: true,
  transfers: false, networks: [27], instructions: '',
}

test('agent limits include delivery and reject ambiguous or invalid input', () => {
  assert.equal(limitOf('1.001'), usdc(1.001))
  assert.equal(limitOf('0,000001'), 10n)
  for (const value of ['0', '-1', '1e4', '1,200.00', '1.0000001', 'Infinity', '']) assert.equal(limitOf(value), undefined)
  assert.equal(policyOf({ ...agent, mode: 'yes' }), undefined)
  assert.equal(policyOf({ ...agent, maximum: 5 }), undefined)
  const st = world(20, 0, [payout(1, 5, 90, { max_fee: usdc(.1) }), payout(2, 5, 100), payout(3, 1, 101)])
  assert.deepEqual(checkPlan(st, agent).eligible.map(l => l.o.id), [2n])
  assert.deepEqual(checkPlan(st, { ...agent, maximum: '5.1' }).eligible.map(l => l.o.id), [1n, 2n])
})

test('watch mode cannot send and preview respects the selected destination and available funds', () => {
  const first = payout(1, 3, 90, { every: 10n, left: 2 })
  const st = world(4, 1, [first, payout(2, 2, 100)])
  const watch = checkPlan(st, { ...agent, mode: 'watch' })
  assert.equal(watch.low, true)
  assert.equal(watch.eligible.length, 0)
  assert.equal(checkPlan(st, { ...agent, networks: [6] }).eligible.length, 0)
  assert.equal(checkPlan(world(2, 4, [first]), agent).eligible.length, 0)
  assert.equal(checkPlan(world(4, 0, [payout(1, 8, 80), first]), agent).eligible.length, 0)
  assert.equal(checkPlan(world(4, 0, [{ ...first, due: 100n, left: 1 }]), agent).eligible.length, 1)
})

test('a plan the pot covers: what is due can go, the rest waits for its day', () => {
  const st = world(20, 0, [payout(2, 5, 500), payout(1, 10, 50)])
  assert.deepEqual(said(st), [[1, 'ready', 0], [2, 'scheduled', 0]])
  assert.deepEqual([planOf(st).promised, planOf(st).fees, planOf(st).short, planOf(st).runsOut], [usdc(15), 0n, 0n, undefined])
})

test('earlier payouts take their share first; one that is short takes nothing', () => {
  const st = world(12, 0, [payout(1, 10, 50), payout(2, 5, 60), payout(3, 2, 70)])
  assert.deepEqual(said(st), [[1, 'ready', 0], [2, 'short', 3], [3, 'ready', 0]])
  assert.equal(planOf(st).short, usdc(5))
  assert.deepEqual([planOf(st).runsOut?.due, planOf(st).runsOut?.o.id], [60, 2n])
})

test('money on another network counts for the plan, but has to come home before a payout can go', () => {
  assert.deepEqual(said(world(2, 10, [payout(1, 5, 50)])), [[1, 'gathering', 0]])
  assert.deepEqual(said(world(2, 10, [payout(1, 5, 500)])), [[1, 'scheduled', 0]])
})

test('a payout for now waits only for money that has to come home, and no longer than that takes', () => {
  assert.equal(comesHomeIn(world(5, 10, []), usdc(5)), 0, 'all of it is on Stellar')
  assert.equal(comesHomeIn(world(5, 10, []), usdc(5.1)), 900)
  assert.equal(comesHomeIn(world(5, 1, [], { tips_owed: usdc(0.5) }), usdc(5)), 900, 'part of what is there is owed to helpers')
  assert.equal(comesHomeIn(world(5, 1, []), usdc(7)), 0, 'waiting would not help: the pot is short')
})

test('rewards owed to helpers are not there to be paid out', () => {
  assert.deepEqual(said(world(5, 1, [payout(1, 5, 50)], { tips_owed: usdc(0.5) })), [[1, 'gathering', 0]])
})

test('a repeating payout promises every instalment with its fees, and says when the pot runs out', () => {
  const plan = planOf(world(10, 0, [payout(1, 3, 1000, { every: 100n, left: 5, max_fee: usdc(1) })]))
  assert.equal(plan.promised, usdc(20))
  assert.equal(plan.fees, usdc(5), 'the part of it that is for delivery')
  assert.equal(plan.short, usdc(10))
  assert.equal(plan.runsOut?.due, 1200, 'the third instalment is the first the pot does not cover')
})

test('what came in is the named total, or the pot and what was paid when more came without a name', () => {
  assert.equal(collected(usdc(3), [{ total: usdc(10) }, { total: usdc(4) }], usdc(1), usdc(12)), usdc(15))
  assert.equal(collected(usdc(20), [{ total: usdc(10) }], 0n), usdc(20))
  assert.equal(collected(usdc(15), [{ total: usdc(20) }], 0n, usdc(15)), usdc(30), '20 with a name, 10 without, 15 paid')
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
  assert.deepEqual(parseList(`1st place\t${G}\t50\n2nd place\t${EVM}\t30.5`).entries, want)
  assert.deepEqual(parseList(`Label,Address,Amount\n1st place,${G},50\n2nd place,${EVM},$30.5\n`), { entries: want, total: undefined, left: [] })
  assert.deepEqual(parseList(`1st place ${G} 50\r\n\r\n2nd place ${EVM} 30.5`).entries, want)
  assert.deepEqual(parseList(`${G};50;USDC;1st place\n30.5;2nd place;${EVM}`).entries, want)
  assert.deepEqual(parseList(`1\tAna\t${G}\t50\n2\tBima\t${G}\t25`).entries.map(e => [e.label, e.amount]), [['1 Ana', '50'], ['2 Bima', '25']], 'a rank is not the amount')
})

test('an amount in a list is read as it was meant, or left to type', () => {
  const amounts = (...lines: string[]) => parseList(lines.join('\n')).entries.map(e => e.amount)
  assert.deepEqual(amounts(`Ana\t${G}\t1,000.00`, `Bima\t${G}\t1.000,50`, `Citra ${G} 30,5 USDC`), ['1000.00', '1000.50', '30.5'])
  assert.deepEqual(amounts(`Ana,${G},"1,500.25"`, `Bima, ${G}, 1,500`, `Citra,${G},1,000`), ['1500.25', '1500', '1000'])
  assert.deepEqual(amounts(`1,500,${G}`, `Bima\t${G}\t1.000`), ['', ''], 'first with 500, or 1,500? One, or a thousand?')
})

test('a list says who has no address, or a wrong one, and on which network the others are', () => {
  const list = parseList(`Winners 2026\nAna\t${EVM}@base\t50\nBima\t${EVM}\t25\tArc testnet\nCitra\t\t10\nDewi\t${G.slice(0, 40)}\t5\nTotal\t\t90`, ['arc', 'Arc testnet'])
  assert.deepEqual(list, {
    entries: [
      { label: 'Ana', to: EVM, amount: '50', on: 'base' },
      { label: 'Bima', to: EVM, amount: '25', on: 'Arc testnet' },
      { label: 'Citra', to: '', amount: '10' },
      { label: 'Dewi', to: G.slice(0, 40), amount: '5' },
    ],
    total: '90',
    left: ['Winners 2026'],
  })
})

test('a winner whose address is missing stays, first in the list as well', () => {
  const list = parseList(`Budget\t100\nPrize\tAddress\tAmount\nGold\t\t3\nSilver\t${G}\t2\nBronze\t${G}\t1\nDewi\nTotal\t\t6`)
  assert.deepEqual(list.entries.map(e => [e.label, e.to, e.amount]), [['Gold', '', '3'], ['Silver', G, '2'], ['Bronze', G, '1']])
  assert.deepEqual([list.total, list.left], ['6', ['Budget 100', 'Dewi']], 'what was not taken for a payout is said')
  assert.deepEqual(parseList('Prize;Amount\nGold;3\nSilver;2').entries, [{ label: 'Gold', to: '', amount: '3' }, { label: 'Silver', to: '', amount: '2' }], 'prizes before anybody has won')
})

test('a paste into one field is not a list', () => {
  for (const text of [G, EVM, '1st place', '50', '1,500', '$20 USDC', 'Hall 2026', '']) assert.deepEqual(parseList(text).entries, [], text)
  assert.deepEqual(parseList(`Ana ${G}`).entries, [{ label: 'Ana', to: G, amount: '' }])
})

test('the line somebody sends back goes to the payout it names, and to no other', () => {
  assert.deepEqual([answer('1st place', G), answer('Team 7', EVM, 'base'), answer('', G)], [`1st place ${G}`, `Team 7 ${EVM}@base`, G])
  const plan = [{ label: '1st place', to: '' }, { label: '2nd place', to: G }, { label: 'Team 7', to: ' ' }, { label: 'Helper', to: G }, { label: 'Helper', to: '' }]
  assert.deepEqual(answers(answer('Team 7', EVM, 'base'), plan), [{ at: 2, to: EVM, on: 'base' }], 'the 7 is no amount')
  assert.deepEqual(answers(`team 7: ${EVM}@base\r\n\r\n1ST  PLACE\t${G}\n`, plan), [{ at: 2, to: EVM, on: 'base' }, { at: 0, to: G, on: undefined }])
  assert.deepEqual(answers(`2nd place ${EVM}@arc`, plan), [{ at: 1, to: EVM, on: 'arc' }], 'a second answer takes the place of the first')
  assert.deepEqual(answers(`Helper ${EVM}@base`, plan), [{ at: 4, to: EVM, on: 'base' }], 'of two by one name, the one that waits')
  for (const [text, why] of [
    [`3rd place ${G}`, 'nothing by that name'],
    [`1st place ${G}\n1st place ${EVM}`, 'only one of the two has a place'],
    [`Helper ${EVM}\nHelper ${G}\nHelper ${EVM}`, 'one more than there are'],
    [`1st place ${G}\nsee you there`, 'not only answers'],
    [`1st place ${G} 50`, 'with an amount it is a list'],
    [G, 'an address by itself stays where it is pasted'],
    ['', 'nothing at all'],
  ]) assert.equal(answers(text, plan), undefined, why)
  assert.equal(answers(`Helper ${EVM}`, [{ label: 'Helper', to: G }, { label: 'Helper', to: G }]), undefined, 'which of the two?')
})

test('a payout is told from first to last, and found by what it is for', () => {
  const event = (id: string, topic: bigint, name = 'paid', data = {}) => ({ id, name, topics: [topic], data, txHash: 'aa', closedAt: '', ledger: 1 }) as unknown as ChainEvent
  const to = (amount: number, payee: unknown = ['Stellar', G], max_fee = 0n) => ({ payee, amount: usdc(amount), max_fee })
  const away = event('2', 7n, 'paid', to(1, ['Cctp', { domain: 6, address: new Uint8Array(32) }], usdc(0.1)))
  const events = [
    event('0', 1n, 'cancelled'), event('1', 4n, 'paid', to(5)), away, event('3', 9n, 'obligation', to(2)), event('4', 9n, 'paid', to(2)), event('5', 9n, 'paid', to(2)),
    event('6', 10n, 'obligation', to(3)), event('7', 10n, 'vetoed'), event('8', 4n, 'moved'),
  ]
  const labels = { 1: 'Stipend', 4: '1st place', 7: 'Best demo', 9: 'Stipend', 10: 'Stipend', 11: 'Stipend', 12: 'Someone else' }
  const { lines } = planOf(world(100, 0, [payout(9, 2, 500), payout(11, 3, 500), payout(12, 4, 500)]))
  const told = (list: Story[]) => list.map(p => [p.id, p.line?.o.id, p.approved?.id, p.paid.map(e => e.id), p.dropped?.id])
  const found = (name: string, after?: bigint) => told(payoutsNamed(name, labels, lines, events, after))
  assert.deepEqual(told(storiesOf(lines, events, id => id === '10' || id === '1')), [['10', undefined, '6', [], '7']], 'one that was stopped; of the other nothing is known but that')
  assert.deepEqual(found(' 1ST  place:'), [['4', undefined, undefined, ['1'], undefined]])
  assert.deepEqual(found('Stipend'), [['11', 11n, undefined, [], undefined], ['9', 9n, '3', ['4', '5'], undefined]], 'the newest first, and none that was stopped')
  assert.deepEqual(found('2nd place'), [])
  assert.deepEqual(found(''), [], 'a payout with a name is not one without')
  assert.deepEqual([found('Stipend', 9n).length, found('1st place', 4n)], [1, []], 'a link is about a payout after those there were')
  assert.deepEqual([newest(lines.map(l => l.o), events), newest([], events), newest([], [])], [12n, 10n, 0n])
  assert.deepEqual([feeOf(away), feeOf(events[1])], [usdc(0.1), 0n])
})

test('a payout to another network is there once Circle names the transaction', () => {
  // The answer for aae99c35… (22 December): one USDC to Base Sepolia, and a tenth for the delivery.
  const one: CircleMessage = {
    status: 'complete', destinationMintTxHash: '0x5ef2c315483a400071b899025a22f33e3a5db0da583a5db937935e84e04b8551',
    decodedMessage: { destinationDomain: '6', decodedMessageBody: { mintRecipient: '0x3e0748f2280038357d25f800d2135651d4497d87', amount: '1100000', feeExecuted: '100000' } },
  }
  const to = { domain: 6, address: '0x0000000000000000000000003E0748F2280038357D25f800D2135651d4497D87' }
  const there = { tx: one.destinationMintTxHash, amount6: 1_000_000n }
  assert.deepEqual(deliveryOf([one], to, 1_100_000n), there)
  assert.deepEqual(deliveryOf([{ ...one, destinationMintTxHash: null }], to, 1_100_000n), { tx: undefined, amount6: 1_000_000n }, 'on its way')
  assert.equal(deliveryOf([{ status: 'pending_confirmations', decodedMessage: null }], to, 1_100_000n), undefined, 'not read yet')
  for (const [other, sent] of [[{ ...to, domain: 3 }, 1_100_000n], [{ ...to, address: `0x${'11'.repeat(32)}` }, 1_100_000n], [to, 1_100_001n]] as const) assert.equal(deliveryOf([one], other, sent), undefined)
  const twin = { ...one, destinationMintTxHash: '0x02' }
  assert.equal(deliveryOf([one, twin], to, 1_100_000n, 1)?.tx, '0x02', 'the second of two alike')
})
