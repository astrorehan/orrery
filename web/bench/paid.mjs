// Paying somebody who has no wallet, from first to last, in the built site and
// on testnet: they open a payout link, make a passkey and send one line back;
// the owner approves; the USDC arrives in an account only the passkey opens;
// and they send it on.
//
//   npm run build && npx vite preview &
//   PLAYWRIGHT=/path/to/node_modules/playwright node bench/paid.mjs http://localhost:5181/
//
// Owner and payee are browsers of their own. The payee's has Chromium's virtual
// authenticator, and the spare key is LetMeIn's practice login.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import stellar from '../../chains/stellar.json' with { type: 'json' }
import { READER, simulate } from '../src/data/rpc.ts'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const [url = 'http://localhost:5181/'] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const began = Date.now()
const say = text => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)}s  ${text}`)
const shot = async (page, what) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${what}.png` })
/** What the USDC contract says an address holds, asked past the site. */
const held = async address => BigInt(await simulate(stellar.rpc, READER, stellar.usdc, 'balance', [{ address }]))
const errors = []

async function person(who, path, viewport) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  page.setDefaultTimeout(120_000)
  page.on('pageerror', error => errors.push(`${who}: ${error.message}`))
  page.on('response', async response => {
    if (response.request().method() !== 'POST' || !response.request().postData()?.includes('"sendTransaction"')) return
    const { result } = await response.json().catch(() => ({}))
    if (result?.status === 'PENDING') say(`${who}: transaction ${result.hash}`)
  })
  await page.goto(url + path)
  return page
}
const fits = async (page, where) => assert.ok(await page.evaluate(() => [...document.querySelectorAll('body, dialog[open], .lm-window-inner')].every(el => el.scrollWidth <= el.clientWidth + 1)), `${where} is wider than the screen`)

try {
  const owner = await person('owner', '#/new', { width: 1280, height: 900 })
  await owner.getByLabel('Name', { exact: true }).fill('Garage band')
  await owner.getByRole('button', { name: 'Open it' }).click()
  await owner.waitForURL(/opened/)
  const id = /C[A-Z2-7]{55}/.exec(owner.url())[0]
  say(`the treasury is ${id}`)
  await owner.goto(`${url}#/t/${id}?put&amount=3`)
  await owner.getByRole('button', { name: /^Put in/ }).click()
  await owner.getByText('USDC is in').waitFor()
  say('3 USDC is in the pot')

  const friend = await person('friend', `#/t/${id}?get=Drummer`, { width: 390, height: 844 })
  await friend.getByRole('radio', { name: 'A passkey' }).check()
  await friend.getByText('Get paid with a passkey').waitFor()
  await fits(friend, 'choosing a passkey')
  await friend.waitForTimeout(600)
  await shot(friend, 'paid-1-choose')
  const name = `drum-${Date.now().toString(36)}`
  await friend.getByLabel('A name for it').fill(name)
  await friend.getByLabel('A practice login').check()
  await friend.getByRole('button', { name: 'Make the passkey' }).click()
  await friend.getByText('your LetMeIn account.').waitFor()
  await friend.getByRole('button', { name: 'Prepare my reply' }).click()
  const line = await friend.locator('.address-card code').textContent()
  const account = /C[A-Z2-7]{55}/.exec(line)[0]
  await fits(friend, 'the reply')
  await shot(friend, 'paid-2-reply')
  assert.equal(await held(account), 0n)
  say(`the friend's passkey opened ${account}, and their reply is "${line}"`)

  await owner.goto(`${url}#/t/${id}/payouts`)
  await owner.getByRole('button', { name: /^Plan / }).first().click()
  const plan = owner.getByRole('dialog')
  while (await plan.getByRole('button', { name: /^Remove / }).count() > 1) await plan.getByRole('button', { name: /^Remove / }).last().click()
  await plan.getByPlaceholder('1st place').fill('Drummer')
  await plan.getByPlaceholder('G… or 0x…').fill(account)
  await plan.getByPlaceholder('0.00').fill('2')
  await plan.getByRole('button', { name: 'Send now' }).click()
  await owner.getByRole('dialog').getByRole('link', { name: 'Transaction' }).waitFor()
  await shot(owner, 'paid-3-paid')
  for (let i = 0; i < 60 && await held(account) === 0n; i++) await owner.waitForTimeout(2000)
  assert.equal(await held(account), 2_0000000n)
  say('the owner approved it, and 2 USDC is in the passkey’s account')

  await friend.reload()
  await friend.getByText('2.00 USDC is in your account.').waitFor()
  await friend.getByText('To send it on, open “You”.').waitFor()
  await fits(friend, 'the receipt')
  await shot(friend, 'paid-4-arrived')
  await friend.getByRole('button', { name: 'Done' }).click()
  await friend.locator('.you').click()
  await friend.getByRole('button', { name: 'Send USDC' }).click()
  const to = await owner.evaluate(() => JSON.parse(localStorage.getItem('orrery.account')).address)
  const before = await held(to)
  const send = friend.locator('.letmein-send')
  await send.getByLabel('Amount').fill('9')
  await send.getByText('The account does not hold that much').waitFor()
  // An address that never agreed to hold USDC cannot take it, and the money has to stay where it is.
  await send.getByLabel('Send to').fill('GAAQEAYEAUDAOCAJBIFQYDIOB4IBCEQTCQKRMFYYDENBWHA5DYPSABOV')
  await send.getByLabel('Amount').fill('0.5')
  await send.getByRole('button', { name: 'Send', exact: true }).click()
  await send.locator('.form-problem:not(:empty)').waitFor()
  say(`to an account that takes no USDC: ${await send.locator('.form-problem:not(:empty)').textContent()}`)
  assert.equal(await held(account), 2_0000000n)
  await send.getByLabel('Send to').fill(to)
  await send.getByLabel('Amount').fill('1.25')
  await fits(friend, 'sending')
  await shot(friend, 'paid-5-send')
  await send.getByRole('button', { name: 'Send', exact: true }).click()
  await friend.getByText('1.25 USDC sent.').waitFor()
  assert.equal(await held(account), 7500000n)
  assert.equal(await held(to) - before, 1_2500000n)
  await friend.locator('.letmein .num').getByText('0.75').waitFor()
  await shot(friend, 'paid-6-sent')
  say('the friend sent 1.25 of it on with the passkey, and the ledger says the same')
  assert.deepEqual(errors, [])
  say('done')
} catch (error) {
  for (const [i, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({ path: `${process.env.SHOTS ?? '.'}/broke-${i}.png` })
  throw error
} finally {
  await browser.close()
}
