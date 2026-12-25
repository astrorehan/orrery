// A treasury whose owner is a LetMeIn account, from first to last, in the built
// site and on testnet: opened with a passkey although an answer gets lost on
// the way, no payout before it has a guardian, a payout approved, the phone
// lost, the owner back on a new one, and a thief who is refused.
//
//   npm run build && npx vite preview &
//   PLAYWRIGHT=/path/to/node_modules/playwright node bench/letmein.mjs http://localhost:5181/
//
// Every phone is a browser of its own with Chromium's virtual authenticator, so
// a passkey made on one is on no other. The address has to be localhost or
// https: passkeys exist nowhere else. The spare key is LetMeIn's practice login.
// Google's own login cannot be scripted, so the last part puts a stand-in in
// place of Google's page. It opens an account, which only needs a number, and
// then has to fail: the contract asks for Google's signature.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { GOOGLE_FROM } from '../src/data/letmein.ts'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright')
const [url = 'http://localhost:5181/'] = process.argv.slice(2)
/** Somebody to pay: the project's own relayer. */
const PAYEE = JSON.parse(fs.readFileSync(new URL('../../deployments.json', import.meta.url), 'utf8')).agents.relayer
const name = `ada-${Date.now().toString(36)}`
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
const began = Date.now()
const say = text => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)}s  ${text}`)

/** A browser of its own for one person, which says every transaction it sends. */
async function phone(who, path = '#/app') {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  page.on('pageerror', error => say(`${who}: ${error.message}`))
  page.on('response', async response => {
    if (response.request().method() !== 'POST' || !response.request().postData()?.includes('"sendTransaction"')) return
    const { result } = await response.json().catch(() => ({}))
    if (result?.status === 'PENDING') say(`${who}: transaction ${result.hash}`)
  })
  await page.goto(url + path)
  return page
}
const account = page => page.locator('.you').click()
const close = page => page.keyboard.press('Escape')
const shot = async (page, what) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${what}.png` })

/** Asks for the account on a phone that is not in it. After a request ended there is a pause, in which nobody can. */
async function ask(page) {
  await account(page)
  await page.getByRole('button', { name: 'I lost my phone' }).click()
  await page.getByLabel('A practice login').check()
  await page.getByLabel('Name of the account').fill(name)
  for (let tries = 0; ; tries++) {
    await page.getByRole('button', { name: 'Ask for it' }).click()
    const asked = page.getByText(`Asked for ${name}`)
    const problem = page.locator('.letmein .form-problem:not(:empty)')
    await asked.or(problem).waitFor({ timeout: 120_000 })
    if (await asked.isVisible()) return
    assert.ok(tries < 20, await problem.textContent())
    if (!tries) say(`not yet: ${await problem.textContent()}`)
    await page.waitForTimeout(15_000)
  }
}

