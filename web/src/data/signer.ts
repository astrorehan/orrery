// Sending from the browser: builds a transaction, has the visitor's account
// sign it (account.ts), sends it and waits for its ledger. On testnet the
// site also gets the account what it needs first: test XLM from friendbot,
// and test USDC from Stellar's own exchange.

import { accounts, activeOf, create, signerFor, throwaway, type Signer } from './account.ts'
import { FRIENDBOT, HUB, RPC, USDC, USDC_ISSUER } from './config.ts'
import { AuthError, ContractError, READER, getTransaction, health, ledgerEntry, prepare, sendTransaction, simulate, transactionEvents, type ChainEvent } from './rpc.ts'
import { MOST_FEE, accountBalance, accountKey, accountSequence, authorization, fromBase64, merge, transaction, transactionResultCode, trustline, trustlineBalance, trustlineKey, type Arg, type Call as ContractCall, type SignedConsent } from './xdr.ts'

export { canSign } from './account.ts'

export type Stage = 'queued' | 'account' | 'funding' | 'usdc' | 'trustline' | 'signing' | 'confirm' | 'passkey' | 'sending' | 'waiting'

export const STAGES: Record<Stage, string> = {
  queued: 'Waiting for the previous transaction…',
  account: 'Making your account…',
  funding: 'Getting test XLM for fees…',
  usdc: 'Getting test USDC…',
  trustline: 'Letting it hold USDC…',
  signing: 'Checking and signing…',
  confirm: 'Confirm in your wallet…',
  passkey: 'Confirm with your passkey…',
  sending: 'Sending…',
  waiting: 'Waiting for Stellar…',
}
export type OnStage = (stage: Stage) => void

export interface Sent {
  hash: string
  /** False when the transaction failed on chain. A refused move still succeeds: the refusal is its event. */
  ok: boolean
  /** The events of the contract that was called (or of `watch`) in the transaction. */
  events: ChainEvent[]
}

const sleep = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms))

/** The account's ledger entry, once friendbot has funded an account that does not exist yet. */
async function entryOf(address: string, onStage: OnStage): Promise<string> {
  const key = accountKey(address)
  let entry = await ledgerEntry(RPC, key)
  if (entry) return entry
  onStage('funding')
  const response = await fetch(`${FRIENDBOT}/?addr=${address}`).catch(() => undefined)
  if (!response) throw new Error('Friendbot did not answer, so the account has no XLM for fees. Try again in a minute.')
  // 400 is friendbot's answer for an account that already exists.
  if (!response.ok && response.status !== 400) throw new Error(`Friendbot did not fund the account (HTTP ${response.status}). Try again in a minute.`)
  for (let i = 0; i < 20 && !entry; i++) {
    await sleep(1000)
    entry = await ledgerEntry(RPC, key)
  }
  if (!entry) throw new Error('The new account did not appear on testnet. Try again in a minute.')
  return entry
}

const RESULT_CODES: Record<number, string> = {
  [-3]: 'too late; is this device’s clock right?',
  [-5]: 'bad sequence number',
  [-6]: 'the wallet signed with another account',
  [-7]: 'not enough XLM for the fee',
  [-9]: 'fee too low',
  [-16]: 'malformed',
  [-17]: 'invalid Soroban resources',
}

/** A transaction to sign; `fee` when it costs more than its own fee field holds. */
interface Built { tx: Uint8Array; fee?: bigint }

/**
 * Builds a transaction for the account's next sequence number and the XLM it
 * has to spend, signs it, sends it and waits for its ledger. A sequence number
 * another transaction took first is read again.
 */
