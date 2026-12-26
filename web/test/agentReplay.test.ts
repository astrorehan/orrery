import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import sample from '../src/data/comet-club-v5.json' with { type: 'json' }
import delivery from '../../demo/speaker-delivery.json' with { type: 'json' }
import { readReplay } from '../src/data/agentReplay.ts'
import { event, type RawEvent } from '../src/data/events.ts'
import { usdcExact } from '../src/data/format.ts'
import { selectRecord } from '../../scripts/record-agents.mjs'

const copy = () => structuredClone(sample)
const omit = (rows: RawEvent[], name: string) => rows.filter(raw => event(raw).name !== name)

test('the pinned replay is a selection from the public hub v5 archive and deployment records', () => {
  assert.deepEqual(selectRecord(), sample)
  const url = new URL('../public/archive/' + sample.hub + '.json', import.meta.url)
  const { events } = JSON.parse(readFileSync(url, 'utf8')) as { events: RawEvent[] }
  const approvals = events.filter(e => e.txHash === sample.payment.approveTx).map(event).filter(e => e.name === 'obligation')
  assert.equal(approvals.length, 4)
  assert.equal(readReplay(sample).payment.data?.approval.topics[0], 4n)
})

test('one speaker payment reached Base, with eleven still scheduled at that time', () => {
  const { data: p } = readReplay(sample).payment
  assert(p?.receipt && p.sent)
  assert.equal(p.amount, 5_000_000n)
  assert.equal(p.count, 12)
  assert.equal(p.days, 3)
  assert.equal(p.sent.data.left, 11)
  assert.equal(p.sender, sample.transfer.pilot)
  assert.equal(p.receipt.seconds, 8)
  assert.equal(p.receipt.received, '0.50')
})

test('a Stellar send alone cannot prove receipt, and a destination reference cannot replace a missing send', () => {
  const r = copy()
  r.payment.delivered.tx = ''
  const { data: sent } = readReplay(r).payment
  assert(sent?.sent)
  assert.equal(sent.receipt, undefined)
  const other = copy()
  other.payment.events = omit(other.payment.events, 'paid')
  const { data: approved } = readReplay(other).payment
  assert(approved?.approval)
  assert.equal(approved.sent, undefined)
  assert.equal(approved.receipt, undefined)
})

test('mismatched payout, payee, amount, interval, count and delivery values cannot produce a receipt', () => {
  for (const patch of [{ id: '3' }, { payee: sample.payment.payee.replace('3E', '4E') }, { amount: '0.51' },
    { every: '86400' }, { count: 1 }, { sender: sample.challenge.attacker }, { approveTx: sample.challenge.moveTx }]) {
    const r = copy()
    Object.assign(r.payment, patch)
    assert(readReplay(r).payment.error)
  }
  for (const received of ['0.5000001', '0.49', 'bad', '-0.50']) {
    const r = copy()
    r.payment.delivered.received = received
    assert(readReplay(r).payment.error)
  }
  const pending = structuredClone(delivery)
  pending.messages[0].status = 'pending'
  assert(readReplay(sample, pending).payment.error)
  for (const change of [{ status: '0x0' }, { data: '0x186a0' }, { timestamp: '0x6b2a5561' }, { address: '0x0000' },
    { chainId: 1 }, { transactionHash: sample.challenge.spokeTx }, { topics: delivery.base.topics.slice().reverse() }]) {
    const evidence = structuredClone(delivery)
    Object.assign(evidence.base, change)
    assert(readReplay(sample, evidence).payment.error)
  }
})

test('Pilot brought Arc inside the recorded target range and earned a reward', () => {
  const { data: t } = readReplay(sample).transfer
  assert(t?.reward)
  assert.equal(t.actor, sample.transfer.pilot)
  assert.equal(t.before.ledger + 1, t.moved.ledger)
  assert.deepEqual([t.balance, t.lower, t.upper], [0n, 30_000_000n, 1_000_000_000n])
  assert.deepEqual([t.stellar, t.maximum], [359_910_000n, 120_000_000n])
  assert.equal(t.after, 50_000_000n)
  assert.equal(t.seconds, 20)
  assert.equal(usdcExact(t.reward), '0.05')
})

