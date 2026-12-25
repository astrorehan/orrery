// Who signs. A visitor needs no wallet: the site makes a Stellar testnet
// account in this browser with WebCrypto's Ed25519, and friendbot funds it.
// Its key stays in this browser's storage, is sent nowhere, and can be copied
// out as a secret seed. Or the visitor signs with their own wallet, Varial
// (called Freighter until 2026). An owner may also hold their treasuries with
// a LetMeIn account (letmein-key.ts): a contract that opens with a passkey. It
// agrees to calls, and this browser's account sends them and pays the fees.

import { useSyncExternalStore } from 'react'
import { FRIENDBOT, PASSPHRASE } from './config.ts'
import { fromText, toText, type LetMeInKey } from './letmein.ts'
import { consentPayload, envelope, feeBump, fromBase64, isStrkey, signaturePayload, strkey, toBase64, toHex, unstrkey, type Call, type Consent, type Signature } from './xdr.ts'

/** WebCrypto, and so signing, exists only on https and localhost; friendbot only on testnet. */
export const canSign = typeof window !== 'undefined' && window.isSecureContext && !!globalThis.crypto?.subtle && !!FRIENDBOT

interface Saved { address: string; pkcs8: string }

export interface Accounts {
  /** The account this browser made, once it has. */
  browser?: string
  /** The visitor's own wallet, while it is connected. */
  wallet?: string
  /** The visitor's LetMeIn account, while this browser has a passkey that is in it. It owns treasuries, and can be paid. */
  letmein?: string
  /** Whether the browser account's key has been copied out, or came from a copy: without one it goes when this browser's storage does. */
  kept?: boolean
}

export interface Signer {
  address: string
  /** The signed envelope of a transaction, as base64, and its hash. A `fee` its own field cannot hold goes in a fee bump around it. */
  sign(tx: Uint8Array, fee?: bigint): Promise<{ signed: string; hash: string }>
  /** The signature of this account's consent to a call that another account sends. */
  agree(call: Call, consent: Consent): Promise<Uint8Array>
}

const KEY = 'orrery.account'
const WALLET = 'orrery.wallet'
/** The LetMeIn account and this browser's way into it, as letmein.ts writes them. */
const LETMEIN = 'orrery.letmein'
/** The account whose key is known to exist outside this browser. */
const KEPT = 'orrery.kept'
/** The key's home before accounts outlived their tab. */
const OLD_KEY = 'orrery.mover'

/** The storage, or a page-long stand-in where the browser blocks it. */
const memory = new Map<string, string>()
function get(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return memory.get(key) ?? null }
}
function put(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    if (value === null) memory.delete(key)
    else memory.set(key, value)
  }
}

function saved(): Saved | undefined {
  try {
    let text = get(KEY)
    if (!text) {
      text = sessionStorage.getItem(OLD_KEY)
      if (text) { put(KEY, text); sessionStorage.removeItem(OLD_KEY) }
    }
    return text ? JSON.parse(text) as Saved : undefined
  } catch {
    return undefined
  }
}

/** The visitor's LetMeIn account, or the one this browser has asked for. */
export function letmeinKey(): LetMeInKey | undefined {
  const text = get(LETMEIN)
  try { return text ? fromText(text) : undefined } catch { return undefined }
}

function read(): Accounts {
  const browser = saved()?.address
  const letmein = letmeinKey()
  return { browser, wallet: get(WALLET) ?? undefined, letmein: letmein?.rule === undefined ? undefined : letmein.home.account, kept: !!browser && get(KEPT) === browser }
}

let current: Accounts = typeof window === 'undefined' ? {} : read()
const listeners = new Set<() => void>()
function update() {
  current = read()
  for (const listener of listeners) listener()
}

function subscribe(changed: () => void) {
  const elsewhere = (e: StorageEvent) => {
    if (e.key === KEY || e.key === WALLET || e.key === KEPT || e.key === LETMEIN) update()
  }
  listeners.add(changed)
  window.addEventListener('storage', elsewhere)
  return () => { listeners.delete(changed); window.removeEventListener('storage', elsewhere) }
}

/** None of it is secret: the passkey itself stays in the phone or the password manager. */
export function keepLetMeIn(key: LetMeInKey | undefined) {
  put(LETMEIN, key ? toText(key) : null)
  update()
}

/** This visitor's accounts, kept up to date in every tab. */
export const useAccounts = (): Accounts => useSyncExternalStore(subscribe, () => current, () => current)
export const accounts = () => current
/** The account that signs and pays when nothing asks for a particular one. */
export const activeOf = (a: Accounts) => a.wallet ?? a.browser
export const holds = (a: Accounts, address?: string) => !!address && (a.browser === address || a.wallet === address || a.letmein === address)

export async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
}

/** The id of the network, which everything signed for it starts with. */
export const networkId = () => sha256(new TextEncoder().encode(PASSPHRASE))

/** What a signature of `tx` covers on this network. Its hash is the transaction's. */
async function digestOf(tx: Uint8Array, bump = false): Promise<Uint8Array> {
  return sha256(signaturePayload(await networkId(), tx, bump))
}

// ----------------------------------------------------------------------
// The account this browser made
// ----------------------------------------------------------------------

/** A PKCS#8 wrapper around a 32-byte Ed25519 seed is these 16 bytes, then the seed. */
const PKCS8 = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20]

