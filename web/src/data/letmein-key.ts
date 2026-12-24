// Everything about a LetMeIn account that needs its package. Loaded only when
// a visitor uses one, because Stellar's SDK is larger than the rest of the site.
//
// The spare key is the visitor's Google login, or LetMeIn's practice one, in
// which anyone can sign in as anyone. Google names an app to people and sends
// them back only to its own addresses, so Orrery has a client ID of its own,
// and contracts that take logins made for it alone (`letmein` in
// deployments.json). They read LetMeIn's copy of Google's public keys.

import { Keypair } from '@stellar/stellar-sdk'
import { DAY, LetMeIn, PRACTICE_CLIENT_ID, Refused, Stellar, XLM, explain, identityOf, practiceLogin, testnet, type Login, type Network } from 'letmein-stellar'
import { createPasskey, googleAccount, googleLogin, phoneWith, signIn } from 'letmein-stellar/browser'
import { create, keepLetMeIn, letmeinKey, networkId, secret, sha256 } from './account.ts'
import { DEPLOYMENTS, PASSPHRASE, RPC } from './config.ts'
import { duration } from './format.ts'
import { notYet, type LetMeInKey } from './letmein.ts'
import { callsIn, consentPayload, type Call, type Consent } from './xdr.ts'

/** Which login is the spare key: the visitor's own at Google, or the one for trying things out. */
export type Spare = 'google' | 'practice'
const network: Network = { ...testnet, google: DEPLOYMENTS.letmein! }
const { clientId } = network.google
/** In the practice login, an account belongs to whoever says its name. LetMeIn's own site uses the same. */
const practiceId = (name: string) => `practice/${name}`
/** Ledgers a new phone waits. A practice one waits a minute, so it can be tried: long enough to see, too short to stop a thief. */
const WAIT: Record<Spare, number> = { google: 7 * DAY, practice: network.practice.shortestWait }

/** Google's number for whoever signs in. It stays in this page: the account keeps only a hash of it. Call it from a click. */
export const googleOwner = (signal: AbortSignal) => googleAccount({ clientId, signal })

/** This browser's own account pays the fees. It has no power over the LetMeIn account. */
async function app(): Promise<LetMeIn> {
  await create()
  const stellar = new Stellar(RPC, PASSPHRASE, Keypair.fromSecret(secret()!))
  await stellar.fundPayer()
  return new LetMeIn(stellar, network)
}

/** For questions, which need no account that pays. */
const reader = () => new LetMeIn(new Stellar(RPC, PASSPHRASE, Keypair.random()), network)

const phoneOf = ({ home, passkey, rule }: LetMeInKey, letmein: LetMeIn) => letmein.withPhone(home, rule!, phoneWith(passkey))

/** A refusal in LetMeIn's own words. */
async function plainly<T>(job: Promise<T>): Promise<T> {
  try {
    return await job
  } catch (error) {
    const known = error instanceof Refused ? explain(error, network) : undefined
    if (known) throw new Error(known.text, { cause: error })
    if ((error as Error)?.name === 'NotAllowedError') throw new Error('The passkey was not used.', { cause: error })
    throw error
  }
}

const mine = (): LetMeInKey => {
  const key = letmeinKey()
  if (!key) throw new Error('This browser is not in a LetMeIn account.')
  return key
}

const passkeyFor = (name: string, identity: Uint8Array) => createPasskey(name, identity, { app: 'Orrery', label: `${name} (treasuries)` })

/**
 * Opens an account under a name nobody has. `owner` is Google's number for the
 * visitor (googleOwner), or nothing for a practice login. The passkey belongs
 * to this site's address, and works on no other.
 */
export const openAccount = (name: string, owner: string | undefined, say: (what: string) => void) => plainly((async () => {
  const realm: Spare = owner ? 'google' : 'practice'
  say('Looking for the name')
  if (await reader().find(realm, name)) throw new Error('Somebody has that name already.')
  const identity = owner ? identityOf(clientId, owner) : identityOf(PRACTICE_CLIENT_ID, practiceId(name))
  say('Make a passkey, then use it once')
  // Before anything slow: a browser lets a page ask for a passkey only soon after a click.
  const passkey = await passkeyFor(name, identity)
  const letmein = await app()
  const { home } = await letmein.open(name, phoneWith(passkey), { realm, identity, dailyLimit: XLM, wait: WAIT[realm] })
  keepLetMeIn({ home, passkey, rule: 0 })
})())

