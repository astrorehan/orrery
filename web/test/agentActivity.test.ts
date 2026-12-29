import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentActivity, readOperations } from '../src/data/agentActivity.ts'
import type { ChainEvent } from '../src/data/model.ts'
import { mcpConfig, treasuryAddress } from '../src/data/personalAgent.ts'
import { REPLAY_HUB } from '../src/data/route.ts'

const accounts = { pilot: 'P', relayer: 'R' }

test('setup takes only a valid treasury address from a link and scopes the MCP client to it', () => {
  const id = REPLAY_HUB
  assert.equal(treasuryAddress('https://useorrery.xyz/#/t/' + id + '/payouts?put&amount=5'), id)
  assert.equal(treasuryAddress(' ' + id + ' '), id)
  assert.equal(treasuryAddress('C' + 'A'.repeat(55)), undefined)
  assert.equal(mcpConfig(id, '../relative', false), undefined)
  assert.equal(mcpConfig('not a contract', '/home/user/orrery', false), undefined)
  const client = JSON.parse(mcpConfig(id, 'D:\\My projects\\orrery', false)!).mcpServers.orrery
  assert.deepEqual(client.env, { ORRERY_HUB: id })
  assert.deepEqual(client.args.slice(1), ['D:/My projects/orrery/ts/cli.ts', 'mcp', '--read-only'])
  assert.equal(JSON.parse(mcpConfig(id, '/home/user/orrery', true)!).mcpServers.orrery.args.at(-1), 'mcp')
})
function row(name: string, txHash: string, who?: string): ChainEvent {
  return { name, txHash, id: txHash + name, ledger: 10, closedAt: '2026-12-25T11:00:00Z', data: {}, topics: who ? [who] : [] }
}

test('an agent must be the source of a successful contract invocation', async t => {
  const operation = { type: 'invoke_host_function', source_account: 'R', transaction_successful: true, transaction_hash: 'yes' }
  const records = [
    operation, { ...operation, source_account: 'other', transaction_hash: 'another helper' },
    { ...operation, type: 'payment', transaction_hash: 'payment' },
    { ...operation, transaction_successful: false, transaction_hash: 'failed' },
  ]
  t.mock.method(globalThis, 'fetch', async () => Response.json({ _embedded: { records } }))
  const hashes = await readOperations('https://example.test', accounts.relayer, new AbortController().signal)
  assert.deepEqual([...hashes], ['yes'])
})

test('a payment or receipt alone cannot identify an agent, and a named helper takes precedence', () => {
  const events = [
    row('moved', 'move', 'P'), row('tip_claimed', 'claim', 'P'), row('rejected', 'refused', 'other'),
    row('paid', 'unknown'), row('receipt', 'missing'), row('paid', 'matched'), row('receipt', 'delivered'),
  ]
  const actions = agentActivity(events, accounts, { pilot: new Set(['matched', 'refused']), relayer: new Set(['delivered']) })
  assert.deepEqual(actions.map(a => [a.agent, a.event.txHash]), [
    ['relayer', 'delivered'], ['pilot', 'matched'], ['pilot', 'claim'], ['pilot', 'move'],
  ])
  assert.deepEqual(agentActivity(events, accounts, {}).map(a => a.event.txHash), ['claim', 'move'])
  assert.deepEqual(agentActivity(events, {}, {}), [])
})

test('one transaction gives one action and only the last routine snapshot appears', () => {
  const events = [
    row('checkpoint', 'old'), row('moved', 'instant', 'P'), row('landed', 'instant'),
    row('receipt', 'a'), row('landed', 'a'), row('landed', 'b'), row('receipt', 'b'), row('checkpoint', 'new'),
  ]
  const actions = agentActivity(events, accounts, { pilot: new Set(['instant', 'old', 'new']), relayer: new Set(['a', 'b']) })
  assert.deepEqual(actions.map(a => [a.event.txHash, a.event.name]), [['new', 'checkpoint'], ['b', 'landed'], ['a', 'landed'], ['instant', 'moved']])
})
