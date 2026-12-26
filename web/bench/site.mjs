// Chromium cold loads on one or two built sites, alternating the order.
// PLAYWRIGHT=/path/to/playwright SNAPSHOT=/tmp/read.json node bench/site.mjs http://127.0.0.1:5181/ [second URL]
// RUNS=5 PHONE=1 VIEWS=home,docs keeps five phone runs on just those pages.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { club, example, replay, snapshot } from './snapshot.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const urls = process.argv.slice(2)
const runs = Number(process.env.RUNS ?? 5)
const phone = process.env.PHONE === '1'
const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
const deviceScaleFactor = Number(process.env.DPR ?? (phone ? 3 : 1))
const routes = {
  home: ['', '.hero-folders .lm-folder-info'],
  agents: ['agents', '.demo-ticket'],
  app: ['app', '.folders .lm-folder-info'],
  new: ['new', '.kinds'],
  challenge: ['challenge', '.plot-send:enabled'],
  docs: ['docs', '.docs-cards'],
  terms: ['terms', '.terms'],
  link: ['pay', '.pay-ticket'],
  checkout: ['pay?amount=10&ref=Comet', '.pay-amount'],
  overview: [`t/${club}`, '.pot-value'],
  payouts: [`t/${club}/payouts`, '#plan-title'],
  activity: [`t/${club}/activity`, '.events .event'],
  example: [`t/${example}/activity`, '.events .event'],
  people: [`t/${club}/people`, '.roles'],
  networks: [`t/${club}/networks`, '.pocket-card'],
  transfers: [`t/${club}/networks/transfers`, '.graph-node'],
  helpers: [`t/${club}/networks/helpers`, '.movers-table'],
}
const views = process.env.VIEWS?.split(',') ?? Object.keys(routes)
assert(urls.length && runs > 0 && views.every(v => v in routes))
const calls = await snapshot(process.env.SNAPSHOT)
const browser = await chromium.launch()

async function cold(url, view) {
  const [route, selector] = routes[view]
  const page = await browser.newPage({ viewport, hasTouch: phone, isMobile: phone, deviceScaleFactor })
  const { requests, errors } = await replay(page, calls)
  page.on('pageerror', e => errors.add(e.message))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 70, downloadThroughput: 625_000, uploadThroughput: 250_000,
  })
  await page.addInitScript(selector => {
    const timing = window.timing = { lcp: 0, cls: 0, ready: 0 }
    new PerformanceObserver(list => {
      timing.lcp = list.getEntries().at(-1).startTime
    }).observe({ type: 'largest-contentful-paint', buffered: true })
    let last = 0, score = 0
    new PerformanceObserver(list => {
      // This whole test is shorter than the five-second CLS window.
      for (const e of list.getEntries()) if (!e.hadRecentInput) {
        if (e.startTime - last >= 1000) score = 0
        last = e.startTime
        score += e.value
        timing.cls = Math.max(timing.cls, score)
      }
    }).observe({ type: 'layout-shift', buffered: true })
    // First frame after the main content exists and the font has loaded.
    // The folder screens must also have all three example balances.
    function read() {
      const items = document.querySelectorAll(selector)
      const folders = selector.includes('folder-info')
      if (items.length && document.fonts.check('16px "Inter Variable"') &&
          (!folders || (items.length === 3 && [...items].every(el => el.textContent.includes('USDC'))))) {
        requestAnimationFrame(() => { timing.ready = performance.now() })
      } else requestAnimationFrame(read)
    }
    requestAnimationFrame(read)
  }, selector)
  await page.goto(url + '#/' + route, { waitUntil: 'commit' })
  await page.waitForFunction(() => performance.now() >= 4000, null, { polling: 100 })
  const data = await page.evaluate(() => {
    const entries = performance.getEntriesByType('navigation').concat(performance.getEntriesByType('resource'))
      .filter(e => new URL(e.name).origin === location.origin && e.encodedBodySize)
    const bytes = re => entries.filter(e => re.test(e.name)).reduce((n, e) => n + e.encodedBodySize, 0)
    return {
      ...window.timing, font: entries.find(e => e.name.endsWith('.woff2'))?.startTime,
      files: entries.length, kb: bytes(/./) / 1000, js: bytes(/\.js$/) / 1000, css: bytes(/\.css$/) / 1000,
      images: bytes(/\.(svg|webp)$/) / 1000, archive: bytes(/\/archive\//) / 1000,
    }
  })
  const { metrics } = await cdp.send('Performance.getMetrics')
  const of = name => 1000 * metrics.find(m => m.name === name).value
  await page.close()
  assert.deepEqual([...errors], [], view)
  assert(data.ready && data.lcp, `${view}: missing content or paint after 4 s`)
  return { ...data, reads: requests.length, main: of('TaskDuration'), script: of('ScriptDuration') }
}

const rows = {}
try {
  console.error(`Chromium ${browser.version()}, ${viewport.width}×${viewport.height} at ${deviceScaleFactor}×, ${runs} runs`)
  for (let i = 0; i < runs; ++i) {
    for (const view of views) {
      for (const url of i % 2 ? [...urls].reverse() : urls) {
        const data = await cold(url, view)
        const key = view + ' ' + url
        ;(rows[key] ??= []).push(data)
        console.error(i + 1, key, JSON.stringify(data))
      }
    }
  }
} finally {
  await browser.close()
}
const fields = Object.keys(Object.values(rows)[0][0])
console.log('| Route | ' + fields.join(' | ') + ' |')
console.log('|' + '---|'.repeat(fields.length + 1))
for (const [key, samples] of Object.entries(rows)) {
  const median = field => samples.map(s => s[field]).sort((a, b) => a - b)[samples.length >> 1]
  console.log('| ' + [key, ...fields.map(k => median(k).toFixed(k === 'cls' ? 3 : ['js', 'css', 'images', 'kb', 'archive'].includes(k) ? 1 : 0))].join(' | ') + ' |')
}
