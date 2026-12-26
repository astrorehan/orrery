// Run against web/dist with VITE_DATA=chain. The readings come from the
// testnet bill in demo/bill.json. No account, server or network required.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import deployment from '../../deployments.json' with { type: 'json' }
import recorded from '../../demo/bill-delivery.json' with { type: 'json' }
import sample from '../../demo/bill.json' with { type: 'json' }
import calls from './reads-6387559.json' with { type: 'json' }
import { invocation, scval } from '../src/data/xdr.ts'

const engine = process.env.BROWSER ?? 'chromium'
const playwright = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const browser = await playwright[engine].launch({ executablePath: process.env.BROWSER_PATH })
const root = new URL('../dist/', import.meta.url)
const site = 'http://localhost/'
const bill = site + '#/t/' + sample.treasury + '?payout=1'
const archive = JSON.parse(readFileSync(new URL('archive/' + sample.treasury + '.json', root)))
const reader = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'
const pageCall = invocation(reader, deployment.desk.contractId, 'page', [{ address: sample.treasury }])
const labelsCall = invocation(reader, deployment.desk.contractId, 'labels', [{ address: sample.treasury }, { vec: [{ u64: 1n }] }])
const sendCheck = invocation(reader, sample.treasury, 'execute_obligation', [{ u64: 1n }])
// The recorded readings are older than Comet Club's move, so they have it under its old address.
const clubCall = address => invocation(reader, deployment.desk.contractId, 'page', [{ address }])
calls[clubCall(deployment.hub.contractId)] = calls[clubCall('CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP')]
const paid = archive.events.find(e => scval(e.topic[0]) === 'paid')