async function submit(me: Signer, build: (seq: bigint, xlm: bigint) => Promise<Built>, watch: string, onStage: OnStage): Promise<Sent> {
  for (let attempt = 0; ; attempt++) {
    const entry = await entryOf(me.address, onStage)
    onStage('signing')
    const { tx, fee } = await build(accountSequence(entry) + 1n, accountBalance(entry) - KEEP_XLM)
    if (me.address === accounts().wallet) onStage('confirm')
    const { signed, hash } = await me.sign(tx, fee)
    onStage('sending')
    let submitted = await sendTransaction(RPC, signed)
    for (let i = 0; i < 5 && submitted.status === 'TRY_AGAIN_LATER'; i++) {
      await sleep(2000)
      submitted = await sendTransaction(RPC, signed)
    }
    if (submitted.status === 'ERROR' || submitted.status === 'TRY_AGAIN_LATER') {
      const code = submitted.errorResultXdr ? transactionResultCode(submitted.errorResultXdr) : undefined
      if (code === -5 && attempt < 2) continue
      throw new Error(`Testnet did not take the transaction${code !== undefined ? `: ${RESULT_CODES[code] ?? `code ${code}`}` : ''}.`)
    }
    onStage('waiting')
    for (let i = 0; i < 60; i++) {
      await sleep(1000)
      const landed = await getTransaction(RPC, hash).catch(() => undefined)
      if (landed && landed.status !== 'NOT_FOUND') {
        return { hash, ok: landed.status === 'SUCCESS', events: landed.status === 'SUCCESS' ? transactionEvents(landed, hash, watch) : [] }
      }
    }
    throw new Error(`No answer for transaction ${hash.slice(0, 8)}… after a minute. It may still land.`)
  }
}

/** Half an hour on this device's clock, so a clock that runs a little slow still gets in. */
const deadline = () => BigInt(Math.floor(Date.now() / 1000) + 1800)

/** XLM an account keeps for its reserve and fees. */
const KEEP_XLM = 20_0000000n

/** Friendbot funds an account once. One that runs out gets what a new account was given. */
async function refill(address: string, onStage: OnStage): Promise<void> {
  const fresh = await throwaway()
  const sent = await submit(fresh, async seq => ({ tx: merge({ source: fresh.address, to: address, seq, fee: 10_000, maxTime: deadline() }) }), address, () => onStage('funding'))
  if (!sent.ok) throw new Error('This account is out of test XLM, and getting more failed. Try again in a minute.')
}

async function signer(as: string | undefined, onStage: OnStage): Promise<Signer> {
  if (!as && !activeOf(accounts())) onStage('account')
  return signerFor(as)
}

interface Call {
  /** The account that must sign; the active one when left out. */
  as?: string
  onStage?: OnStage
  /** Whose events to return, when it is not the contract called. */
  watch?: string
  /** Another account's signature under the same call, where it needs two. */
  with?: SignedConsent
  /** The calls it makes in turn that the owner has to agree to as well. A LetMeIn account signs those by name. */
  inside?: ContractCall[]
}

/** Ledgers a LetMeIn account's consent stays good: about five minutes. */
const SOON = 60

/**
 * The consent of the visitor's LetMeIn account. What it covers is built here,
 * from the call itself: nothing a node suggests is ever signed. The call is
 * tried first, so most refusals show before anyone is asked for a passkey.
 */
async function letmeinConsent(who: string, payer: string, call: ContractCall, onStage: OnStage): Promise<SignedConsent> {
  onStage('signing')
  await prepare(RPC, payer, call.contract, call.fn, call.args ?? [])
  const { agree } = await import('./letmein-key.ts')
  const { latestLedger } = await health(RPC)
  const consent = { who, nonce: crypto.getRandomValues(new BigInt64Array(1))[0], until: latestLedger + SOON }
  onStage('passkey')
  return { ...consent, signature: await agree(call, consent) }
}

