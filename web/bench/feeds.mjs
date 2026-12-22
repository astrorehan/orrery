// Check what a trip across the landing page and the tabs actually reads,
// including a switch away from the browser. The last URL is the new build.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { club, example, replay, snapshot } from './snapshot.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const urls = process.argv.slice(2)
const calls = await snapshot(process.env.SNAPSHOT)
const browser = await chromium.launch()

async function check(url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const { errors, requests } = await replay(page, calls)
  page.on('pageerror', error => errors.add(error.message))
  await page.clock.install()
  const record = {}
  let seen = 0
  const sample = async (label, selector) => {
    await page.waitForSelector(selector)
    // The longest chain of responses here is page, health, events, labels.
    await page.waitForTimeout(650)
    const round = requests.slice(seen)
    seen = requests.length
    record[label] = round
    console.log('| ' + [label, round.length, ...['simulateTransaction', 'getEvents', 'eth_call', 'eth_blockNumber'].map(method => round.filter(m => m === method).length)].join(' | ') + ' |')
  }
  const jump = section => page.evaluate(selector => document.querySelector(selector).scrollIntoView({ block: 'center' }), section)
  const visit = route => page.evaluate(hash => { location.hash = hash }, '#/' + route)
  const visible = show => page.evaluate(show => {
    Object.defineProperty(document, 'hidden', { value: !show, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, show)
  console.log(url)
  console.log('| Stop | All | Simulations | Events | Balances | Block numbers |\n|---|---|---|---|---|---|')
  await page.goto(url)
  await sample('Home', '.hero-folders .paper-sum')
  await jump('.engine')
  await sample('Orrery', '.orrery-body[aria-label*="held there"]')
  await jump('.hero')
  await sample('Back up', '.hero')
  await visible(false)
  await page.clock.fastForward(35_000)
  await sample('Hidden 35 s', '.hero')
  await visible(true)
  await sample('Visible again', '.hero-folders .paper-sum')
  await visit('t/' + club + '/networks')
  await sample('Networks', '.pocket-card')
  await visit('t/' + club + '/networks/transfers')
  await sample('Transfers', '.graph-node')
  await visit('t/' + club + '/networks/helpers')
  await sample('Helpers', '.movers-table')
  await visit('t/' + club + '/networks')
  await sample('Networks again', '.pocket-card')
  await visit('t/' + club + '/activity')
  await sample('Live activity', '.events .event')
  await visit('t/' + club + '/people')
  await sample('Live people', '.roles')
  await page.clock.fastForward(31_000)
  await sample('Live people after 31 s', '.roles')
  await visit('pay?amount=10&ref=Comet')
  await sample('Checkout', '.pay-amount')
  await visit('t/' + example + '/people')
  await sample('Example people', '.roles')
  await visit('t/' + example + '/activity')
  await sample('Example activity', '.events .event')
  await visit('docs')
  await sample('Docs', '.docs-cards')
  await page.clock.fastForward(35_000)
  await sample('Docs after 35 s', '.docs-cards')
  assert.deepEqual([...errors], [])
  assert.equal(record['Hidden 35 s'].length, 0)
  if (url === urls.at(-1)) {
    assert.deepEqual(record.Home, Array(3).fill('simulateTransaction'))
    assert.equal(record.Orrery.filter(m => m === 'eth_call').length, 6)
    assert(record.Orrery.includes('getEvents'))
    assert.deepEqual(record['Visible again'], record.Home)
    assert.equal(record.Networks.filter(m => m === 'eth_call').length, 6)
    assert(record.Transfers.includes('getEvents'))
    assert(!record['Networks again'].includes('eth_call'))
    assert.equal(record['Live activity'].filter(m => m === 'eth_blockNumber').length, 6)
    assert(!record['Live people'].includes('eth_blockNumber'))
    assert.equal(record['Live people after 31 s'].filter(m => m === 'eth_blockNumber').length, 6)
    assert.equal(record.Checkout.filter(m => m === 'eth_blockNumber').length, 6)
    assert.deepEqual(record['Example people'], ['simulateTransaction'])
    assert(!record['Example activity'].includes('eth_blockNumber'))
    assert.equal(record.Docs.length + record['Docs after 35 s'].length, 0)
  }
  await page.close()
}

try {
  assert(urls.length)
  for (const url of urls) await check(url)
} finally {
  await browser.close()
}
