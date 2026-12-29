// Keep the selected address only. Agent policies and history belong to the owner.
import { counted, type HubState } from './model.ts'
import { duePayouts, limitOf, STELLAR_DOMAIN, type AgentPolicy } from './agentProtocol.ts'
import { isStrkey } from './xdr.ts'

/** A pasted link chooses a public address only. Ignore its host and any requested action. */
export function treasuryAddress(text: string) {
  const value = text.trim()
  const id = /#\/t\/([^/?#]+)/.exec(value)?.[1] ?? value
  return isStrkey(id, 'C') ? id : undefined
}

export function dashboardHref(id: string) {
  return '#/agents?treasury=' + encodeURIComponent(id)
}

export function preferredTreasury(fallback: string) {
  try { return treasuryAddress(localStorage.getItem('orrery.agentTreasury') ?? '') ?? fallback } catch { return fallback }
}

export function preferTreasury(id: string) {
  try { localStorage.setItem('orrery.agentTreasury', id) } catch { /* The URL still identifies it. */ }
}

/** A preview for the form. The hosted worker computes eligibility independently. */
export function checkPlan(state: HubState, settings: AgentPolicy) {
  const limit = limitOf(settings.maximum)
  const ready = duePayouts(state).filter(line => line.funded)
  const eligible = settings.mode !== 'watch' && settings.payouts && limit
    ? ready.filter(line => line.need <= limit && settings.networks.includes(
      line.o.payee.tag === 'Stellar' ? STELLAR_DOMAIN : line.o.payee.domain)) : []
  return { ready, eligible, low: counted(state) < (limitOf(settings.minimum) ?? 0n) }
}

/** The client launches Node directly, with each path in its own argument. No shell or secrets. */
export function mcpConfig(treasury: string, folder: string, allowTransfers: boolean) {
  const path = folder.trim().replaceAll('\\', '/').replace(/\/+$/, '')
  if (!isStrkey(treasury, 'C') || !/^(?:[a-zA-Z]:)?\/[^/]/.test(path) || /[\p{Cc}"]/u.test(path)) return
  return JSON.stringify({ mcpServers: { orrery: {
    command: 'node',
    args: [path + '/node_modules/tsx/dist/cli.mjs', path + '/ts/cli.ts', 'mcp', ...(allowTransfers ? [] : ['--read-only'])],
    env: { ORRERY_HUB: treasury },
  } } }, null, 2)
}
