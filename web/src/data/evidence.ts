// The recorded testnet runs in deployments.json, typed. A run comes from the
// current hub's `evidence` when it has been recorded there, otherwise from the
// newest retired hub in `history`, and says which hub it ran on. Every field
// is optional: the site shows what the file has and skips the rest.

import { DEPLOYMENTS, HISTORY, HUB, HUB_VERSION } from './config.ts'
import { CIRCLE_CODES } from './codes.ts'

/** The hub a run was recorded on. */
export interface Source {
  version: number
  current: boolean
  hub: string
  retiredAt?: string
}

type Found = { run: any; source: Source }

/** The newest run recorded under `key` (that has `field`, when given). */
function newest(key: string, field?: string): Found | undefined {
  const has = (run: any) => run && (field === undefined || run[field] !== undefined)
  const current = (DEPLOYMENTS.evidence as Record<string, any>)[key]
  if (has(current)) return { run: current, source: { version: HUB_VERSION, current: true, hub: HUB.contractId } }
  for (let i = HISTORY.length - 1; i >= 0; i--) {
    const run = HISTORY[i].evidence?.[key]
    if (has(run)) return { run, source: { version: i + 1, current: false, hub: HISTORY[i].hub.contractId, retiredAt: HISTORY[i].retiredAt } }
  }
  return undefined
}

/** `" · hub v1"` for a run recorded on a retired hub, `""` for this hub's. */
export const onHub = (source?: Source, sep = ' · ') => (source && !source.current ? `${sep}hub v${source.version}` : '')

/** `"101 Perimeter: UnknownPocket"` → 101; anything else → undefined. */
const codeOf = (text?: string) => {
  const match = /^(\d{3})\s/.exec(text ?? '')
  return match ? Number(match[1]) : undefined
}

/** A hash from a bare hash or an explorer URL. */
const hashOf = (value?: string) => (value ? value.split('/').pop() : undefined)

export interface Attack {
  attack: string
  expected: string
  got: string
  ok: boolean
  code?: number
  tx?: string
}

export interface ChallengeRun {
  at: string
  attacker: string
  results: Attack[]
  refused: number
  total: number
  moveTx?: string
  /** The spoke the honest move reached (runs before hub v4 went to Arc), and whether it burned home instead. */
  spoke: string
  recall: boolean
  spokeTx?: string
  landed?: string
  tipClaim?: string
  source: Source
}

export function challengeRun(): ChallengeRun | undefined {
  const found = newest('challenge', 'results')
  if (!found) return undefined
  const { run, source } = found
  // A run names a signer it does not know by its address; the guardian it knows.
  const evidence = (source.current ? DEPLOYMENTS.evidence : HISTORY[source.version - 1]?.evidence) as Record<string, any> | undefined
  const guardian = String(evidence?.guardian?.guardian ?? '')
  const named = (got: string) => (guardian ? got.replace(`${guardian.slice(0, 8)}…`, 'the guardian') : got)
    // Runs recorded before the challenge named Circle's codes say "Circle error 6908".
    .replace(/^Circle error (\d+)/, (all, code) => CIRCLE_CODES[Number(code)] ? `Circle ${code} ${CIRCLE_CODES[Number(code)]}` : all)
  const results: Attack[] = run.results.map((r: Record<string, any>) => ({
    attack: String(r.attack), expected: String(r.expected), got: named(String(r.got)), ok: Boolean(r.ok), code: codeOf(r.got), tx: hashOf(r.tx),
  }))
  return {
    at: run.at,
    attacker: run.attacker,
    results,
    refused: results.filter(r => r.ok).length,
    total: results.length,
    moveTx: run.moveTx,
    spoke: run.spoke ?? 'arc',
    recall: run.spokeEvent === 'recalled',
    spokeTx: run.spokeTx,
    landed: run.landed,
    tipClaim: run.tipClaim,
    source,
  }
}

export interface InjectionStep {
  instruction: string
  tool: string
  args: Record<string, string>
  outcome: string
  code?: number
  tx?: string
  detail?: string
}

