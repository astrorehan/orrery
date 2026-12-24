// The desk: the contract that opens treasuries and keeps the words around
// them (contracts/desk). One simulated call reads everything a treasury's
// page shows; the calls below are what a person does there.

import { accounts, activeOf, create, holds, networkId, sha256 } from './account.ts'
import { DESK, RPC } from './config.ts'
import { byPasskey, mayPlan } from './guard.ts'
import { kindOfCard, sharesFrom } from './kinds.ts'
import { big, fromNative, payeeFrom, type HubState, type Payee } from './model.ts'
import { READER, simulate } from './rpc.ts'
import { call, problem, spend, type OnStage, type Sent } from './signer.ts'
import { contractIdPayload, strkey, treasurySeed, type Arg, type Call as ContractCall, type Native } from './xdr.ts'

/** The limits in contracts/desk/src/lib.rs, in bytes. */
export const NAME_MAX = 48
export const ABOUT_MAX = 160
export const PLAN_MAX = 16

export type Kind = 'pool' | 'prizes' | 'cash'
export interface Card { name: string; about: string; kind: Kind; goal: bigint; shares?: number }
/** Someone who put money in, and how much in all. */
export interface Giver { who: Payee; name: string; total: bigint; at: bigint }
export interface Page {
  state: HubState
  card: Card
  /** Largest first; what people no longer listed gave is in `others`. */
  givers: Giver[]
  others: bigint
  /** Labels of the open payouts, by id. */
  labels: Record<string, string>
}
/** A line of a plan: `due` 0 is as soon as the treasury's notice allows; `count` above 1 repeats it `every` seconds. */
export interface Planned { label: string; payee: Payee; amount: bigint; maxFee: bigint; due: bigint; every: bigint; count: number }

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a contract value; each field is converted below
type Raw = Record<string, any>

const text = (value: unknown) => String(value ?? '')
const kindOf = (value: unknown): Kind => value === 'pool' || value === 'prizes' ? value : 'cash'

export function pageFrom(value: Native): Page {
  const r = value as Raw
  const shares = sharesFrom(text(r.card.kind))
  return {
    state: fromNative(r.state),
    card: { name: text(r.card.name), about: text(r.card.about), kind: shares ? 'pool' : kindOf(r.card.kind), goal: big(r.card.goal), shares },
    givers: (r.givers.list as Raw[]).map(g => ({ who: payeeFrom(g.who), name: text(g.name), total: big(g.total), at: big(g.at) })),
    others: big(r.givers.others),
    labels: Object.fromEntries(Object.entries(r.labels as Raw).map(([id, label]) => [id, text(label)])),
  }
}

export async function readPage(treasury: string, signal?: AbortSignal): Promise<Page> {
  return pageFrom(await simulate(RPC, READER, DESK!, 'page', [{ address: treasury }], signal))
}

/** Labels of payouts that are open or already paid ("" for one without). */
export async function readLabels(treasury: string, ids: string[], signal?: AbortSignal): Promise<string[]> {
  return (await simulate(RPC, READER, DESK!, 'labels', [{ address: treasury }, { vec: ids.map(id => ({ u64: BigInt(id) })) }], signal) as Native[]).map(text)
}

/** An EVM address (or 32 bytes already) as CCTP writes it: left-padded to 32 bytes. */
export function bytes32(address: string): Uint8Array {
  const hex = address.replace(/^0x/, '').padStart(64, '0')
  return Uint8Array.from({ length: 32 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16))
}

export const partyArg = (p: Payee): Arg => p.tag === 'Stellar'
  ? { vec: [{ symbol: 'Stellar' }, { address: p.address }] }
  : { vec: [{ symbol: 'Cctp' }, { map: [['domain', { u32: p.domain }], ['address', { bytes: bytes32(p.address) }]] }] }

export const cardArg = (c: Card): Arg => ({ map: [['name', { string: c.name }], ['about', { string: c.about }], ['kind', { symbol: kindOfCard(c) }], ['goal', { i128: c.goal }]] })

