// CPU of the browser at rest after the page settles. No animation-frame
// counter here, so the benchmark itself need not wake the renderer.
// Same arguments and SNAPSHOT as site.mjs.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { club, replay, snapshot } from './snapshot.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const urls = process.argv.slice(2)
const runs = Number(process.env.RUNS ?? 5)
const views = {
  home: ['', '.paper-sum'],
  agents: ['agents', '.demo-ticket'],
  app: ['app', '.folders .paper-sum'],
  new: ['new', '.kinds'],
  challenge: ['challenge', '.plot-send:enabled'],
  docs: ['docs', '.docs-cards'],
  checkout: ['pay?amount=10&ref=Comet', '.pay-amount'],
  overview: ['treasury', '.pot-value'],
  payouts: ['treasury/payouts', '#plan-title'],
  activity: ['treasury/activity', '.event'],
  networks: ['treasury/networks', '.pocket-card'],
  dialog: [`t/${club}/networks/arc`, 'dialog[open] .pocket-hero'],
}
const calls = await snapshot(process.env.SNAPSHOT)
const browser = await chromium.launch()
const system = await browser.newBrowserCDPSession()
const results = {}
async function idle(url, [route, selector]) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const { errors, requests } = await replay(page, calls)
  page.on('pageerror', error => errors.add(error.message))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  await page.goto(url + '#/' + route)
  await page.waitForSelector(selector)
  await page.waitForTimeout(2500)
  const read = async () => {
    const { processInfo } = await system.send('SystemInfo.getProcessInfo')
    const { metrics } = await cdp.send('Performance.getMetrics')
    const m = Object.fromEntries(metrics.map(({ name, value }) => [name, value]))
    return { time: m.Timestamp, cpu: processInfo.reduce((n, p) => n + p.cpuTime, 0), main: m.TaskDuration, style: m.RecalcStyleDuration + m.LayoutDuration }
  }
  const start = await read()
  const initial = requests.length
  // Long enough to include a regular 6 s ledger refresh.
  await page.waitForTimeout(6300)
  const end = await read()
  const perSecond = key => 1000 * (end[key] - start[key]) / (end.time - start.time)
  await page.close()
  assert.deepEqual([...errors], [])
  return [perSecond('cpu'), perSecond('main'), perSecond('style'), requests.length - initial]
}

try {
  for (let i = 0; i < runs; ++i) {
    for (const name of process.env.VIEWS?.split(',') ?? Object.keys(views)) {
      for (const url of i % 2 ? [...urls].reverse() : urls) {
        const row = await idle(url, views[name])
        ;(results[name + ' ' + url] ??= []).push(row)
        console.error(i + 1, name, url, row.map(n => n.toFixed(1)).join(' '))
      }
    }
  }
} finally {
  await browser.close()
}
console.log('| Route | CPU ms/s | main | style + layout | remote reads |\n|---|---|---|---|---|')
for (const [key, samples] of Object.entries(results)) {
  const medians = samples[0].map((_, i) => samples.map(row => row[i]).sort((a, b) => a - b)[runs >> 1].toFixed(i === 3 ? 0 : 1))
  console.log('| ' + [key, ...medians].join(' | ') + ' |')
}