try {
  const first = await phone('first phone', '#/new')
  await first.getByLabel('A LetMeIn passkey').check()
  await first.getByLabel('Name', { exact: true }).fill('Passkey club')
  await shot(first, '1-open')
  await first.getByRole('button', { name: 'Open it' }).click()
  await first.getByLabel('A name for it').fill(name)
  await shot(first, '2-account')
  await first.getByLabel('A practice login').check()
  await first.getByRole('button', { name: 'Make the passkey' }).click()
  await first.getByText(`LetMeIn account ${name}`).waitFor({ timeout: 120_000 })
  const owner = await first.evaluate(() => JSON.parse(localStorage.getItem('orrery.letmein')).home.account)
  say(`the LetMeIn account ${name} is ${owner}`)
  await shot(first, '3-in')
  await close(first)

  // The first try reaches the network, and its answer never comes back.
  let opens = 0
  const lose = async route => {
    if (!route.request().postData()?.includes('"sendTransaction"')) return route.fallback()
    opens++
    if (opens > 1) return route.fallback()
    await route.fetch()
    return route.abort()
  }
  await first.route(/./, lose)
  await first.getByRole('button', { name: 'Open it' }).click()
  await first.locator('.open-form .form-problem:not(:empty)').waitFor({ timeout: 120_000 })
  say(`the answer got lost: ${await first.locator('.open-form .form-problem').textContent()}`)
  await first.waitForTimeout(12_000)
  await first.getByRole('button', { name: 'Open it' }).click()
  await first.waitForURL(/be=guardian/, { timeout: 180_000 })
  await first.unroute(/./, lose)
  assert.equal(opens, 1, 'it opened a second treasury')
  const id = /C[A-Z2-7]{55}/.exec(first.url())[0]
  say(`trying again found the treasury ${id}, and sent nothing`)
  await shot(first, '4-guardian')

  const treasury = section => `${url}#/t/${id}/${section}`
  /** Approves a payout as the owner, or shows why it was refused. */
  const approve = async (page, label) => {
    await page.goto(treasury('payouts'))
    await page.getByRole('button', { name: /^Plan / }).first().click()
    const dialog = page.getByRole('dialog')
    while (await dialog.getByRole('button', { name: /^Remove / }).count() > 1) await dialog.getByRole('button', { name: /^Remove / }).last().click()
    await dialog.getByPlaceholder('1st place').fill(label)
    await dialog.getByPlaceholder('G… or 0x…').fill(PAYEE)
    await dialog.getByPlaceholder('0.00').fill('5')
    await dialog.getByRole('button', { name: /^Approve/ }).click()
    const done = page.getByText(/is on the plan|are on the plan|approved/i)
    const problem = dialog.locator('.form-problem:not(:empty)')
    await done.or(problem).first().waitFor({ timeout: 120_000 })
    return await problem.count() ? problem.textContent() : undefined
  }
  /** The owner wants to plan a payout, and is asked for a guardian instead. */
  const blocked = async () => {
    for (const section of ['overview', 'payouts']) {
      await first.goto(treasury(section))
      await first.getByText('No payouts yet.').waitFor({ timeout: 60_000 })
      await first.getByRole('button', { name: /^Plan / }).first().click()
      await first.getByRole('dialog').getByText('this site approves no payout before it has a guardian').waitFor()
      assert.equal(await first.getByRole('button', { name: /^Approve/ }).count(), 0)
      await close(first)
    }
  }
  // The owner closes everything halfway, and comes back later.
  await close(first)
  await first.reload()
  await blocked()
  say('without a guardian, no page offers to approve a payout')
  await shot(first, '4-blocked')
  await first.goto(treasury('people'))
  await first.locator('.settings').getByLabel('1 day').click()
  await first.getByText('Every payout is on show for at least').waitFor({ timeout: 120_000 })
  await first.reload()
  await blocked()
  say('a wait of a day alone changes nothing about that')

  // A guardian is somebody else, with a key of their own.
  await first.goto(treasury('people'))
  await first.locator('.key-change').getByRole('button', { name: 'Name one' }).click()
  const asked = await first.locator('.address-card code').textContent()
  const guardian = await phone('guardian', asked.slice(asked.indexOf('#')))
  await guardian.getByRole('button', { name: 'I agree' }).click()
  const agreed = await guardian.locator('.address-card code').textContent({ timeout: 60_000 })
  await first.goto(url + agreed.slice(agreed.indexOf('#')))
  await first.getByRole('button', { name: 'Name them guardian' }).click()
  await first.getByText('is the guardian.').waitFor({ timeout: 120_000 })
  say('the guardian agreed, and the owner named them')
  assert.equal(await approve(first, 'Hosting'), undefined)
  say('the first phone approved a payout')
  await shot(first, '4-planned')
  await first.goto(treasury('overview'))

  const thief = await phone('thief')
  await ask(thief)
  say('a thief with the spare key asked for the account')
  await first.getByRole('button', { name: 'It was not me' }).waitFor({ timeout: 60_000 })
  await shot(first, '5-alarm')
  await first.getByRole('button', { name: 'It was not me' }).click()
  await thief.getByText('The owner’s phone said no.').waitFor({ timeout: 90_000 })
  await shot(thief, '6-thief')
  say('the owner’s phone said no, and the thief is out')

  // The first phone is lost from here on: whoever has it still has its passkey.
  const second = await phone('second phone')
  await ask(second)
  say('the owner asked for the account on a new phone')
  await shot(second, '7-waiting')
  await second.locator('.letmein button:enabled', { hasText: 'Come in' }).click({ timeout: 240_000 })
  await second.getByRole('button', { name: 'Take it out' }).click({ timeout: 120_000 })
  await second.getByText('Another phone is in this account too.').waitFor({ state: 'detached', timeout: 120_000 })
  say('the new phone is in, and took the lost one out')
  await shot(second, '8-back')
  await close(second)
  const refused = await approve(first, 'To the finder of the phone')
  assert.ok(refused, 'the lost phone could still approve a payout')
  say(`the lost phone is refused: ${refused}`)
  await shot(first, '9-lost')
  assert.equal(await approve(second, 'Domain name'), undefined)
  say('the new phone approved a payout')
  await second.goto(treasury('payouts'))
  await second.getByText('Domain name').waitFor()
  assert.equal(await second.getByText('To the finder of the phone').count(), 0)
  await shot(second, '10-end')

  const other = await phone('Google user')
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  await other.context().route('https://accounts.google.com/**', route => {
    const asked = new URL(route.request().url()).searchParams
    const token = [part({ alg: 'RS256', kid: 'nobody' }), part({ aud: asked.get('client_id'), sub: '123456789012345678901', nonce: asked.get('nonce') }), 'AAAA'].join('.')
    return route.fulfill({ status: 302, headers: { location: `${asked.get('redirect_uri')}#state=${asked.get('state')}&id_token=${token}` } })
  })
  await account(other)
  await other.getByLabel('A name for it').fill(name)
  await other.getByRole('button', { name: 'Sign in with Google' }).click()
  await other.getByRole('button', { name: 'Make the passkey' }).click()
  await other.getByText(`LetMeIn account ${name}`).waitFor({ timeout: 120_000 })
  say('a stand-in for Google opened an account in the site’s own directory')
  await other.getByRole('button', { name: 'Forget it in this browser' }).click()
  await other.getByRole('button', { name: 'I lost my phone' }).click()
  await other.getByLabel('Name of the account').fill(name)
  await other.getByRole('button', { name: 'Ask for it' }).click()
  await shot(other, '11-google')
  const forged = other.locator('.letmein .form-problem:not(:empty)')
  // Before Google's keys count, the site asks for nothing. After that, the contract has to refuse this login itself.
  await other.getByRole('button', { name: 'Ask with Google' }).or(forged).waitFor({ timeout: 60_000 })
  if (!await forged.isVisible()) await other.getByRole('button', { name: 'Ask with Google' }).click()
  await forged.waitFor({ timeout: 60_000 })
  say(`its login cannot ask for the account: ${await forged.textContent()}`)
  assert.match(await forged.textContent(), Date.now() < GOOGLE_FROM ? /can ask for an account from/ : /no key with that name/)
  say('done')
} catch (error) {
  for (const [i, context] of browser.contexts().entries()) await context.pages()[0]?.screenshot({ path: `${process.env.SHOTS ?? '.'}/broke-${i}.png` })
  throw error
} finally {
  await browser.close()
}
