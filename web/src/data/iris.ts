// Circle's own service: what it has signed for a transaction that sent USDC to
// another network, and which transaction brought it there.

import type { CircleMessage } from './cctp.ts'
import { IRIS } from './config.ts'

/** Undefined for something Circle has not seen. */
export async function circle<T>(path: string, method = 'GET'): Promise<T | undefined> {
  const response = await fetch(`${IRIS}/v2/${path}`, { method, cache: 'no-store', signal: AbortSignal.timeout(20_000) }).catch(() => undefined)
  if (response?.status === 404) return undefined
  if (!response?.ok) throw new Error(`Circle’s service did not answer${response ? ` (HTTP ${response.status})` : ''}.`)
  return await response.json() as T
}

/** Everything a transaction sent out from the network with this CCTP domain. */
export const messagesOf = async (domain: number, tx: string) =>
  (await circle<{ messages?: CircleMessage[] }>(`messages/${domain}?transactionHash=${tx}`))?.messages ?? []