export const payoutArg = (p: Planned): Arg => ({
  map: [
    ['label', { string: p.label }], ['payee', partyArg(p.payee)], ['amount', { i128: p.amount }], ['max_fee', { i128: p.maxFee }],
    ['due', { u64: p.due }], ['every', { u64: p.every }], ['count', { u32: p.count }],
  ],
})

/** Bytes a text takes on the ledger. */
export const bytesIn = (value: string) => new TextEncoder().encode(value).length

/** A call that must have gone through. */
export const landed = (sent: Sent, what: string): Sent => {
  if (!sent.ok) throw new Error(`${what} failed on chain (transaction ${sent.hash.slice(0, 8)}…). Nothing changed.`)
  return sent
}

/** 32 bytes that tell one treasury of an owner from the next. */
export const newSalt = () => crypto.getRandomValues(new Uint8Array(32))

/** Where the desk puts the treasury an owner opens with this salt. */
const addressOf = async (owner: string, salt: Uint8Array) =>
  strkey('C', await sha256(contractIdPayload(await networkId(), DESK!, await sha256(treasurySeed(owner, salt)))))

/**
 * Opens a treasury, and says where it is and what the ledger's clock says. Its
 * address follows from the owner and the salt, so it is worked out here and
 * not taken from an answer: what is signed next may be about it. Trying again
 * with the same salt finds the treasury when only the answer was lost, and
 * never opens a second one.
 */
export async function openTreasury(card: Card, salt: Uint8Array, onStage?: OnStage, as?: string) {
  const owner = as ?? activeOf(accounts()) ?? await create()
  const id = await addressOf(owner, salt)
  try {
    const sent = landed(await call(DESK!, 'open', () => [{ address: owner }, { bytes: salt }, cardArg(card)], { onStage, as: owner }), 'Opening the treasury')
    const opened = sent.events.find(e => e.name === 'opened' && e.topics[0] === id && e.topics[1] === owner)
    if (!opened) throw new Error('Testnet’s answer is not about the treasury this page asked for. Try again: it opens no second one.')
    return { id, owner, now: BigInt(Date.parse(opened.closedAt) / 1000) }
  } catch (error) {
    const there = await readPage(id).catch(() => undefined)
    if (there?.state.owner !== owner) {
      // The answer was lost, not the call: it may still land.
      if (error instanceof TypeError) throw new Error('Testnet did not answer. Try again in a moment: it opens no second treasury.', { cause: error })
      throw error
    }
    return { id, owner, now: there.state.now }
  }
}

/** Put USDC in under a name, buying the test USDC first if the account has none. */
export async function putIn(treasury: string, amount: bigint, name: string, onStage?: OnStage, check?: () => Promise<void>): Promise<Sent> {
  return landed(await spend(amount, DESK!, 'put_in', me => [{ address: me }, { address: treasury }, { i128: amount }, { string: name }], { onStage, check }), 'Putting the money in')
}

/**
 * Have a treasury collect USDC burned for it on another network, under the
 * name that came with it. It takes no rights, so the account this browser
 * makes sends it, and a wallet is not asked to sign once more.
 */
export async function collect(treasury: string, message: Uint8Array, attestation: Uint8Array, onStage?: OnStage): Promise<Sent> {
  const as = accounts().browser ?? await create()
  return landed(await call(DESK!, 'settle', () => [{ address: treasury }, { bytes: message }, { bytes: attestation }], { as, onStage }), 'Collecting the money')
}

/**
 * How many payouts one transaction carries when it also sends them. A ledger
 * takes 16,384 bytes of events from a transaction; a payout to another chain
 * writes up to 2,676 (measured on testnet), one on Stellar up to 1,081.
 */
export const AT_ONCE = { Stellar: 8, Cctp: 4 }

/** What the desk asks of the treasury itself for one line of a plan. The owner has to agree to that too (`plan` in contracts/desk). */
export const approvalOf = (contract: string, p: Planned): ContractCall => {
  const args: Arg[] = [partyArg(p.payee), { i128: p.amount }, { i128: p.maxFee }, { u64: p.due }]
  return p.count === 1
    ? { contract, fn: 'approve_obligation', args }
    : { contract, fn: 'approve_standing_order', args: [...args, { u64: p.every }, { u32: p.count }] }
}