/** Back in with a passkey made here, on a phone or in a password manager. */
export const comeBack = () => plainly((async () => {
  keepLetMeIn(await signIn(await app()))
})())

/**
 * The phone with the passkey is gone: asks for the account with the spare key.
 * What Google has to sign is known only after a few questions to the network,
 * and by then the browser may block Google's window. `click` waits for one more.
 */
export const askFor = (name: string, realm: Spare, say: (what: string) => void, click: () => Promise<AbortSignal>) => plainly((async () => {
  const early = realm === 'google' && notYet(true)
  if (early) throw new Error(early)
  say('Looking for the account')
  const home = await reader().find(realm, name)
  if (!home) throw new Error(`No ${realm === 'google' ? 'account with a Google login' : 'practice account'} has that name.`)
  // After a request ends there is a pause, so a thief cannot ask again and again until the owner misses one.
  const { readyAt, ledger } = await reader().asksFrom(home)
  if (ledger < readyAt) throw new Error(`Somebody asked for it not long ago. The next request can come in ${duration((readyAt - ledger) * 5)}.`)
  say('Make a passkey for this phone')
  const passkey = await passkeyFor(name, home.identity)
  say('Asking for the account')
  const letmein = await app()
  const login: Login = realm === 'practice' ? action => practiceLogin(practiceId(name), action)
    : async action => googleLogin({ clientId, signal: await click() })(action)
  const claim = await letmein.askForAccount(home, passkey.key, login)
  keepLetMeIn({ home, passkey, claim })
})())

export interface Standing {
  /** What became of this phone's request, and the seconds it still waits. */
  request?: { state: 'waiting' | 'ready' | 'in' | 'refused' | 'overtaken' | 'withdrawn' | 'late'; seconds: number }
  /** For a phone that is in: how many ask to come in too, how many are in already, and rules LetMeIn did not make. */
  asking: number
  others: number[]
  strange: number[]
  /** This phone was taken out of the account. */
  out: boolean
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i])

/** How this phone and its account stand. Reads only. */
export async function standing({ home, passkey, rule, claim }: LetMeInKey): Promise<Standing> {
  const letmein = reader()
  if (rule === undefined && claim) {
    const now = await letmein.progress(home, passkey.key, claim)
    const seconds = now.state === 'waiting' ? (now.readyAt - now.ledger) * 5 : 0
    return { request: { state: now.state, seconds }, asking: 0, others: [], strange: [], out: false }
  }
  const [{ waiting }, { phones, strange }] = await Promise.all([letmein.requests(home), letmein.rules(home)])
  return {
    asking: waiting.length,
    others: phones.filter(p => p.id !== rule).map(p => p.id),
    strange,
    out: !phones.some(p => p.id === rule && same(p.key, passkey.key)),
  }
}

/** After the wait. Nobody signs: the account's own contract holds the approval. */
export const comeIn = () => plainly((async () => {
  const { home, passkey } = mine()
  const { rule } = await (await app()).finish(home, passkey.key)
  keepLetMeIn({ home, passkey, rule })
})())

/** The owner's phone says no to whoever is asking. */
export const refuse = () => plainly((async () => {
  const letmein = await app()
  await letmein.cancel(mine().home, phoneOf(mine(), letmein))
})())

/** Takes the other phones, and anything strange, out of the account. */
export const takeOut = (rules: number[]) => plainly((async () => {
  const letmein = await app()
  for (const rule of rules) await letmein.removeRule(mine().home, rule, phoneOf(mine(), letmein))
})())

/** Before the account gets a treasury: whether anything LetMeIn did not make could use it too. */
export async function mustBeClean() {
  const { strange, out } = await standing(mine())
  if (out) throw new Error('This phone was taken out of the LetMeIn account.')
  if (strange.length) throw new Error('Something else can use this LetMeIn account too. Look at it under “Your account” first.')
}

/** The account's consent to a call, as the contract reads it. One passkey prompt covers the call and those listed inside it. */
export const agree = (call: Call, consent: Consent): Promise<Uint8Array> => plainly((async () => {
  const payload = await sha256(consentPayload(await networkId(), call, consent))
  const signature = await phoneOf(mine(), reader()).sign(payload, callsIn(call))
  return signature.toXdr()
})())