test('only the matching receipt describes the new Arc balance, and only an arrival earns a reward', () => {
  const r = copy()
  r.transfer.events = omit(r.transfer.events, 'receipt')
  assert.equal(readReplay(r).transfer.data?.after, undefined)
  assert.equal(readReplay(r).transfer.data?.reward, 500_000n)
  r.transfer.events = omit(r.transfer.events, 'landed')
  const { data } = readReplay(r).transfer
  assert(data?.moved)
  assert.equal(data.reward, undefined)
  assert.equal(data.seconds, undefined)
})

test('the refused account, useful transfer and claim match. Five attempts never reached a ledger', () => {
  const { data: c } = readReplay(sample).challenge
  assert(c?.claim && c.reward)
  assert.equal(c.refused.topics[0], c.actor)
  assert.equal(c.refused.topics[1], 101)
  assert.equal(c.claim.topics[0], c.actor)
  assert.equal(c.seconds, 1145)
  assert.equal(c.amount, 25_000_000n)
  assert.equal(usdcExact(c.reward), '0.009952')
  assert.deepEqual([c.attempts, c.submitted, c.attempts - c.submitted], [19, 14, 5])
})

test('an earned reward is different from a claim and a later claim cannot replace a missing arrival', () => {
  const r = copy()
  r.challenge.events = omit(r.challenge.events, 'tip_claimed')
  const { data } = readReplay(r).challenge
  assert(data?.reward)
  assert.equal(data.claim, undefined)
  const other = copy()
  other.challenge.events = omit(other.challenge.events, 'landed')
  const pending = readReplay(other).challenge.data
  assert(pending?.moved)
  assert.equal(pending.claim, undefined)
  assert.equal(pending.reward, undefined)
})

test('a different hub or network invalidates the replay. A wrong actor invalidates only its example', () => {
  for (const change of [{ hub: sample.transfer.pilot }, { version: 4 }, { network: 'mainnet' }]) {
    for (const result of Object.values(readReplay({ ...sample, ...change }))) assert(result.error)
  }
  const r = copy()
  r.transfer.pilot = sample.challenge.attacker
  r.challenge.attacker = sample.transfer.pilot
  const results = readReplay(r)
  assert(results.transfer.error)
  assert(results.challenge.error)
  assert(results.payment.data?.receipt)
  assert.equal(results.payment.data.sender, sample.transfer.pilot)
})

test('a duplicate, mismatched arrival, bad claim, or unsuccessful test cannot turn into a success', () => {
  const r = copy()
  r.transfer.events.push(r.transfer.events[0])
  assert(readReplay(r).transfer.error)
  const other = copy()
  other.challenge.events = [...omit(other.challenge.events, 'landed'), sample.transfer.events.find(e => event(e).name === 'landed')!]
  assert(readReplay(other).challenge.error)
  const missing = copy()
  missing.challenge.tipClaim = sample.challenge.landed
  assert(readReplay(missing).challenge.error)
  const bad = copy()
  bad.challenge.attempts[2].ok = false
  assert(readReplay(bad).challenge.error)
})

test('event order in the file is immaterial but a receipt dated before its transfer fails', () => {
  const r = copy()
  r.transfer.events.reverse()
  assert.deepEqual(readReplay(r), readReplay(sample))
  r.transfer.events.find(e => event(e).name === 'landed')!.ledgerClosedAt = sample.payment.events[0].ledgerClosedAt
  assert(readReplay(r).transfer.error)
})

test('a separate test account returns funds from the simulated yield account for payout 16', () => {
  const { data: r } = readReplay(sample).reserve
  assert(r)
  assert.equal(r.approval.topics[0], 16n)
  assert.equal(r.sum, 30_000_000n)
  assert.equal(r.delay, 15)
  assert.equal(r.move.amount, 10_100_600n)
  assert.equal(r.move.landed?.txHash, r.move.moved.txHash)
  assert.notEqual(r.move.actor, sample.transfer.pilot)
})
