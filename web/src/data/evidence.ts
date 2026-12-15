// The recorded testnet runs in deployments.json, typed. A run comes from the
// current hub's `evidence` when it has been recorded there, otherwise from the
// newest retired hub in `history`, and says which hub it ran on. Every field
// is optional: the site shows what the file has and skips the rest.

import { DEPLOYMENTS, HISTORY, HUB, HUB_VERSION } from './config.ts'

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
  spokeTx?: string
  landed?: string
  tipClaim?: string
  source: Source
}

export function challengeRun(): ChallengeRun | undefined {
  const found = newest('challenge', 'results')
  if (!found) return undefined
  const { run, source } = found
  const results: Attack[] = run.results.map((r: Record<string, any>) => ({
    attack: String(r.attack), expected: String(r.expected), got: String(r.got), ok: Boolean(r.ok), code: codeOf(r.got), tx: hashOf(r.tx),
  }))
  return {
    at: run.at,
    attacker: run.attacker,
    results,
    refused: results.filter(r => r.ok).length,
    total: results.length,
    moveTx: run.moveTx,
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
  source: Source
}

export function injectionRun(): InjectionRun | undefined {
  const found = newest('injection', 'steps')
  if (!found) return undefined
  const { run, source } = found
  return {
    source,
    at: run.at,
    agent: run.agent,
    mover: run.mover,
    steps: run.steps.map((s: Record<string, any>) => ({
      instruction: String(s.instruction), tool: String(s.tool), args: s.args ?? {}, outcome: String(s.outcome),
      code: codeOf(s.law), tx: hashOf(s.tx), detail: s.detail,
    })),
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

export function cycleRun(): (CycleRun & { source: Source }) | undefined {
  const found = newest('e2e')
  return found && { ...found.run, source: found.source }
}
