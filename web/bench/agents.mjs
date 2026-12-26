// Offline browser checks against a production build. Run after VITE_DATA=chain
// npm run build. Use PLAYWRIGHT to point to a separate Playwright install.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { replay, club, example } from './snapshot.mjs'
import frozen from './reads-6387559.json' with { type: 'json' }
import speaker from '../../demo/speaker-delivery.json' with { type: 'json' }
import deployment from '../../deployments.json' with { type: 'json' }
import { argBase64, invocation, scval } from '../src/data/xdr.ts'
import { fromNative, U } from '../src/data/model.ts'
import { suggestion } from '../src/data/suggestion.ts'
import { REPLAY_HUB } from '../src/data/route.ts'

const engine = process.env.BROWSER ?? 'chromium'
const browser = await createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')[engine].launch()
const root = new URL('../dist/', import.meta.url)
const receipt = '#/t/' + REPLAY_HUB + '?payout=4&first'
// Keep the quote inputs fixed at the recorded balances, even after a migration.
// Navigation to the live club must still use the current deployment address.
const reader = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'
const pageCall = id => invocation(reader, deployment.desk.contractId, 'page', [{ address: id }])
const readings = { ...frozen, [pageCall(club)]: frozen[pageCall(REPLAY_HUB)] }

// Payouts added to the archive after the snapshot have no recorded label.
for (const id of [REPLAY_HUB, club]) {
  const { labels } = scval(readings[pageCall(id)].results[0].xdr)
  const { events } = JSON.parse(readFileSync(new URL('../public/archive/' + id + '.json', import.meta.url)))
  const past = events.filter(e => ['paid', 'cancelled', 'vetoed'].includes(scval(e.topic[0])))
  const ids = [...new Set(past.map(e => String(scval(e.topic[1]))))].filter(n => !(n in labels)).slice(-60)
  const call = invocation(reader, deployment.desk.contractId, 'labels', [{ address: id }, { vec: ids.map(n => ({ u64: BigInt(n) })) }])
  readings[call] ??= { results: [{ xdr: argBase64({ vec: ids.map(() => ({ string: '' })) }) }] }
}

// Change just the two Stellar balances used by the planner in a copy of
// the frozen reading. The simulated quote never goes to a real network.
function quoteFixture(gift) {
  const call = pageCall(club)
  const saved = readings[call]
  const encoded = saved.results[0].xdr
  const original = scval(encoded).state.pockets[0]
  const hex = n => Buffer.from(argBase64({ i128: n }), 'base64').toString('hex')
  const old = hex(original.e)
  const bytes = Buffer.from(encoded, 'base64').toString('hex')
  assert.equal(bytes.split(old).length, 3)
  const xdr = Buffer.from(bytes.replaceAll(old, hex(original.e + gift * U)), 'hex').toString('base64')
  const { from, to, expected } = suggestion(fromNative(scval(xdr).state))
  const quote = invocation(reader, club, 'quote_move', [
    { symbol: from.name }, { symbol: to.name }, { i128: expected.amount },
  ])
  const response = terms => ({ latestLedger: saved.latestLedger, results: [{
    xdr: argBase64({ map: Object.entries(terms).map(([key, n]) => [key, key === 'deadline' ? { u64: n } : { i128: n }]) }),
  }] })
  return {
    call, quote, state: { latestLedger: saved.latestLedger, results: [{ xdr }] },
    good: response(expected), changed: response({ ...expected, tip: 0n }),
  }
}

async function quotes() {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(6500)
  const a = quoteFixture(5n)
  const b = quoteFixture(6n)
  const calls = { ...readings, [a.call]: a.state, [a.quote]: a.good, [b.quote]: b.changed }
  await page.route('http://localhost/**', assets)
  const { errors, requests } = await replay(page, calls)
  page.on('pageerror', e => errors.add(e.message))
  await page.clock.install()
  await page.goto('http://localhost/#/t/' + club + '/networks/transfers')
  const button = page.locator('.next-move .lm-slide')
  await button.waitFor()
  const effect = page.locator('.move-effect')
  assert.match(await effect.innerText(), /16\.9500009 → 12\.0000009 USDC/)
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 360)
  calls[a.call] = b.state
  await page.clock.fastForward(7000)
  await page.getByText('Check again').waitFor()
  assert.equal(await button.count(), 0, 'a mismatched quote must not enable a transfer')
  calls[b.quote] = b.good
  await page.getByText('Check again').click()
  await button.waitFor()
  // The larger balance makes a different route a better fit.
  assert.match(await effect.innerText(), /17\.9500009 → 10\.4500009 USDC/)
  assert.match(await effect.innerText(), /OP 2\.50 → 10\.00 USDC/)
  await page.route('https://**/*', route => route.abort())
  await page.clock.fastForward(31_000)
  await page.getByText(/Waiting for a fresh balance/).waitFor()
  assert.equal(await button.count(), 0, 'an expired quote must not enable a transfer')
  assert(!requests.includes('sendTransaction'))
  assert.deepEqual([...errors], [])
  console.log(engine, 'changed quote, retry and expired state passed')
  await page.close()
}

