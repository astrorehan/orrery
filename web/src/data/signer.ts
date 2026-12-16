// Signing from the browser. On first use the site makes a throwaway Stellar
// testnet account in this tab with WebCrypto's Ed25519, and friendbot funds it
// with test XLM. The account can do what any mover can: call the hub, which
// decides. Its key stays in this tab's sessionStorage and is sent nowhere.

import { useSyncExternalStore } from 'react'
import { FRIENDBOT, HUB, PASSPHRASE, RPC } from './config.ts'
import { getTransaction, ledgerEntry, prepare, sendTransaction, transactionEvents, type ChainEvent } from './rpc.ts'
import { accountKey, accountSequence, envelope, fromBase64, signaturePayload, strkey, toBase64, toHex, transaction, transactionResultCode, unstrkey, type Arg } from './xdr.ts'

const STORAGE = 'orrery.mover'

/** WebCrypto, and so signing, exists only on https and localhost; friendbot only on testnet. */
export const canSign = typeof window !== 'undefined' && window.isSecureContext && !!globalThis.crypto?.subtle && !!FRIENDBOT

export type Stage = 'queued' | 'account' | 'funding' | 'signing' | 'sending' | 'waiting'

export const STAGES: Record<Stage, string> = {
  queued: 'Waiting for the previous transaction…',
  account: 'Making a testnet account in this tab…',
  funding: 'Friendbot is funding it with test XLM…',
  signing: 'Simulating and signing…',
  sending: 'Sending…',
  waiting: 'Waiting for the ledger…',
}

export interface Sent {
  hash: string
  /** False when the transaction failed on chain. A refused move still succeeds: the refusal is its event. */
  ok: boolean
  /** The hub's events from the transaction. */
  events: ChainEvent[]
}

interface Saved { address: string; pkcs8: string }

function saved(): Saved | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE) ?? 'null') ?? undefined
  } catch {
    return undefined
  }
}

/** This tab's account, if it has made one. */
export function savedAddress(): string | undefined {
  return saved()?.address
}

function subscribe(changed: () => void) {
  window.addEventListener('orrery-mover', changed)
  return () => window.removeEventListener('orrery-mover', changed)
}

/** This tab's account, updated once the first send makes it. */
export function useMoverAddress(): string | undefined {
  return useSyncExternalStore(subscribe, savedAddress, () => undefined)
}

interface Signer { address: string; key: CryptoKey }

let signer: Promise<Signer> | undefined

async function make(): Promise<Signer> {
  const stored = saved()
  if (stored) {
    const key = await crypto.subtle.importKey('pkcs8', fromBase64(stored.pkcs8) as BufferSource, { name: 'Ed25519' }, false, ['sign'])
    return { address: stored.address, key }
  }
  let pair: CryptoKeyPair
  try {
    pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair
  } catch {
    throw new Error('This browser cannot make Ed25519 keys, so it cannot sign here. Simulations still work.')
  }
  const address = strkey('G', new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  const pkcs8 = toBase64(new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey)))
  sessionStorage.setItem(STORAGE, JSON.stringify({ address, pkcs8 } satisfies Saved))
  window.dispatchEvent(new Event('orrery-mover'))
  return { address, key: pair.privateKey }
}

const sleep = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms))

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
}

/** The account's sequence number, funding it with friendbot first if it does not exist yet. */
async function sequence(address: string, onStage: (stage: Stage) => void): Promise<bigint> {
  const key = accountKey(address)
  let entry = await ledgerEntry(RPC, key)
  if (!entry) {
    onStage('funding')
    const response = await fetch(`${FRIENDBOT}/?addr=${address}`)
    // 400 is friendbot's answer for an account that already exists.
    if (!response.ok && response.status !== 400) throw new Error(`Friendbot did not fund the account (HTTP ${response.status}). Try again in a minute.`)
    for (let i = 0; i < 20 && !entry; i++) {
      await sleep(1000)
      entry = await ledgerEntry(RPC, key)
    }
    if (!entry) throw new Error('The new account did not appear on testnet. Try again in a minute.')
  }
  return accountSequence(entry)
}

const RESULT_CODES: Record<number, string> = {
  [-5]: 'bad sequence number',
  [-7]: 'not enough XLM for the fee',
  [-9]: 'fee too low',
  [-16]: 'malformed',
  [-17]: 'invalid Soroban resources',
}

async function sendNow(fn: string, args: (mover: string) => Arg[], onStage: (stage: Stage) => void): Promise<Sent> {
  onStage('account')
  signer ??= make()
  const { address, key } = await signer.catch(error => {
    signer = undefined
    throw error
  })
  const networkId = await sha256(new TextEncoder().encode(PASSPHRASE))
  for (let attempt = 0; ; attempt++) {
    const seq = await sequence(address, onStage)
    onStage('signing')
    const callArgs = args(address)
    const prepared = await prepare(RPC, address, HUB.contractId, fn, callArgs)
    const tx = transaction({
      source: address,
      contract: HUB.contractId,
      fn,
      args: callArgs,
      fee: 1000 + prepared.resourceFee,
      seq: seq + 1n,
      maxTime: BigInt(Math.floor(Date.now() / 1000) + 300),
      auth: prepared.auth.map(fromBase64),
      resources: fromBase64(prepared.resources),
    })
    const digest = await sha256(signaturePayload(networkId, tx))
    const signature = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, key, digest as BufferSource))
    const hash = toHex(digest)
    onStage('sending')
    let submitted = await sendTransaction(RPC, envelope(tx, [{ hint: unstrkey(address).slice(28), signature }]))
    for (let i = 0; i < 5 && submitted.status === 'TRY_AGAIN_LATER'; i++) {
      await sleep(2000)
      submitted = await sendTransaction(RPC, envelope(tx, [{ hint: unstrkey(address).slice(28), signature }]))
    }
    if (submitted.status === 'ERROR' || submitted.status === 'TRY_AGAIN_LATER') {
      const code = submitted.errorResultXdr ? transactionResultCode(submitted.errorResultXdr) : undefined
      // Another transaction from this account got in first: read the sequence again.
      if (code === -5 && attempt < 2) continue
      throw new Error(`Testnet did not take the transaction${code !== undefined ? `: ${RESULT_CODES[code] ?? `code ${code}`}` : ''}.`)
    }
    onStage('waiting')
    for (let i = 0; i < 60; i++) {
      await sleep(1000)
      const landed = await getTransaction(RPC, hash).catch(() => undefined)
      if (landed && landed.status !== 'NOT_FOUND') {
        return { hash, ok: landed.status === 'SUCCESS', events: landed.status === 'SUCCESS' ? transactionEvents(landed, hash, HUB.contractId) : [] }
      }
    }
    throw new Error(`No answer for transaction ${hash.slice(0, 8)}… after a minute. It may still land.`)
  }
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Signs and sends one call to the hub from this tab's account. Calls go one
 * at a time, since each needs the sequence number the last one used.
 */
export function send(fn: string, args: (mover: string) => Arg[], onStage: (stage: Stage) => void = () => {}): Promise<Sent> {
  onStage('queued')
  const next = queue.then(() => sendNow(fn, args, onStage))
  queue = next.catch(() => undefined)
  return next
}
