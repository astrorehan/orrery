// The recorded testnet runs in deployments.json (`evidence`), typed. Every
// field is optional: the site shows what the file has and skips the rest.

import { DEPLOYMENTS } from './config.ts'

const evidence = DEPLOYMENTS.evidence as Record<string, any>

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
}

export function challengeRun(): ChallengeRun | undefined {
  const run = evidence.challenge
  if (!run?.results) return undefined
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
}

export function injectionRun(): InjectionRun | undefined {
  const run = evidence.injection
  if (!run?.steps) return undefined
  return {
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

export const passkeyRun = (): PasskeyRun | undefined => evidence.passkey

export interface CycleRun {
  at: string
  push?: { id: string; move: string; complete?: string; landed?: string }
  recall?: { id: string; move: string; command?: string; landed?: string }
  obligation?: { id: string; approve: string; execute: string; baseMintTx?: string }
}

export const cycleRun = (): CycleRun | undefined => evidence.e2e

export const firstPush = (): Record<string, string> | undefined => evidence.firstPush