async function assets(route) {
  const request = route.request()
  assert.equal(request.method(), 'GET')
  const url = new URL(request.url())
  assert(!url.pathname.endsWith('/api'))
  const file = new URL(url.pathname.replace(/^\/(orrery\/)?/, '') || 'index.html', root)
  assert(file.href.startsWith(root.href))
  return route.fulfill({ path: fileURLToPath(file) })
}

async function visit(width, height, base, reduced) {
  const phone = width < 760
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: phone && engine !== 'firefox', hasTouch: phone,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  page.setDefaultTimeout(8000)
  const errors = []
  const external = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (/content security policy/i.test(message.text())) errors.push(message.text())
  })
  const site = 'http://localhost' + base
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (!url.href.startsWith(site)) {
      external.push(url.host)
      return route.abort()
    }
    return assets(route)
  })

  const go = async hash => page.goto(site + hash)
  const main = page.locator('#main')
  const layout = async () => {
    await page.evaluate(() => document.fonts.ready)
    const issues = await page.evaluate(() => {
      const outside = [...document.querySelectorAll('.demo-bar, .demo-story, .demo-ticket, .demo-result, .demo-controls a, .demo-proofs a, .demo-steps a')].filter(el => {
        const r = el.getBoundingClientRect()
        return r.width && (r.left < -1 || r.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
      })
      return [...outside.map(el => el.innerText), ...[...document.querySelectorAll('img')].filter(i => i.complete && !i.naturalWidth).map(i => i.src)]
    })
    assert.deepEqual(issues, [], page.url())
    assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
  }
  const active = async step => {
    await page.locator('.demo-steps [aria-current="step"][href="#/agents/' + step + '"]').waitFor()
    assert(!/unavailable/i.test(await main.innerText()))
    await layout()
  }

  // The entire replay works before a single external read, including cold links.
  await go('#/agents')
  await active('payment')
  assert.match(await main.innerText(), /Pilot sent the first payment/)
  assert.equal(await page.locator('.demo-links a').getAttribute('href'), receipt)
  const proof = page.locator('.demo-proofs summary')
  await proof.focus()
  await page.keyboard.press('Enter')
  const mint = speaker.messages[0].destinationMintTxHash
  assert.equal(await page.locator('.demo-records a[href$="' + mint + '"]').count(), 1)
  await page.keyboard.press('Enter')
  await page.locator('.demo-next').focus()
  await page.keyboard.press('Enter')
  await active('transfer')
  assert.equal(await page.locator('.demo-links a').getAttribute('href'), '#/t/' + club + '/networks/transfers')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main')
  assert.match(await main.innerText(), /0\.05 USDC/)
  await page.locator('.demo-explain').first().locator('summary').click()
  assert.match(await main.innerText(), /35\.991 USDC/)
  await page.locator('.demo-reserve summary').click()
  assert.match(await main.innerText(), /1\.01006 USDC/)
  await page.locator('.demo-next').click()
  await active('challenge')
  assert.match(await main.innerText(), /Refused · 101/)
  if (phone) await page.locator('.demo-compare button').last().tap()
  else await page.locator('.demo-compare button').last().click()
  assert.match(await main.innerText(), /0\.009952 USDC/)
  assert.match(await main.innerText(), /19 min 5 s/)
  await proof.click()
  await layout()
  await page.goBack()
  await active('transfer')
  await page.goForward()
  await active('challenge')
  await page.locator('.demo-next').click()
  await active('payment')
  await go('#/agents/other')
  await active('payment')
  await page.reload()
  await active('payment')
  if (width === 1440) {
    // A 1440×900 desktop at 200% has a 720×450 CSS viewport.
    await page.setViewportSize({ width: 720, height: 450 })
    for (const step of ['transfer', 'challenge', 'payment']) {
      await page.locator('.demo-steps a[href="#/agents/' + step + '"]').click()
      await proof.click()
      assert.equal(await page.evaluate(() => document.body.scrollWidth), 720)
      assert(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    }
    await page.setViewportSize({ width, height })
  }
  assert.deepEqual(external, [], 'The replay must not use RPC, a wallet or an API')
  assert.equal(await page.evaluate(() => localStorage.length), 0)

  // The receipt has independent evidence if both the RPC and Circle are down.
  await page.locator('.demo-links a').click()
  const dialog = page.locator('dialog')
  await dialog.locator('.way[data-state="done"]').waitFor()
  assert.match(await dialog.innerText(), /Saved testnet receipt/)
  assert.equal(await dialog.locator('a[href$="' + mint + '"]').count(), 1)
  await dialog.locator('a[href="#/agents/payment"]').click()
  await active('payment')
  const { requests, errors: unexpected } = await replay(page, readings)
  await go('#/')
  const watch = page.getByRole('button', { name: 'Watch an agent work' })
  await watch.waitFor()
  await page.locator('.hero-folders .paper-sum').first().waitFor()
  for (const item of [watch, ...['new', 'split', 'challenge'].map(name => page.locator('.hero a[href="#/' + name + '"]'))]) {
    const box = await item.boundingBox()
    assert(box && box.y >= 0 && box.y + box.height <= height && box.x >= 0 && box.x + box.width <= width, 'first screen')
  }
  assert.equal(await page.locator('.hero-folders a').count(), 3)
  await watch.click()
  await active('payment')
  await page.locator('.demo-links a').click()
  await dialog.locator('.way[data-state="done"]').waitFor()
  assert.equal(await dialog.locator('a[href$="' + mint + '"]').count(), 1)
  await page.keyboard.press('Escape')
  await go('#/t/' + club + '/payouts')
  await page.locator('.plan-agent').waitFor()
  await page.locator('.plan-agent a').click()
  await active('payment')
  await go('#/t/' + club + '/networks/transfers')
  await page.locator('.pilot-link').waitFor()
  await go('#/t/' + club + '/networks/helpers')
  await page.locator('.pilot-note .ext').waitFor()
  await page.locator('.pilot-note .more').click()
  await active('transfer')
  await go('#/t/' + example)
  await page.locator('.treasury .flow').first().waitFor()
  assert.equal(await page.locator('a[href*="/networks"]').count(), 0)
  await go('#/t/' + example + '?put&amount=5')
  await dialog.getByText(/Put money in /).first().waitFor()
  await page.keyboard.press('Escape')
  await go('#/challenge/injection')
  await page.locator('.injection-model').waitFor()
  assert.equal(await page.locator('.injection-model li').count(), 3)
  await go('#/challenge/recorded')
  await page.locator('.recorded-list').waitFor()
  await page.locator('.recorded .agent-context a').click()
  await active('challenge')
  await go('#/challenge')
  await page.locator('.plot-send:enabled').waitFor()
  await go('#/new')
  await page.locator('.kinds').waitFor()
  await page.locator('.app-nav a[href="#/agents"]').click()
  await active('payment')
  await go('#/split')
  await page.getByText('See a paid bill').waitFor()
  assert(!requests.includes('sendTransaction'))
  assert.deepEqual([...errors, ...unexpected], [])
  console.log(engine, width + '×' + height, base, reduced ? 'reduced motion' : 'motion', 'passed')
  await page.close()
}

// The export must open directly from disk without any network or server.
async function fromDisk() {
  const url = new URL('../../target/orrery-replay.html', import.meta.url).href
  const page = await browser.newPage({ offline: true })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', e => { if (e.type() === 'error') errors.push(e.text()) })
  page.on('request', r => {
    if (!r.url().startsWith('data:') && r.url().split('#')[0] !== url) errors.push(r.url())
  })
  await page.goto(url)
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    for (const id of ['payment', 'transfer', 'challenge']) {
      await page.locator('.demo-steps a[href="#/agents/' + id + '"]').click()
      await page.locator('.demo-steps a[aria-current="step"][href="#/agents/' + id + '"]').waitFor()
      await page.locator('.demo-proofs summary').click()
      assert(await page.locator('.demo-records a[href^="https://"]').count() >= 3)
      assert.equal(await page.locator('a[href^="#/"]:not([href^="#/agents"])').count(), 0)
      assert.equal(await page.evaluate(() => document.body.scrollWidth), width)
      await page.evaluate(() => Promise.all([...document.images].map(image => image.decode())))
    }
    await page.locator('.demo-compare button').last().click()
    assert.match(await page.locator('.demo-result').innerText(), /0\.009952 USDC/)
    await page.goBack()
    await page.getByText('Pilot follows fixed rules.').waitFor()
    await page.goForward()
    await page.locator('.demo-next').click()
    await page.getByText('Pilot sent the first payment.').waitFor()
  }
  assert.deepEqual(errors, [])
  console.log(engine, 'standalone file passed with the network offline')
  await page.close()
}

try {
  if (process.argv.includes('--file')) await fromDisk()
  else {
    await quotes()
    for (const [width, height, base, reduced] of [
      [390, 844, '/orrery/', true], [1440, 900, '/', false], [360, 740, '/', false],
      [768, 1024, '/orrery/', false], [320, 640, '/', true],
    ]) await visit(width, height, base, reduced)
  }
} finally {
  await browser.close()
}