async function callNow(contract: string, fn: string, args: (me: string) => Arg[], { as, watch = contract, with: other, inside }: Call, onStage: OnStage): Promise<Sent> {
  const letmein = as !== undefined && as === accounts().letmein ? as : undefined
  // A LetMeIn account cannot send a transaction: this browser's account does, and it pays the fee.
  const me = await signer(letmein ? accounts().browser ?? await create() : as, onStage)
  const callArgs = args(letmein ?? me.address)
  const asked = { contract, fn, args: callArgs, inside }
  const first = letmein ? authorization(asked, await letmeinConsent(letmein, me.address, asked, onStage)) : other && authorization(asked)
  const both = first && [first, ...(other ? [authorization({ contract, fn, args: callArgs }, other)] : [])]
  return submit(me, async (seq, xlm) => {
    const prepared = await prepare(RPC, me.address, contract, fn, callArgs, both).catch(error => {
      if (letmein && !other && error instanceof AuthError) throw new Error('Your LetMeIn account no longer lets this phone in. Look at it under “You”.', { cause: error })
      throw error
    })
    // What a call pays for storage follows the size of the whole network's: it can outgrow the fee field.
    const fee = 1000 + prepared.resourceFee
    const dear = fee > MOST_FEE
    if (fee > xlm) await refill(me.address, onStage)
    const tx = transaction({
      source: me.address,
      contract,
      fn,
      args: callArgs,
      fee: dear ? 0 : fee,
      seq,
      maxTime: deadline(),
      auth: both ?? prepared.auth.map(fromBase64),
      resources: fromBase64(prepared.resources),
    })
    return { tx, fee: dear ? BigInt(fee) : undefined }
  }, watch, onStage)
}

/** An account's USDC, in stroops; undefined when it has no trustline, so it cannot be paid. One that is a contract needs none. */
export async function usdcOf(address: string, signal?: AbortSignal): Promise<bigint | undefined> {
  if (address.startsWith('C')) return BigInt(await simulate(RPC, READER, USDC, 'balance', [{ address }], signal) as bigint)
  const line = await ledgerEntry(RPC, trustlineKey(address, 'USDC', USDC_ISSUER!), signal)
  return line === undefined ? undefined : trustlineBalance(line)
}

/** An account with less XLM than this gets more before it buys USDC. */
const LOW_XLM = 1_000_0000000n

/**
 * Makes sure the account can receive USDC and holds at least `need`: it buys
 * what is missing with friendbot's XLM on Stellar's exchange, in the same
 * transaction that adds the trustline.
 */
async function ensureUsdc(me: Signer, need: bigint, onStage: OnStage): Promise<void> {
  const issuer = USDC_ISSUER
  if (!issuer) throw new Error('This build does not know the USDC issuer.')
  const have = await usdcOf(me.address)
  if (have !== undefined && have >= need) return
  const missing = need - (have ?? 0n)
  const stage: Stage = missing > 0n ? 'usdc' : 'trustline'
  const quiet: OnStage = s => onStage(s === 'confirm' || s === 'funding' ? s : stage)
  if (missing > 0n && accountBalance(await entryOf(me.address, onStage)) < LOW_XLM) await refill(me.address, onStage)
  const sent = await submit(me, async (seq, maxXlm) => ({
    tx: trustline({
      source: me.address, seq, fee: 10_000, maxTime: deadline(), code: 'USDC', issuer,
      buy: missing > 0n ? { amount: missing, maxXlm } : undefined,
    }),
  }), me.address, quiet)
  if (!sent.ok) throw new Error(missing > 0n ? 'Stellar’s test exchange cannot sell that much USDC right now. Try a smaller amount.' : 'The USDC trustline failed on chain.')
}

/** Pays this account's tips out to it, adding the USDC trustline the payment needs first. */
async function claimNow(treasury: string, onStage: OnStage): Promise<Sent> {
  const me = await signer(undefined, onStage)
  await ensureUsdc(me, 0n, onStage)
  return callNow(treasury, 'claim_tips', mover => [{ address: mover }], { as: me.address }, onStage)
}

/** Tips a treasury owes an account, in stroops of USDC. */
export async function tipsOwed(address: string, signal?: AbortSignal, treasury = HUB.contractId): Promise<bigint> {
  const owed = await simulate(RPC, READER, treasury, 'tips_owed', [{ address }], signal)
  return typeof owed === 'bigint' ? owed : 0n
}

let queue: Promise<unknown> = Promise.resolve()

