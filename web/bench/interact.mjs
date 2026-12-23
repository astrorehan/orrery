// Follow the app as a guest. Runs only on a built site and never submits a form.
// Same arguments and SNAPSHOT as site.mjs. RUNS defaults to 5.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { club, replay, snapshot } from './snapshot.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const urls = process.argv.slice(2)
const runs = Number(process.env.RUNS ?? 5)
const phone = process.env.PHONE === '1'
const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
const deviceScaleFactor = Number(process.env.DPR ?? (phone ? 3 : 1))
const calls = await snapshot(process.env.SNAPSHOT)
const steps = [
  ['App', '.open-app', '.treasuries .folder-new'],
  ['New', '.app-nav [href="#/new"]', '.open-form'],
  ['Challenge', '.app-nav [href="#/challenge"]', '.stage'],
  ['Recorded', 'a[href="#/challenge/recorded"]', '.recorded'],
  ['All', '.app-nav [href="#/app"]', '.treasuries .folder-new'],
  ['Overview', `.folders a[href="#/t/${club}"]`, '.pot-value'],
  ['Payouts', '.app-nav [href$="/payouts"]', '#plan-title'],
  ['Activity', '.app-nav [href$="/activity"]', '.events .event'],
  ['People', '.app-nav [href$="/people"]', '.roles'],
  ['Networks', '.app-nav [href$="/networks"]', '.pockets'],
  ['Transfers', '.tabs-line [href$="/transfers"]', '.graph-map'],
  ['Table', '.graph-table-toggle button', '.graph-panel .table-wrap'],
  ['Helpers', '.tabs-line [href$="/helpers"]', '.movers-table'],
  ['Back', '.tabs-line [href$="/networks"]', '.pockets'],
  ['Dialog', '.pocket-card', 'dialog[open] .pocket-hero'],
]
const browser = await chromium.launch()
const results = {}
async function walk(url) {
  const page = await browser.newPage({ viewport, hasTouch: phone, isMobile: phone, deviceScaleFactor })
  const { errors } = await replay(page, calls)
  page.on('pageerror', e => errors.add(e.message))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 70, downloadThroughput: 625_000, uploadThroughput: 250_000,
  })
  await page.goto(url)
  await page.waitForSelector('.hero-folders')
  await page.waitForTimeout(3400)
  const times = []
  for (const [name, from, to] of steps) {
    const control = page.locator(from).first()
    await control.scrollIntoViewIfNeeded()
    if (!phone) {
      await control.hover()
      await page.waitForTimeout(180)
    }
    // Mark the actual click. The frame after the destination first has a
    // layout gives the browser a chance to paint. Also count frame intervals
    // through the first half-second of the new view.
    await page.evaluate(to => {
      window.sample = undefined
      window.addEventListener('click', () => {
        const start = performance.now()
        requestAnimationFrame(function check(visible) {
          if (!document.querySelector(to)?.getClientRects().length) return requestAnimationFrame(check)
          let ms, frames = 0
          requestAnimationFrame(function measure(now) {
            ms ??= performance.now() - start
            frames++
            if (now - visible < 500) requestAnimationFrame(measure)
            else window.sample = { ms, fps: frames * 1000 / (now - visible) }
          })
        })
      }, { capture: true, once: true })
    }, to)
    if (phone) await control.tap()
    else await control.click()
    await page.waitForFunction(() => window.sample, null, { polling: 50 })
    const sample = await page.evaluate(() => window.sample)
    times.push(sample)
    if (process.env.TRACE) console.error(name, sample)
  }
  await page.keyboard.press('Escape')
  await page.waitForSelector('dialog[open]', { state: 'hidden' })
  assert.deepEqual([...errors], [])
  await page.close()
  return times
}

try {
  for (let run = 0; run < runs; run++) {
    for (const url of run % 2 ? [...urls].reverse() : urls) {
      const times = await walk(url)
      ;(results[url] ??= []).push(times)
      console.error(run + 1, url, JSON.stringify(times))
    }
  }
} finally {
  await browser.close()
}
console.log('| Click | ' + urls.flatMap(url => [url + ' ms', url + ' fps']).join(' | ') + ' |')
console.log('|' + '---|'.repeat(2 * urls.length + 1))
for (const [i, [name]] of steps.entries()) {
  const median = (url, field) => results[url].map(row => row[i][field]).sort((a, b) => a - b)[runs >> 1]
  console.log('| ' + [name, ...urls.flatMap(url => [Math.round(median(url, 'ms')), median(url, 'fps').toFixed(1)])].join(' | ') + ' |')
}
// Keep each walk together. The sum of the row medians mixes different walks.
for (const url of urls) {
  const totals = results[url].map(row => row.reduce((sum, step) => sum + step.ms, 0))
  const total = totals.sort((a, b) => a - b)[runs >> 1]
  console.log(`${url} median total wait across ${steps.length} actions: ${Math.round(total)} ms`)
}
