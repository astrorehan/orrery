// Check that loading less data and splitting the bundle preserved the content
// and links on a trip through two builds of the same deployment.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { club, example, replay, snapshot } from './snapshot.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const urls = process.argv.slice(2)
assert.equal(urls.length, 2, 'Pass the URLs of both builds')
const calls = await snapshot(process.env.SNAPSHOT)
const chapters = ['start', 'owner', 'architecture', 'laws', 'codes', 'agents', 'mcp', 'threats', 'deployments', 'tests', 'api', 'status']
const routes = [
  'app', 'new', 'new?kind=prizes', 'challenge', 'challenge/recorded', 'challenge/injection',
  'docs', ...chapters.map(id => 'docs/' + id), 'terms', 'pay', 'pay?amount=10&ref=Comet', 'pay?amount=10&ref=Comet&to=base',
  ...['', '/payouts', '/activity', '/people', '/networks', '/networks/arc', '/networks/transfers', '/networks/helpers',
    '?opened', '?put&amount=5', '?payout=3', '?get=Workshop%20speaker&after=0'].map(rest => 't/' + club + rest),
  ...['', '/payouts', '/people', '/activity', '/people?payout=2'].map(rest => 't/' + example + rest),
  'not-a-page',
]
const browser = await chromium.launch()

async function reader(url, viewport, phone) {
  const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' })
  const { errors } = await replay(page, calls)
  page.on('pageerror', error => errors.add(error.message))
  await page.clock.setFixedTime(new Date('2026-12-22T18:00:00Z'))
  await page.goto(url + '#/app')
  return async route => {
    await page.evaluate(hash => { location.hash = hash }, '#/' + route)
    // Give the replay time to finish the page, history and label reads.
    await page.waitForTimeout(900)
    const main = page.locator('main:not(.opening)')
    await main.waitFor()
    const view = await main.evaluate(el => {
      const clean = text => text.normalize('NFC').replaceAll(location.origin, 'preview').replace(/\s+/g, ' ').trim()
      // The test count is computed from the source of each build.
      const text = clean(el.innerText).replace(/\b\d+ This site Its own copy of the laws/, 'This site Its own copy of the laws')
      return {
        title: document.title, text, dialog: !!el.querySelector('dialog[open]'),
        links: [...el.querySelectorAll('a')].map(a => clean(a.getAttribute('href') ?? '')),
        width: document.body.scrollWidth,
        broken: [...el.querySelectorAll('img')].filter(i => i.complete && !i.naturalWidth).map(i => i.currentSrc || i.src),
      }
    })
    assert.deepEqual([...errors, ...view.broken], [], route)
    assert.equal(view.width, viewport.width, route)
    assert(view.text && !view.text.includes('Something went wrong'), route)
    return view
  }
}

try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const readers = await Promise.all(urls.map(url => reader(url, { width, height }, width === 390)))
    let links = 0
    for (const route of routes) {
      const [before, after] = await Promise.all(readers.map(read => read(route)))
      assert.deepEqual(after, before, route)
      links += after.links.length
    }
    console.log(`${width}×${height} matched on ${routes.length} screens and ${links} links`)
    await Promise.all(browser.contexts().map(context => context.close()))
  }
} finally {
  await browser.close()
}