async function check(width, height, reduced) {
  const phone = width < 760
  const page = await browser.newPage({
    viewport: { width, height }, isMobile: phone && engine !== 'firefox', hasTouch: phone,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(10_000)
  let stage = 'paid'
  let arrived = true
  let offline = false
  const headers = { 'access-control-allow-origin': '*' }
  const visible = () => archive.events.filter(e => e.ledger <= sample[stage].latestLedger)
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === 'http://localhost') {
      if (url.pathname === `/archive/${sample.treasury}.json`) {
        return route.fulfill({ json: { ...archive, events: visible(), to: sample[stage].latestLedger } })
      }
      const file = new URL(url.pathname.slice(1) || 'index.html', root)
      assert(file.href.startsWith(root.href))
      // A treasury without an archive file yet is a plain 404 to the site.
      return existsSync(file) ? route.fulfill({ path: fileURLToPath(file) }) : route.fulfill({ status: 404 })
    }
    if (offline) return route.fulfill({ status: 403, headers })
    if (url.pathname.endsWith('/messages/27') && url.searchParams.get('transactionHash') === paid.txHash) {
      const messages = arrived ? recorded.messages : recorded.messages.map(m => ({ ...m, destinationMintTxHash: null }))
      return route.fulfill({ json: { messages }, headers })
    }
    const { id, method, params } = request.postDataJSON() ?? {}
    const { latestLedger, xdr } = sample[stage]
    let result
    if (method === 'getHealth') result = { latestLedger, oldestLedger: latestLedger - 100_000 }
    if (method === 'getEvents') {
      const read = Number(BigInt(params.pagination.cursor?.split('-')[0] ?? 0) >> 32n)
      const events = visible().filter(e => e.ledger > read && e.ledger >= (params.startLedger ?? 0))
      result = { latestLedger, events, cursor: (BigInt(latestLedger) << 32n) + '-0' }
    }
    if (method === 'simulateTransaction') {
      const tx = params.transaction
      if (tx === pageCall || tx === labelsCall) result = { latestLedger, results: [{ xdr: tx === pageCall ? xdr : sample.labels }] }
      else if (tx === sendCheck) result = { latestLedger, results: [] }
      else result = calls[tx]
    }
    if (!result) {
      errors.push(`Unexpected request ${method ?? url.host}`)
      return route.abort()
    }
    return route.fulfill({ json: { jsonrpc: '2.0', id, result }, headers })
  })

  const button = name => page.getByRole('button', { name, exact: true })
  const saveReceipt = async () => {
    const file = page.waitForEvent('download')
    await button('Save receipt').click()
    const download = await file
    assert.match(download.suggestedFilename(), /^orrery-[A-Z2-7]+-1\.txt$/)
    const receipt = readFileSync(await download.path(), 'utf8')
    const links = await page.locator('dialog a.ext').evaluateAll(a => a.map(el => el.href))
    for (const url of links) assert.equal(receipt.split(url).length, 2, 'one copy of ' + url)
    assert.equal(links.length, 5)
    assert.match(receipt, /1\.01 USDC received on Base Sepolia/)
    assert.match(receipt, /1\.11 USDC left the pot/)
    assert.match(receipt, /Delivery cost 0\.10 USDC/)
    assert.ok(receipt.includes(recorded.messages[0].decodedMessage.decodedMessageBody.mintRecipient))
    assert.ok(receipt.includes(bill))
    assert.equal(receipt.includes('Includes archived testnet records.'), offline)
    for (const giver of scval(sample.paid.xdr).givers.list) {
      assert.ok(receipt.includes(giver.who[1]))
      assert.equal(receipt.split((Number(giver.total) / 1e7).toFixed(2) + ' USDC').length, 2)
    }
    await download.delete()
  }
  const checkWidth = async () => {
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('body, main, dialog[open], .lm-window-inner, .bill-paper')]
      .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)), [], `${engine}, ${width}px, ${stage} at ${page.url()}`)
  }
  await page.goto(site)
  await page.locator('.hero').getByRole('link', { name: 'Split a bill', exact: true }).click()
  const ticket = page.locator('.bill-ticket')
  await ticket.waitFor()
  assert.match(await ticket.innerText(), /18\.00/)
  await button('One fewer person').click()
  await page.getByLabel('Bill total').fill('10')
  assert.match(await ticket.innerText(), /3\.34[\s\S]*6\.66/)
  await page.getByLabel('People', { exact: true }).fill('1')
  await page.locator('.bill-people .field-problem').waitFor()
  await button('One more person').click()
  await page.getByLabel('Bill total').fill('999999999999.99')
  await checkWidth()
  await page.getByLabel('Bill total').fill('1.01')
  await page.getByRole('radio', { name: 'Someone else' }).check()
  await page.getByLabel('Their address').fill(recorded.messages[0].decodedMessage.decodedMessageBody.mintRecipient)
  await page.getByLabel('What for?').fill('Team entry fee')
  await button('Open & approve').click()
  await page.getByText('Pick the recipient’s network').waitFor()
  await page.getByRole('radio', { name: 'Base', exact: true }).check()
  assert.match(await ticket.innerText(), /0\.56[\s\S]*0\.55[\s\S]*1\.11/)
  await checkWidth()
  assert.equal(await page.evaluate(() => localStorage.getItem('orrery.account')), null)
  await page.getByRole('link', { name: 'See a paid bill' }).click()
  await page.waitForURL(bill)
  await page.locator('dialog .way[data-state="done"]').waitFor()
  await checkWidth()
  assert.equal(await page.locator('.bill-gifts li').count(), 2)
  assert.deepEqual((await page.locator('dialog a.ext').evaluateAll(links => links.map(link => link.href.split('/').at(-1)))).sort(),
    [...visible().filter(e => ['obligation', 'paid', 'put_in'].includes(scval(e.topic[0]))).map(e => e.txHash), recorded.messages[0].destinationMintTxHash].sort())
  assert.equal(await page.locator('dialog .submit, dialog .send, dialog .lm-slide').count(), 0)
  await saveReceipt()

  // A missing RPC and a missing Circle response must leave the real archive
  // readable and clearly labelled. This view must have no payment controls.
  offline = true
  await page.reload()
  await page.getByText('Saved testnet receipt').waitFor()
  await page.locator('dialog .way[data-state="done"]').waitFor()
  assert.equal(await page.locator('dialog a.ext').count(), 5)
  await saveReceipt()
  assert.equal(await page.locator('dialog .submit, dialog .send, dialog .lm-slide').count(), 0)
  await checkWidth()
  offline = false
  stage = 'open'
  // A second request or a made-up amount on a bill link has no say in the share.
  await page.goto(site + '#/split')
  await page.goto(bill + '&put=network&amount=200&to=someone')
  await page.reload()
  await button('Chip in 0.56 USDC').waitFor()
  await button('QR code').click()
  assert.equal(await page.locator('.bill-window code').textContent(), bill)
  await button('QR code').click()
  await button('Chip in 0.56 USDC').click()
  const amount = page.getByLabel('Amount', { exact: true })
  assert.equal(await amount.inputValue(), '0.56')
  await amount.fill('1.12')
  await page.locator('dialog .submit:disabled').waitFor()
  await amount.fill('999999999999.99')
  await checkWidth()
  await button('Use 0.56 USDC').click()
  await checkWidth()
  await page.keyboard.press('Escape')
  await button('Chip in 0.56 USDC').waitFor()

  await page.goto(bill)
  // One friend pays as a second one looks on. Check the moving balance
  // and the still-open form, then visit again on the very same URL.
  await button('Chip in 0.56 USDC').click()
  stage = 'partial'
  await page.locator('dialog .field-problem').waitFor()
  await button('Use 0.55 USDC').click()
  assert.equal(await amount.inputValue(), '0.55')
  await page.keyboard.press('Escape')
  await button('Chip in 0.55 USDC').waitFor()
  await page.locator('.bill-gifts summary').click()
  await page.locator('.bill-gifts li').waitFor()
  assert.equal(await page.locator('.bill-gifts li').count(), 1)
  await checkWidth()
  stage = 'covered'
  await page.reload()
  await page.locator('dialog .send').waitFor()
  assert.equal(await page.locator('.bill-actions').count(), 0)
  await checkWidth()
  stage = 'paid'
  arrived = false
  await page.reload()
  await page.locator('dialog .way[data-state="busy"]').waitFor()
  assert.equal(await page.locator('dialog a[href*="basescan.org"]').count(), 0)
  assert.equal(await button('Save receipt').count(), 0)
  arrived = true
  await page.reload()
  await page.locator('dialog .way[data-state="done"]').waitFor()
  assert.equal(await page.getByText('Saved testnet receipt').count(), 0)
  assert.equal(page.url(), bill)
  assert.equal(await page.evaluate(() => localStorage.getItem('orrery.account')), null)
  await page.keyboard.press('Escape')
  await button('Share').click()
  await page.waitForURL(bill)
  await page.locator('dialog .way[data-state="done"]').waitFor()

  // A reload between approval and its reply may leave the original draft
  // in this browser. Reopening it should lead to the existing receipt.
  // Only the owner's public address is present. No signer is available.
  const { card, state } = scval(sample.open.xdr)
  const key = 'orrery.plan.' + sample.treasury
  await page.evaluate(({ owner, key, draft }) => {
    localStorage.setItem('orrery.wallet', owner)
    localStorage.setItem(key, JSON.stringify([draft]))
  }, {
    owner: state.owner, key,
    draft: { firstBill: true, label: card.name, amount: '1.01', domain: 6, to: recorded.messages[0].decodedMessage.decodedMessageBody.mintRecipient },
  })
  await page.keyboard.press('Escape')
  await page.waitForURL(bill.split('?')[0])
  await page.reload()
  await button('Finish your plan').click()
  await page.locator('dialog input[type="datetime-local"]').waitFor()
  await button('Approve 1 payout').click()
  await page.waitForURL(bill)
  await page.locator('dialog .way[data-state="done"]').waitFor()
  assert.equal(await page.evaluate(k => localStorage.getItem(k), key), null)
  assert.deepEqual(errors, [])
  console.log(`${engine} ${width}×${height}, ${reduced ? 'reduced' : 'motion'} passed`)
  await page.close()
}

try {
  for (const [width, height] of [[1440, 900], [390, 844], [320, 740]]) {
    for (const reduced of [true, false]) await check(width, height, reduced)
  }
} finally {
  await browser.close()
}
