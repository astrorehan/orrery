// On a built site, with the same optional Playwright install as landing.mjs:
// PLAYWRIGHT=/path/to/node_modules/playwright node bench/motion.mjs http://127.0.0.1:5181/
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const url = process.argv[2] ?? 'http://127.0.0.1:5181/'

async function check(browser, width, height, reduced) {
  const phone = width < 760
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: phone, hasTouch: phone,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  // No testnet required. Hold the entry script and one chapter to see both
  // loading states even on localhost.
  await page.route('https://**/*', route => route.abort())
  const entry = Promise.withResolvers()
  const docs = Promise.withResolvers()
  await page.route('**/assets/*.js', async route => {
    if (/\/Docs-/.test(route.request().url())) await docs.promise
    else await entry.promise
    await route.continue()
  })
  await page.addInitScript(() => {
    window.effects = []
    addEventListener('animationstart', e => window.effects.push(e.animationName))
    addEventListener('transitionrun', e => {
      if (e.target.matches('.app-nav') && e.pseudoElement === '::before') window.effects.push('rail')
    })
  })
  const effect = async name => {
    if (!reduced) await page.waitForFunction(n => window.effects.includes(n), name)
    else assert.deepEqual(await page.evaluate(() => document.getAnimations().map(a => a.id)), [])
  }
  const show = selector => page.waitForSelector(selector, { state: 'visible' })
  await page.goto(url, { waitUntil: 'commit' })
  await show('.boot .orbit-loader')
  await effect('orbit-turn')
  entry.resolve()
  await show('.hero')
  const header = page.locator('.open-app')
  if (phone) {
    const box = await header.boundingBox()
    assert(box.x + box.width <= width - 8, 'Open app extends off screen')
    const centres = await page.locator('.hero-folders').evaluate(row => {
      const offset = index => {
        const box = row.children[index].getBoundingClientRect()
        return box.x + box.width / 2 - innerWidth / 2
      }
      const middle = offset(1)
      row.scrollLeft = 0
      const first = offset(0)
      row.scrollLeft = row.scrollWidth
      return [middle, first, offset(2)]
    })
    assert(centres.every(n => Math.abs(n) < 2), 'Unreachable folder: ' + centres)
  } else {
    const box = await header.boundingBox()
    await header.hover()
    assert.deepEqual(await header.boundingBox(), box)
    if (!reduced) await page.waitForFunction(() => {
      const arrow = getComputedStyle(document.querySelector('.open-app svg'))
      return new DOMMatrix(arrow.transform).m41 > 0
    })
    // Dragging the coin should suppress that pointer's click only. A keyboard
    // activation immediately afterwards still gets the offline response.
    await page.locator('.engine').evaluate(el => el.scrollIntoView({ block: 'center' }))
    const coin = page.locator('.coin')
    const rect = await coin.boundingBox()
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 22, y - 7, { steps: 4 })
    await show('.orrery[data-grabbed]')
    await page.mouse.up()
    await show('.orrery:not([data-grabbed])')
    await coin.press('Enter')
    await show('.orrery[data-verdict="offline"]')
    await coin.press('Escape')
    await show('.orrery:not([data-verdict])')
    await page.evaluate(() => window.scrollTo(0, 0))
  }
  await page.locator('.site-header a[aria-label="Docs"]').click()
  await show('main.opening [role="status"]')
  docs.resolve()
  await show('main.docs-index:focus')
  await show('.scroll-thumb')
  assert.equal(await page.locator('.scroll-thumb').evaluate(el => getComputedStyle(el).position), 'fixed')
  await page.locator('.docs-cards a[href="#/docs/start"]').click()
  await show('.doc-section')
  await page.locator('.doc-next').click()
  await page.waitForSelector('.docs-nav [aria-current][href="#/docs/owner"]', { state: 'attached' })
  assert.equal(await page.evaluate(() => document.documentElement.clientWidth), width)
  await header.click()
  await show('main.treasuries:focus')
  await page.locator('.app-nav a[href="#/new"]').click()
  await show('main.open:focus')
  await effect('rail')
  if (!reduced) await page.evaluate(() => { window.effects = [] })
  await page.locator('.kinds label').nth(1).click()
  await effect('spring')
  await page.locator('.open-form .submit').click()
  await show('.field-problem')
  const you = page.locator('.you')
  await you.focus()
  await page.keyboard.press('Enter')
  await show('dialog[open]')
  await effect('window-in')
  await page.keyboard.press('Escape')
  await show('.you:focus')
  await page.locator('.app-nav a[href="#/challenge"]').click()
  await show('.stage')
  await page.locator('a[href="#/challenge/recorded"]').click()
  await show('.recorded')
  await effect('choose')
  await page.evaluate(() => { location.hash = '#/treasury/networks' })
  await show('.treasury > .reading')
  await page.locator('.tabs-line a').last().click()
  await show('.tabs-line [aria-current][href$="/helpers"]')
  await effect('settle')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await show('[data-motion="off"]')
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
  assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
  assert.deepEqual(errors, [])
  if (reduced) assert.deepEqual(await page.evaluate(() => window.effects), [])
  console.log(`${width}×${height}, ${reduced ? 'reduced' : 'motion'}: passed`)
  await page.close()
}

const browser = await chromium.launch()
try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 740]]) {
    for (const reduced of [false, true]) await check(browser, width, height, reduced)
  }
} finally {
  await browser.close()
}
