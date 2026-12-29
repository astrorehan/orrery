import type { ChainEvent, HubState } from './model.ts'
import { VAULT_INDEX } from './model.ts'
import { suggestion } from './suggestion.ts'

export const roles = ['pilot', 'relayer'] as const
export type Agent = (typeof roles)[number]
export type Accounts = Partial<Record<Agent, string>>

interface Operation {
  type: string
  source_account: string
  transaction_successful: boolean
  transaction_hash: string
}

/** Only an invocation from the account counts. An account can also appear as a recipient. */
export async function readOperations(horizon: string, account: string, signal: AbortSignal): Promise<Set<string>> {
  const url = new URL(`/accounts/${encodeURIComponent(account)}/operations`, horizon)
  url.search = 'order=desc&limit=50'
  const response = await fetch(url, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error('Could not read the agent account.')
  const body = await response.json() as { _embedded: { records: Operation[] } }
  return new Set(body._embedded.records
    .filter(o => o.type === 'invoke_host_function' && o.transaction_successful && o.source_account === account)
    .map(o => o.transaction_hash))
}

export interface AgentAction { agent: Agent; event: ChainEvent }

/** Events come from this treasury, oldest first. A receipt alone never names the relayer.
 *  Use the named helper for transfers and rewards, and the operation source otherwise. */
export function agentActivity(events: ChainEvent[], accounts: Accounts, operations: Partial<Record<Agent, Set<string>>>) {
  const actions = new Map<string, AgentAction>()
  const direct = ['moved', 'rejected', 'tip_claimed']
  const indirect = ['paid', 'checkpoint', 'report_requested', 'quarantined', 'landed', 'receipt', 'forwarded', 'inflow', 'put_in', 'redirected']
  for (const event of events) {
    const { name, txHash } = event
    const named = direct.includes(name)
    if (!named && !indirect.includes(name)) continue
    const agent = roles.find(role => accounts[role] && (named
      ? accounts[role] === event.topics[0]
      : operations[role]?.has(txHash)))
    if (!agent) continue
    // A transfer can arrive in the same transaction. An arrival can also emit a receipt.
    const previous = actions.get(txHash)
    if (!previous || named || previous.event.name === 'receipt' || previous.event.name === 'inflow') {
      actions.set(txHash, { agent, event })
    }
  }
  // Keep the latest balance check for each agent so routine checks do not bury payments.
  const seen = new Set<Agent>()
  return [...actions.values()].reverse().filter(({ agent, event }) => {
    if (event.name !== 'checkpoint') return true
    if (seen.has(agent)) return false
    seen.add(agent)
    return true
  })
}

/** A hypothetical contribution lands on Stellar. Leave the shared reading untouched. */
export function afterContribution(state: HubState, amount: bigint) {
  const pockets = state.pockets.map(p => p.index === VAULT_INDEX ? { ...p, e: p.e + amount, w: p.w + amount } : p)
  return suggestion({ ...state, pockets })
}