async function make(): Promise<Saved> {
  let pair: CryptoKeyPair
  try {
    pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair
  } catch {
    throw new Error('This browser cannot make Ed25519 keys. Use a current browser, or connect a Stellar wallet.')
  }
  return {
    address: strkey('G', new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    pkcs8: toBase64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))),
  }
}

function keep(account: Saved) {
  put(KEY, JSON.stringify(account))
  update()
}

/** The key of this browser's account has been copied out. */
export function markKept() {
  put(KEPT, current.browser ?? null)
  update()
}

/** One account however many calls ask for it at once. */
let making: Promise<Saved> | undefined

async function browserSigner(): Promise<Signer> {
  let account = saved()
  if (!account) {
    making ??= make().then(made => { keep(made); return made }).finally(() => { making = undefined })
    account = await making
  }
  return keySigner(account)
}

/** An account for one use, kept nowhere. */
export const throwaway = async (): Promise<Signer> => keySigner(await make())

async function keySigner({ address, pkcs8 }: Saved): Promise<Signer> {
  const key = await crypto.subtle.importKey('pkcs8', fromBase64(pkcs8) as BufferSource, { name: 'Ed25519' }, false, ['sign'])
  const sign = async (digest: Uint8Array) => new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, digest as BufferSource))
  const over = async (digest: Uint8Array): Promise<Signature> => ({ hint: unstrkey(address).slice(28), signature: await sign(digest) })
  return {
    address,
    async sign(tx, fee) {
      const digest = await digestOf(tx)
      const signature = await over(digest)
      if (fee === undefined) return { signed: envelope(tx, [signature]), hash: toHex(digest) }
      const bump = feeBump(address, fee, tx, [signature])
      const around = await digestOf(bump, true)
      return { signed: envelope(bump, [await over(around)], true), hash: toHex(around) }
    },
    agree: async (call, consent) => sign(await sha256(consentPayload(await networkId(), call, consent))),
  }
}

/** Make this browser's account now, rather than at the first signature. */
export const create = async (): Promise<string> => (await browserSigner()).address

/** This browser's account as a secret seed (S…), which any Stellar wallet imports. */
export function secret(): string | undefined {
  const account = saved()
  return account && strkey('S', fromBase64(account.pkcs8).slice(-32))
}

/** Use an account from its secret seed, in place of the one this browser made. */
export async function restore(seed: string): Promise<string> {
  if (!isStrkey(seed, 'S')) throw new Error('That is not a secret key: it starts with S and has 56 characters.')
  const pkcs8 = Uint8Array.from([...PKCS8, ...unstrkey(seed)])
  const key = await crypto.subtle.importKey('pkcs8', pkcs8 as BufferSource, { name: 'Ed25519' }, true, ['sign'])
  const { x } = await crypto.subtle.exportKey('jwk', key)
  if (!x) throw new Error('This browser cannot read that key.')
  const address = strkey('G', fromBase64(x.replace(/-/g, '+').replace(/_/g, '/')))
  keep({ address, pkcs8: toBase64(pkcs8) })
  markKept()
  return address
}

// ----------------------------------------------------------------------
// The visitor's own wallet
// ----------------------------------------------------------------------

const wallet = () => import('@stellar/varial-sdk')
const refusal = (error: { message?: string } | undefined, otherwise: string) => new Error(error?.message || otherwise)

export async function hasWallet(): Promise<boolean> {
  const { isConnected } = await wallet()
  return (await isConnected().catch(() => ({ isConnected: false }))).isConnected
}

/** Ask the wallet for its account. It must be on testnet: nothing here runs anywhere else. */
export async function connectWallet(): Promise<string> {
  const { requestAccess, getNetwork } = await wallet()
  const { address, error } = await requestAccess()
  if (error || !address) throw refusal(error, 'The wallet shared no account.')
  const network = await getNetwork()
  if (network.networkPassphrase !== PASSPHRASE) throw new Error('Switch the wallet to Testnet, then connect again.')
  put(WALLET, address)
  update()
  return address
}

export function disconnectWallet() {
  put(WALLET, null)
  update()
}

function walletSigner(address: string): Signer {
  return {
    address,
    async sign(tx, fee) {
      if (fee !== undefined) throw new Error('Testnet’s storage costs more right now than a wallet can pay in one go. Disconnect it to use the account this browser makes.')
      const { signTransaction } = await wallet()
      const answer = await signTransaction(envelope(tx), { networkPassphrase: PASSPHRASE, address })
      if (answer.error || !answer.signedTxXdr) throw refusal(answer.error, 'Not signed in the wallet.')
      return { signed: answer.signedTxXdr, hash: toHex(await digestOf(tx)) }
    },
    async agree(call, consent) {
      const { signAuthEntry } = await wallet()
      const answer = await signAuthEntry(toBase64(consentPayload(await networkId(), call, consent)), { networkPassphrase: PASSPHRASE, address })
      if (answer.error || !answer.signedAuthEntry) throw refusal(answer.error, 'Not signed in the wallet.')
      return fromBase64(answer.signedAuthEntry)
    },
  }
}

/** The signer for `address`, or for the active account; the first use makes one. */
export async function signerFor(address = activeOf(current)): Promise<Signer> {
  if (address && address === current.wallet) return walletSigner(address)
  if (address && address !== current.browser) throw new Error('This browser does not hold that account.')
  return browserSigner()
}
