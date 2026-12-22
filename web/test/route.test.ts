import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NETWORK_TABS, SECTIONS, placeOf, queryOf, treasuryHref } from '../src/data/route.ts'

const LIVE = 'CLIVE'
const ID = 'COTHER'
/** An address as the page splits it. */
const at = (href: string) => placeOf(href.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean), LIVE)

test('every address the site writes leads back to where it was written for', () => {
  for (const section of SECTIONS) {
    const place = at(treasuryHref(ID, section))
    assert.equal(place?.id, ID)
    assert.equal(place?.section, section)
    assert.equal(place?.pocket, undefined)
  }
  for (const tab of NETWORK_TABS) assert.equal(at(treasuryHref(ID, 'networks', tab))?.tab, tab)
})

test('a network’s window opens over the tab it was opened from', () => {
  at(treasuryHref(ID, 'networks', 'helpers'))
  const window = at(treasuryHref(ID, 'networks', 'arc'))
  assert.deepEqual([window?.pocket, window?.tab], ['arc', 'helpers'])
  at(treasuryHref(ID, 'networks'))
  assert.equal(at(treasuryHref(ID, 'networks', 'arc'))?.tab, 'balances')
})

test('links from before there were many treasuries still lead somewhere', () => {
  const old = (path: string) => { const p = at(`#/treasury${path}`); return [p?.id, p?.section, p?.pocket ?? p?.tab] }
  assert.deepEqual(old('').slice(0, 2), [LIVE, 'overview'])
  assert.deepEqual(old('/payouts').slice(0, 2), [LIVE, 'payouts'])
  assert.deepEqual(old('/payments').slice(0, 2), [LIVE, 'people'])
  assert.deepEqual(old('/pockets'), [LIVE, 'networks', 'balances'])
  assert.deepEqual(old('/movers'), [LIVE, 'networks', 'helpers'])
  assert.deepEqual(old('/arc'), [LIVE, 'networks', 'arc'])
})

test('anything else is not a treasury', () => {
  for (const href of ['#/', '#/app', '#/docs/laws', '#/t', `#/t/${ID}/nowhere`]) assert.equal(at(href), undefined, href)
})

test('the query is read apart from the path', () => {
  assert.equal(queryOf('#/new?kind=prizes').get('kind'), 'prizes')
  assert.equal(queryOf('#/new').get('kind'), null)
})
