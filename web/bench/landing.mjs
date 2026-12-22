// What the landing page costs, in numbers: CPU per scrolled second and per idle
// second, by section, on a built site.
//
//   npm run build && npx vite preview &
//   PLAYWRIGHT=/path/to/node_modules/playwright node bench/landing.mjs http://127.0.0.1:5181/ [runs] [second URL]
//
// Headless Chromium draws in software here, so "all" (every browser process,
// raster included) stands in for the GPU's work. Compare runs of the same
// machine only.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { replay, snapshot } from './snapshot.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const [first = 'http://127.0.0.1:5181/', runs = '3', ...others] = process.argv.slice(2)
const urls = [first, ...others]
const PLACES = { hero: '.hero', roles: '.daylight', orrery: '.engine', laws: '.laws', finale: '.finale' }
const SECONDS = 4

const calls = process.env.SNAPSHOT && await snapshot(process.env.SNAPSHOT)
const browser = await chromium.launch()
const system = await browser.newBrowserCDPSession()
const median = list => [...list].sort((a, b) => a - b)[list.length >> 1]
const results = {}

async function landing(url) {
  const phone = process.env.PHONE === '1'
  const viewport = phone ? { width: 390, height: 844 } : { width: 1920, height: 960 }
  const deviceScaleFactor = Number(process.env.DPR ?? (phone ? 3 : 1))
  const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone, deviceScaleFactor })
  const reads = calls && await replay(page, calls)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  await page.goto(url)
  await page.waitForSelector('.engine-facts', { state: 'attached', timeout: 60_000 })
  await page.waitForTimeout(3000)

  const read = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    const m = Object.fromEntries(metrics.map(({ name, value }) => [name, value]))
    const { processInfo } = await system.send('SystemInfo.getProcessInfo')
    return { all: processInfo.reduce((n, p) => n + p.cpuTime, 0), main: m.TaskDuration, script: m.ScriptDuration, style: m.RecalcStyleDuration + m.LayoutDuration }
  }
  const measure = async (name, act) => {
    const a = await read()
    const { frames, ms } = await page.evaluate(act, SECONDS * 1000)
    const b = await read()
    const row = { fps: frames / (ms / 1000), frame: ((b.all - a.all) * 1000) / frames }
    for (const key of Object.keys(a)) row[key] = ((b[key] - a[key]) * 1000) / (ms / 1000)
    const key = others.length ? name + ' ' + url : name
    ;(results[key] ??= []).push(row)
  }
  const still = ms => new Promise(done => {
    const start = performance.now()
    let frames = 0
    const step = now => { frames++; if (now - start < ms) requestAnimationFrame(step); else done({ frames, ms: now - start }) }
    requestAnimationFrame(step)
  })
  /** Scrolls through the part of the page in `window.__part` at a constant speed. */
  const scroll = ms => new Promise(done => {
    const [from, to] = window.__part
    const start = performance.now()
    let frames = 0
    const step = now => {
      frames++
      window.scrollTo(0, from + (to - from) * Math.min(1, (now - start) / ms))
      if (now - start < ms) requestAnimationFrame(step); else done({ frames, ms: now - start })
    }
    requestAnimationFrame(step)
  })

  for (const [name, selector] of Object.entries(PLACES)) {
    await page.evaluate(sel => {
      const box = document.querySelector(sel).getBoundingClientRect()
      const middle = scrollY + box.top + box.height / 2 - innerHeight / 2
      window.scrollTo(0, middle)
    }, selector)
    await page.waitForTimeout(1200)
    await measure(`${name}, still`, still)
  }
  for (const [name, selector] of [['laws', '.laws'], ['whole page', '#main']]) {
    await page.evaluate(sel => {
      const box = document.querySelector(sel).getBoundingClientRect()
      window.__part = [scrollY + box.top, scrollY + box.bottom - innerHeight]
      window.scrollTo(0, window.__part[0])
    }, selector)
    await page.waitForTimeout(1200)
    await measure(`${name}, scrolled`, scroll)
  }
  await page.close()
  assert.deepEqual(errors, [])
  if (reads) assert.deepEqual([...reads.errors], [])
}
try {
  for (let run = 0; run < Number(runs); run++) {
    for (const url of run % 2 ? [...urls].reverse() : urls) {
      await landing(url)
      console.error(run + 1, url)
    }
  }
} finally {
  await browser.close()
}

console.log(`Median of ${runs}. CPU in ms per second, and in ms per frame drawn; fps in software rendering.`)
console.log('| Where | fps | CPU per frame | all processes | main thread | script | style + layout |\n|---|---|---|---|---|---|---|')
for (const [name, rows] of Object.entries(results)) {
  const of = key => median(rows.map(r => r[key])).toFixed(key === 'fps' ? 1 : 0)
  console.log(`| ${name} | ${of('fps')} | ${of('frame')} | ${of('all')} | ${of('main')} | ${of('script')} | ${of('style')} |`)
}
