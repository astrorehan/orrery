import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { eventKind } from '../src/data/events.ts'
import { findRun, runAccounts, visibleRuns } from '../src/data/runs.ts'

test('the event filters keep contributions, payouts, transfers and refusals distinct', () => {
  const groups = {
    in: ['put_in', 'transfer', 'inflow'],
    payout: ['labelled', 'obligation', 'paid', 'cancelled', 'vetoed'],
    move: ['moved', 'landed', 'tip_claimed', 'redirected', 'forwarded'],
    refusal: ['rejected', 'quarantined'],
    system: ['opened', 'described', 'receipt', 'unquarantined', 'guardian', 'future_event'],
  }
  for (const [kind, names] of Object.entries(groups)) {
    for (const name of names) assert.equal(eventKind({ name }), kind, name)
  }
})

test('the names in Activity come from the same complete runs as the recorded evidence', () => {
  const runs = [
    { challenge: { results: [], attacker: 'first' }, venue: { move: { mover: 'one' } } },
    { challenge: { results: [], attacker: 'second' }, breakerDrill: { mover: 'two' } },
    { challenge: { attacker: 'unfinished' }, passkey: { account: 'current', previousOwner: 'third' } },
  ]
  assert.equal(findRun(runs, 'challenge', 'results')?.index, 1)
  assert.equal(findRun(runs, 'injection', 'steps'), undefined)
  assert.deepEqual(runAccounts(runs), { challenge: 'second', injection: undefined, venue: 'one', breaker: 'two', previousOwner: 'third' })
})

test('the website can still find every recorded field on its original hub', () => {
  const data = JSON.parse(readFileSync(new URL('../../deployments.json', import.meta.url), 'utf8'))
  const runs = [...(data.history ?? []), data].map(version => version.evidence ?? {})
  const shown = visibleRuns(runs)
  assert.equal(shown.length, runs.length)
  for (const [index, version] of runs.entries()) {
    assert.deepEqual(shown[index].guardian, version.guardian)
    for (const [key, run] of Object.entries(version)) {
      for (const field of Object.keys(run ?? {})) {
        assert.deepEqual(findRun(shown, key, field), findRun(runs, key, field), key + '.' + field)
      }
    }
  }
})
