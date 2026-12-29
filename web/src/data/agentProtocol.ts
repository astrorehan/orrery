// Shared by the browser and the service. Both build the exact same signed
// action locally. The server never supplies an arbitrary call to sign.
import { isStrkey, type Call } from './xdr.ts'

export const AGENT_ORIGIN = 'https://agents.useorrery.xyz'
export const CHECK_MS = 30_000
export const STELLAR_DOMAIN = 27
export const PROOF_LIFETIME = 120_000
export const REVIEW_LIFETIME = 15 * 60_000

export interface AgentPolicy {
  name: string
  mode: 'watch' | 'review' | 'auto'
  payouts: boolean
  transfers: boolean
  networks: number[]
  minimum: string
  maximum: string
  reviewAbove: string
  instructions: string
}

export type AgentCommand =
  | { action: 'view' }
  | { action: 'save'; revision: string; policy: AgentPolicy }
  | { action: 'pause' | 'resume' | 'remove'; revision: string }
  | { action: 'allow' | 'decline'; revision: string; proposal: string }

export interface Challenge {
  id: string
  until: number
  expires: number
}

export type AgentOperation =
  | { kind: 'payout'; id: string; due: string; total: string; fee: string; domain: number; recipient: string }
  | { kind: 'transfer'; from: string; to: string; total: string; fee: string }

export interface Proposal {
  id: string
  operation: AgentOperation
  expires: number
  reason: string
  authorized?: boolean
}

export interface AgentEvent {
  at: number
  kind: 'setup' | 'decision' | 'sent' | 'warning' | 'review' | 'error'
  message: string
  hash?: string
}

export interface AgentView {
  treasury: string
  owner: string
  revision: string
  policy: AgentPolicy
  active: boolean
  checked: number | null
  message: string
  issue: string | null
  pending: Proposal | null
  history: AgentEvent[]
}

export interface AgentResponse {
  agent: AgentView | null
  token?: string
  model: string | null
  available: boolean
}

/** No thousands separators. "1.001" always means one and a thousandth. */
export function limitOf(text: string): bigint | undefined {
  const match = /^(\d{1,12})(?:[.,](\d{1,6}))?$/.exec(text.trim())
  if (!match) return
  const amount = BigInt(match[1]) * 10_000_000n + BigInt((match[2] ?? '').padEnd(7, '0'))
  return amount > 0n ? amount : undefined
}

const clean = (v: unknown, n: number): v is string =>
  typeof v === 'string' && v.length <= n && !/[\p{Cc}\p{Cs}\u202A-\u202E\u2066-\u2069]/u.test(v)

export function policyOf(value: unknown): AgentPolicy | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { name, mode, payouts, transfers, networks, minimum, maximum, reviewAbove, instructions } = value as AgentPolicy
  if (!clean(name, 40) || !name.trim() || !clean(instructions, 400)) return
  if (mode !== 'watch' && mode !== 'review' && mode !== 'auto') return
  if (typeof payouts !== 'boolean' || typeof transfers !== 'boolean' || (!payouts && !transfers)) return
  if (!Array.isArray(networks) || !networks.length || networks.length > 16 ||
    !networks.every(n => Number.isSafeInteger(n) && n >= 0 && n < 2 ** 32) || new Set(networks).size !== networks.length) return
  if (transfers && networks.length < 2) return
  if (!clean(minimum, 19) || !clean(maximum, 19) || !clean(reviewAbove, 19) || !limitOf(minimum) || !limitOf(maximum)) return
  if (reviewAbove && (mode !== 'auto' || !limitOf(reviewAbove) || limitOf(reviewAbove)! > limitOf(maximum)!)) return
  return { name: name.trim(), mode, payouts, transfers, networks: [...networks].sort((a, b) => a - b),
    minimum: minimum.trim(), maximum: maximum.trim(), reviewAbove: reviewAbove.trim(), instructions: instructions.trim() }
}

export function commandOf(value: unknown): AgentCommand | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const { action, revision, proposal, policy } = value as Record<string, unknown>
  if (action === 'view') return { action }
  if (typeof revision !== 'string' || (revision !== '' && !/^[a-f0-9]{32}$/.test(revision))) return
  if (action === 'save') {
    const parsed = policyOf(policy)
    if (parsed) return { action, revision, policy: parsed }
  }
  if (!revision) return
  if (action === 'pause' || action === 'resume' || action === 'remove') return { action, revision }
  if ((action === 'allow' || action === 'decline') && typeof proposal === 'string' && /^[a-f0-9]{64}$/.test(proposal)) {
    return { action, revision, proposal }
  }
}

/** All integer amounts in an operation are decimal stroop strings. */
export function needsReview(policy: AgentPolicy, operation: AgentOperation) {
  return policy.mode !== 'auto' || (!!policy.reviewAbove && BigInt(operation.total) > limitOf(policy.reviewAbove)!)
}

/** Reserve funds for earlier due instalments before applying the agent's
 * limits. The preview and the worker must agree even when an earlier payout
 * is too large or goes to an excluded network. */
export function duePayouts<T extends { amount: bigint; max_fee: bigint; due: bigint }>(
  state: { obligations: T[]; now: bigint; vault_balance: bigint; tips_owed: bigint },
) {
  let available = state.vault_balance - state.tips_owed
  return state.obligations.filter(o => o.due <= state.now).sort((a, b) => Number(a.due - b.due)).map(o => {
    const need = o.amount + o.max_fee
    available -= need
    return { o, need, funded: need > 0n && available >= 0n }
  })
}

export async function proofFor(guard: string, treasury: string, owner: string, input: AgentCommand, challenge: Challenge) {
  const command = commandOf(input)
  const { id, until, expires } = challenge
  if (!command || !isStrkey(guard, 'C') || !isStrkey(treasury, 'C') ||
      !(isStrkey(owner, 'G') || isStrkey(owner, 'C')) || typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) ||
      !Number.isSafeInteger(until) || until < 1 || until >= 2 ** 32 || !Number.isSafeInteger(expires)) {
    throw new Error('Invalid agent request.')
  }
  const payload = JSON.stringify(['orrery-agent-v1', AGENT_ORIGIN, guard, treasury, owner, command, id, until, expires])
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload)))
  const call: Call = {
    contract: guard, fn: 'agent_auth',
    args: [{ address: treasury }, { address: owner }, { symbol: command.action }, { bytes: digest }],
  }
  const consent = { who: owner, nonce: BigInt('0x' + id.slice(0, 15)), until }
  return { call, consent, digest }
}