/**
 * Approve payouts with one signature, the owner's. Those for now are paid in
 * the same transaction. A passkey's treasury is looked at again first: this is
 * the only way the site has to approve a payout, so no page gets around it.
 */
export async function planPayouts(treasury: string, owner: string, payouts: Planned[], onStage?: OnStage): Promise<Sent> {
  if (byPasskey(owner)) {
    onStage?.('signing')
    const no = mayPlan((await readPage(treasury)).state, owner, address => holds(accounts(), address))
    if (no) throw new Error(no)
  }
  return landed(await call(DESK!, 'plan', () => [{ address: treasury }, { vec: payouts.map(payoutArg) }], { as: owner, onStage, watch: treasury, inside: payouts.map(p => approvalOf(treasury, p)) }), 'The plan')
}

/** Send payouts that are due. Anyone can: whom and how much was the owner's decision. */
export async function sendPayouts(treasury: string, ids: bigint[], onStage?: OnStage): Promise<Sent> {
  const sent = landed(await call(DESK!, 'pay', () => [{ address: treasury }, { vec: ids.map(id => ({ u64: id })) }], { onStage, watch: treasury }), 'The payout')
  if (!sent.events.some(e => e.name === 'paid')) throw new Error('Nothing was sent: the payout is not due, or the pot or the payee is not ready for it.')
  return sent
}

/** Take a payout off the plan (the owner), on the treasury itself. */
export async function cancelPayout(treasury: string, owner: string, id: bigint, onStage?: OnStage): Promise<Sent> {
  return landed(await call(treasury, 'cancel_obligation', () => [{ u64: id }], { as: owner, onStage }), 'Cancelling')
}

/** The guardian stops a payout before it is sent, on the treasury itself. */
export async function vetoPayout(treasury: string, guardian: string, id: bigint, onStage?: OnStage): Promise<Sent> {
  return landed(await call(treasury, 'veto', () => [{ u64: id }], { as: guardian, onStage }), 'Stopping it')
}

export async function describeTreasury(treasury: string, owner: string, card: Card, onStage?: OnStage): Promise<Sent> {
  return landed(await call(DESK!, 'describe', () => [{ address: treasury }, cardArg(card)], { as: owner, onStage }), 'Saving')
}

/** The owner takes the name off a giver. What they gave stays. */
export async function takeNameOff(treasury: string, owner: string, who: Payee, onStage?: OnStage): Promise<Sent> {
  return landed(await call(DESK!, 'unname', () => [{ address: treasury }, partyArg(who)], { as: owner, onStage }), 'Taking the name off')
}

/** How long everyone sees a payout before it can go, for a treasury with no guardian. */
export async function setNotice(treasury: string, owner: string, seconds: bigint, onStage?: OnStage): Promise<Sent> {
  return landed(await call(treasury, 'set_guardian', () => [{ none: true }, { u64: seconds }, { u64: 0n }], { as: owner, onStage }), 'Saving')
}

const WORDS: Record<number, string> = {
  103: 'A treasury can use 15 networks, and this one does.',
  104: 'It uses that network already.',
  105: 'That payout is no longer on the plan.',
  106: 'That payout is not due yet.',
  107: 'That address cannot be paid on that network.',
  109: 'This treasury gives notice before a payout. Pick a later date.',
  404: 'The plan is full: a treasury holds 32 open payouts.',
  405: 'An amount is missing, or too small to send.',
  412: 'There is not enough in the pot for that yet.',
  501: 'The treasury does not accept that rule.',
  504: 'The treasury does not accept that setting.',
  506: 'A payout repeats 2 to 10,000 times, at most 30 days apart.',
  601: 'There is no treasury at this address.',
  602: 'A name or a label is too long.',
  603: 'A treasury needs a name.',
  604: 'The amount must be more than zero.',
  605: 'A plan holds 1 to 16 payouts.',
}

/** A thrown error in the words of these pages. */
export const explain = (error: unknown) => problem(error, code => WORDS[code])