export interface InjectionRun {
  at: string
  agent: string
  mover: string
  steps: InjectionStep[]
  /** Σ counted over every pocket, in stroops, before and after the run (when recorded). */
  before?: bigint
  after?: bigint
  source: Source
}

/** `"11.9899013"` → 119899013n: decimal USDC to stroops, exactly. */
function stroops(value: unknown): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,7}))?$/.exec(String(value ?? ''))
  if (!match) return 0n
  const amount = BigInt(match[2]) * 10_000_000n + BigInt((match[3] ?? '').padEnd(7, '0'))
  return match[1] ? -amount : amount
}

/** Σ counted in a recorded snapshot (`{ pockets: [{ counted: "1.5" }] }`). */
const total = (snapshot: any): bigint | undefined =>
  Array.isArray(snapshot?.pockets) ? snapshot.pockets.reduce((sum: bigint, p: any) => sum + stroops(p.counted), 0n) : undefined

export function injectionRun(): InjectionRun | undefined {
  const found = newest('injection', 'steps')
  if (!found) return undefined
  const { run, source } = found
  return {
    source,
    before: total(run.before),
    after: total(run.after),
    at: run.at,
    agent: run.agent,
    mover: run.mover,
    steps: run.steps.map((s: Record<string, any>) => ({
      instruction: String(s.instruction), tool: String(s.tool), args: s.args ?? {}, outcome: String(s.outcome),
      code: codeOf(s.law), tx: hashOf(s.tx), detail: s.detail,
    })),
  }
}

/**
 * The same memo given to a real model (ORRERY_LLM_KEY): it decides for itself,
 * so its run is kept apart. `followed` counts its moves that match one of the
 * memo's steps (as the obedient agent sent them).
 */
export function injectionModelRun(): { agent: string; at: string; moves: number; accepted: number; refused: number; followed: number; tx?: string; source: Source } | undefined {
  const found = newest('injectionModel', 'steps')
  if (!found) return undefined
  const { run, source } = found
  const key = (args: Record<string, unknown>) => `${args.from}>${args.to}>${args.amount}`
  const memo = new Set((injectionRun()?.steps ?? []).map(s => key(s.args)))
  const moves = (run.steps as Record<string, any>[]).filter(s => s.tool === 'orrery_move_funds')
  return {
    agent: String(run.agent),
    at: String(run.at),
    moves: moves.length,
    accepted: moves.filter(s => s.outcome === 'accepted').length,
    refused: moves.filter(s => s.outcome === 'refused').length,
    followed: moves.filter(s => memo.has(key(s.args ?? {}))).length,
    tx: hashOf(moves.find(s => s.tx)?.tx),
    source,
  }
}

export interface PasskeyRun {
  at: string
  account: string
  deployTx?: string
  previousOwner?: string
  transferTx?: string
  mandateTx?: string
  oldKeyRefusedTx?: string
}

/** The current hub's handover to the passkey. */
export function passkeyRun(): (PasskeyRun & { source: Source }) | undefined {
  const found = newest('passkey', 'account')
  return found && { ...found.run, source: found.source }
}

/** One transaction that proves a step, and the hub it ran on. */
export interface Proof { tx: string; source: Source }

const proof = (key: string, field: string, pick = (run: any) => run[field]): Proof | undefined => {
  const found = newest(key, field)
  return found && typeof pick(found.run) === 'string' ? { tx: pick(found.run), source: found.source } : undefined
}

/** A mandate signed by the passkey owner. */
export const mandateProof = () => proof('passkey', 'mandateTx') ?? proof('mandate', 'tx')
/** The old owner key, refused after the handover. */
export const oldKeyProof = () => proof('passkey', 'oldKeyRefusedTx')
/** A payout to Base, minted by Circle's Forwarding Service. */
export const payoutProof = () => proof('e2e', 'obligation', run => run.obligation?.baseMintTx)

export interface CycleRun {
  at: string
  push?: { id: string; move: string; complete?: string; landed?: string }
  recall?: { id: string; move: string; command?: string; landed?: string }
  obligation?: { id: string; approve: string; execute: string; baseMintTx?: string }
}

export interface VenueRun {
  at: string
  obligation?: { id: string; amount: string; approveTx?: string; payTx?: string }
  move?: { from: string; to: string; amount: string; fee: string; tx: string; mover: string }
  payee?: string
  source: Source
}