function enqueue<T>(job: () => Promise<T>, onStage: OnStage): Promise<T> {
  onStage('queued')
  const next = queue.then(job)
  queue = next.catch(() => undefined)
  return next
}

const silent: OnStage = () => {}

/** Ledgers in a week, at five seconds each. */
const WEEK = 120_960

/**
 * Signs and sends one contract call. Calls go one at a time, since each needs
 * the sequence number the last one used.
 */
export function call(contract: string, fn: string, args: (me: string) => Arg[], options: Call = {}): Promise<Sent> {
  const onStage = options.onStage ?? silent
  return enqueue(() => callNow(contract, fn, args, options, onStage), onStage)
}

/**
 * The visitor's consent to a call that somebody else will send, good once and
 * for a week. Its account must exist, or nobody could check the signature.
 */
export function agree(contract: string, fn: string, args: (me: string) => Arg[], onStage: OnStage = silent): Promise<SignedConsent> {
  return enqueue(async () => {
    const me = await signer(undefined, onStage)
    await entryOf(me.address, onStage)
    onStage('signing')
    const { latestLedger } = await health(RPC)
    const consent = { who: me.address, nonce: crypto.getRandomValues(new BigInt64Array(1))[0], until: latestLedger + WEEK }
    if (me.address === accounts().wallet) onStage('confirm')
    return { ...consent, signature: await me.agree({ contract, fn, args: args(me.address) }, consent) }
  }, onStage)
}

/** The same, for a call that spends the account's USDC: it gets the test USDC it lacks first. */
export function spend(amount: bigint, contract: string, fn: string, args: (me: string) => Arg[], options: Call & { check?: () => Promise<void> } = {}): Promise<Sent> {
  const onStage = options.onStage ?? silent
  return enqueue(async () => {
    const me = await signer(options.as, onStage)
    await ensureUsdc(me, amount, onStage)
    // Setting up an account can take several ledgers. A bill might be
    // covered by the time this contribution is ready to sign.
    await options.check?.()
    return callNow(contract, fn, args, { ...options, as: me.address }, onStage)
  }, onStage)
}

/** Makes sure the visitor's account can be paid: it exists, and it takes USDC. Returns its address. */
export const allowUsdc = (onStage: OnStage = silent): Promise<string> => enqueue(async () => {
  const me = await signer(undefined, onStage)
  await ensureUsdc(me, 0n, onStage)
  return me.address
}, onStage)

/** Sends USDC from an account of the visitor's to another address on Stellar. Returns the transaction. */
export async function sendUsdc(from: string, to: string, amount: bigint, onStage: OnStage = silent): Promise<string> {
  const sent = await call(USDC, 'transfer', me => [{ address: me }, { address: to }, { i128: amount }], { as: from, onStage })
  if (!sent.ok) throw new Error('The payment failed on chain, and the money is still in your account.')
  return sent.hash
}

/** One call to the live hub from the visitor's account. */
export const send = (fn: string, args: (mover: string) => Arg[], onStage: OnStage = silent): Promise<Sent> =>
  call(HUB.contractId, fn, args, { onStage })

/** Claims this account's tips, in the same queue as its moves. */
export const claim = (onStage: OnStage = silent, treasury = HUB.contractId): Promise<Sent> => enqueue(() => claimNow(treasury, onStage), onStage)

/** Codes of the USDC contract itself, which a transfer can fail with. */
const USDC_CODES: Record<number, string> = {
  6: 'That account does not exist on testnet yet.',
  10: 'There is not enough USDC in the account.',
  11: 'That account’s USDC trustline is not authorized.',
  13: 'That account cannot receive USDC yet: it has no USDC trustline.',
}

/** What to tell the visitor when a call throws; `code` words a contract's own refusal. */
export function problem(error: unknown, code: (code: number) => string | undefined = () => undefined): string {
  if (error instanceof ContractError) return code(error.code) ?? USDC_CODES[error.code] ?? `The contract refused it with code ${error.code}.`
  return (error as Error).message || 'Something went wrong.'
}
