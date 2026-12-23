// Work for one gesture and for a growing treasury. Same URLs and SNAPSHOT as
// site.mjs. The large history is synthetic and stays inside Chromium.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { club, replay, snapshot } from './snapshot.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const calls = await snapshot(process.env.SNAPSHOT)
const urls = process.argv.slice(2)
const runs = Number(process.env.RUNS ?? 5)
const copies = Number(process.env.COPIES ?? 50)
const data = JSON.parse(readFileSync(new URL(`../public/archive/${club}.json`, import.meta.url)))
const events = Array.from({ length: copies }, (_, n) => data.events.map(e => ({
  ...e, id: String(n).padStart(4, '0') + e.id, txHash: n.toString(16).padStart(4, '0') + e.txHash.slice(4),
}))).flat()
assert(events.length <= 50_000)
const body = JSON.stringify({ ...data, events })
const browser = await chromium.launch()
const results = {}
let reference

async function work(url) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const { errors } = await replay(page, calls)
  page.on('pageerror', error => errors.add(error.message))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
  await page.goto(url)
  await page.waitForSelector('.hero-folders .paper-sum')
  await page.waitForTimeout(2200)
  const start = await metrics()
  const arrow = await page.evaluate(async () => {
    const button = document.querySelector('.hero .lm-slide')
    button.click()
    await new Promise(resolve => setTimeout(resolve, 380))
    const a = button.querySelector('.lm-slide-arrow').getBoundingClientRect()
    const b = button.getBoundingClientRect()
    return { right: b.right - a.right, size: a.width }
  })
  const end = await metrics()
  assert(Math.abs(arrow.right - 7) < 2 && arrow.size >= 30, JSON.stringify(arrow))
  await page.waitForSelector('.open-form, .bill-ticket, .attack') // Where the button leads, now and in older builds.
  await page.goto(url + '#/')
  await page.waitForSelector('.engine-facts')
  await page.evaluate(() => document.querySelector('.engine').scrollIntoView({ block: 'center' }))
  for (const width of [1400, 1380, 1360, 1340, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(150)
  }
  await page.waitForTimeout(1500)
  const leashWrites = () => page.evaluate(() => new Promise(resolve => {
    let count = 0
    const observer = new MutationObserver(list => { count += list.length })
    observer.observe(document.querySelector('.leash'), { attributes: true, attributeFilter: ['d'] })
    let frames = 0
    requestAnimationFrame(function next() {
      if (++frames < 61) requestAnimationFrame(next)
      else { observer.disconnect(); resolve(count) }
    })
  }))
  const paths = await leashWrites()
  // With reduced motion, holding the coin still between two pointer events
  // should need no redraw. Stop before release so no quote is requested.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.waitForSelector('[data-motion="off"]')
  const coin = await page.locator('.coin').boundingBox()
  const x = coin.x + coin.width / 2, y = coin.y + coin.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 24, y - 8, { steps: 4 })
  await page.waitForSelector('.orrery[data-grabbed]')
  await page.waitForTimeout(100)
  const held = await leashWrites()
  await page.close()

  const archive = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const history = await replay(archive, calls)
  archive.on('pageerror', error => errors.add(error.message))
  await archive.route(`**/archive/${club}.json`, route => route.fulfill({ contentType: 'application/json', body }))
  const session = await archive.context().newCDPSession(archive)
  await session.send('Performance.enable')
  const script = async () => (await session.send('Performance.getMetrics')).metrics.find(m => m.name === 'ScriptDuration').value * 1000
  // Load and decode the archive first. Each tab below reuses those events.
  await archive.goto(url + `#/t/${club}/networks/helpers`)
  await archive.waitForSelector('.movers-table')
  await archive.waitForTimeout(500)
  const visit = async (route, selector) => {
    const start = await script()
    await archive.evaluate(hash => { location.hash = hash }, `#/t/${club}` + route)
    await archive.waitForSelector(selector)
    await archive.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
    return (await script()) - start
  }
  const overview = await visit('', '#recent-title')
  const activity = await visit('/activity', '.events .event')
  await archive.waitForTimeout(400)
  const rows = await archive.locator('.events .event').count()
  assert.equal(rows, 14)
  // Check the full CSV and all four filters, not just the first visible rows.
  const exports = []
  let csvTime = 0
  const filters = archive.locator('[aria-label="Show"] button')
  assert.equal(await filters.count(), 5)
  for (const [i, filter] of (await filters.all()).entries()) {
    await filter.click()
    const before = await script()
    const download = archive.waitForEvent('download')
    await archive.locator('.csv-button').click()
    const csv = readFileSync(await (await download).path(), 'utf8')
    if (!i) csvTime = (await script()) - before
    assert(csv.split('\n').length > 1)
    exports.push(csv)
  }
  if (!reference) reference = exports
  else for (const [i, csv] of exports.entries()) assert(csv === reference[i], 'Activity CSV changed for filter ' + i)
  const transfers = await visit('/networks/transfers', '.graph-node')
  const before = await script()
  await archive.getByRole('button', { name: 'Balances', exact: true }).click()
  await archive.waitForSelector('.graph-chart')
  const balances = (await script()) - before
  const helpers = await visit('/networks/helpers', '.movers-table')
  assert.deepEqual([...errors, ...history.errors], [])
  await archive.close()
  return [end.LayoutCount - start.LayoutCount, paths, held, overview, activity, csvTime, transfers, balances, helpers]
}

try {
  for (let i = 0; i < runs; i++) {
    for (const url of i % 2 ? [...urls].reverse() : urls) {
      const values = await work(url)
      ;(results[url] ??= []).push(values)
      console.error(i + 1, url, values.map(n => n.toFixed(1)).join(' '))
    }
  }
} finally {
  await browser.close()
}
console.log(`${events.length} events. Median of ${runs} runs.`)
console.log('| Build | slide layouts | leash writes / 60 frames | held, reduced | Overview JS ms | Activity JS ms | CSV JS ms | Transfers JS ms | Balances JS ms | Helpers JS ms |\n|---|---|---|---|---|---|---|---|---|---|')
for (const [url, samples] of Object.entries(results)) {
  const values = samples[0].map((_, i) => samples.map(row => row[i]).sort((a, b) => a - b)[runs >> 1].toFixed(i < 3 ? 0 : 1))
  console.log('| ' + [url, ...values].join(' | ') + ' |')
}