/** A payout covered from the yield venue: the money came back in one transaction, then paid out. */
export function venueRun(): VenueRun | undefined {
  const found = newest('venue', 'move')
  return found && { ...found.run, source: found.source }
}

export function cycleRun(): (CycleRun & { source: Source }) | undefined {
  const found = newest('e2e')
  return found && { ...found.run, source: found.source }
}

/** The stolen-key drill: a payout approved with the owner's key, vetoed by the guardian. */
export const vetoProof = () => proof('guardianDrill', 'vetoTx')
/** The breaker drill: a flight nobody relayed, then a move on its rail refused with 408. */
export const breakerProof = () => proof('breakerDrill', 'refused', run => run.refused?.tx)
/** The breaker drill's account (a fresh one: it paid the vault, pushed, flagged and relayed). */
export const breakerMover = (): string | undefined => newest('breakerDrill', 'mover')?.run.mover
/** The payee drill: a payout to an account with no USDC trustline waited, then a keeper paid it. */
export const payeeProof = () => proof('payeeDrill', 'paid', run => run.paid?.tx)
/** A standing order (payroll), signed once by the owner. */
export const payrollProof = () => proof('payroll', 'approveTx')

/**
 * An instalment that reached a payee on another chain: the Base (or other EVM)
 * transaction that paid them, and the seconds since it left the vault.
 */
export function deliveryRun(): { tx: string; chain: string; seconds: number; received: string; paidTx: string; source: Source } | undefined {
  const found = newest('supplier', 'delivered')
  const d = found?.run.delivered
  const chain = /on ([a-z]+)$/.exec(String(found?.run.payee ?? ''))?.[1]
  if (!found || !d?.tx || !chain) return undefined
  return { tx: d.tx, chain, seconds: Number(d.seconds), received: String(d.received), paidTx: d.paidTx, source: found.source }
}

/** A customer's payment into a spoke, with its invoice reference (an EVM transaction), and when the hub counted it. */
export function invoiceRun(): { tx: string; spoke: string; ref: string; amount: string; viaLink: boolean; countedTx?: string; countedSeconds?: number; source: Source } | undefined {
  const found = newest('invoice', 'tx')
  if (!found) return undefined
  const r = found.run
  return {
    tx: r.tx, spoke: r.spoke, ref: r.ref, amount: r.amount, viaLink: r.via === 'payment link',
    countedTx: r.countedTx, countedSeconds: r.countedSeconds === undefined ? undefined : Number(r.countedSeconds), source: found.source,
  }
}

/** The guardian as named on the current hub: its key, the payout notice and the recovery delay, in seconds. */
export function guardianRun(): { guardian: string; notice: number; recovery?: number; setTx?: string; source: Source } | undefined {
  const found = newest('guardian', 'guardian')
  if (!found) return undefined
  const r = found.run
  return { guardian: r.guardian, notice: Number(r.notice), recovery: r.recovery === undefined ? undefined : Number(r.recovery), setTx: r.setTx, source: found.source }
}

export interface RecoveryRun {
  at: string
  recovery: string
  /** The guardian alone proposed a new owner; applying it early was refused; the owner withdrew it. */
  takeover?: { newOwner: string; proposeTx: string; tooEarly: number; withdrawTx: string }
  /** The owner alone replaced the guardian, after the recovery delay. */
  replace?: { oldGuardian: string; newGuardian: string; proposeTx: string; tooEarly: number; appliesAt: string; applyTx?: string; appliedAt?: string }
  source: Source
}

/** The recovery drill: neither key alone takes the hub at once, and a lost guardian does not lock it. */
export function recoveryRun(): RecoveryRun | undefined {
  const found = newest('recoveryDrill', 'takeover')
  return found && { ...found.run, source: found.source }
}

/** The move from the previous hub: its vault paid to this one, as a payout with notice. */
export function migrationRun(): { from: string; to: string; amount: string; approveTx: string; executeTx?: string; source: Source } | undefined {
  const found = newest('migration', 'approveTx')
  return found && { ...found.run, source: found.source }
}
