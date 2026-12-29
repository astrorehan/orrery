import { accounts, canSign, holds, signerFor } from './account.ts'
import { AGENT_ORIGIN, commandOf, proofFor, type AgentCommand, type AgentResponse, type Challenge } from './agentProtocol.ts'
import { DEPLOYMENTS } from './config.ts'
import { toBase64 } from './xdr.ts'

const endpoint = import.meta.env.DEV ? '/personal-api' : AGENT_ORIGIN

export class AgentError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(method: 'challenge' | 'commit' | 'status', body: unknown, token?: string, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(24_000)
  try {
    const reply = await fetch(endpoint + '/v1/' + method, {
      method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    const result = await reply.json()
    if (!reply.ok) throw new AgentError(reply.status, result.error || 'The agent service did not accept the request.')
    return result
  } catch (err) {
    if (err instanceof AgentError) throw err
    throw new AgentError(503, method === 'commit' ? 'No confirmation. Check your agent before trying again.' : 'Cannot reach the agent service. Check your connection.')
  }
}

export const agentStatus = (token: string, signal: AbortSignal) => request<AgentResponse>('status', {}, token, signal)

/** Sign a local, fixed guard invocation. The challenge can supply a nonce
 * and expiry, never a contract, function, destination or transaction. */
export async function manageAgent(treasury: string, owner: string, input: AgentCommand, say: (text: string) => void, signal: AbortSignal) {
  const command = commandOf(input)
  const guard = DEPLOYMENTS.agentGuard?.contractId
  if (!canSign || !command || !guard) throw new Error('Use the secure Orrery site on Stellar testnet.')
  function stillOwner() {
    signal.throwIfAborted()
    if (!holds(accounts(), owner)) throw new Error('The owner account changed. Open your agent again.')
  }
  stillOwner()
  const challenge = await request<Challenge>('challenge', { owner, treasury, command }, undefined, signal)
  stillOwner()
  const { call, consent } = await proofFor(guard, treasury, owner, command, challenge)
  const passkey = accounts().letmein === owner
  say(passkey ? 'Confirm with your passkey…' : accounts().wallet === owner ? 'Sign in your wallet…' : 'Verifying ownership…')
  const signer = passkey ? await import('./letmein-key.ts') : await signerFor(owner)
  stillOwner()
  const signature = await signer.agree(call, consent)
  stillOwner()
  say(command.action === 'view' ? 'Opening agent…' : 'Saving your choice…')
  const reply = await request<AgentResponse>('commit', { id: challenge.id, signature: toBase64(signature) }, undefined, signal)
  if (!reply.token || (reply.agent && (reply.agent.treasury !== treasury || reply.agent.owner !== owner))) {
    throw new Error('Unexpected agent response. Refresh the page.')
  }
  return reply
}
