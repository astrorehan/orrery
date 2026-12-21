// Build-time facts, read from the repository itself: what is deployed
// (deployments.json), how each chain is reached (chains/*.json), and the law
// codes (errors.rs). Rebuilding the site picks up any change to them.

import deployments from '../../../deployments.json'
import errorsSource from '../../../contracts/hub/src/errors.rs?raw'
import { parseCodes, type LawCode } from './codes.ts'
import type { PocketKind } from './model.ts'

interface ChainFile {
  name: string
  label: string
  kind: 'stellar' | 'evm'
  domain: number
  rpc: string
  explorer: string
  usdc: string
  horizon?: string
  friendbot?: string
  networkPassphrase?: string
  usdcIssuer?: string
  slaSecs?: number
  gas?: string
  chainId?: number
  note?: string
}

const chainFiles = import.meta.glob<ChainFile>('../../../chains/*.json', { eager: true, import: 'default' })
const chains = Object.values(chainFiles)

export const stellar = chains.find(chain => chain.kind === 'stellar')!

export interface HubDeployment { contractId: string; owner: string; deployTx?: string; ledger: number; deployedAt: string; wasmHash?: string }
export interface SpokeDeployment { domain: number; address: string; deployTx: string; registerTx?: string; block?: number }
/** A yield venue on Stellar; on testnet, the mock in contracts/venue-mock. */
export interface VenueDeployment { contractId: string; aprBps: number; deployTx?: string; reserveTx?: string; registerTx?: string; admin?: string; wasmHash?: string }
/** An earlier hub, retired with its spokes and the runs recorded on it. */
export interface RetiredHub { hub: HubDeployment; spokes: Record<string, SpokeDeployment>; evidence?: Record<string, unknown>; retiredAt?: string }

export interface Deployments {
  network: string
  hub?: HubDeployment
  spokes: Record<string, SpokeDeployment>
  venues?: Record<string, VenueDeployment>
  evidence: Record<string, unknown>
  /** Earlier hubs, oldest first. */
  history?: RetiredHub[]
  /** The project's own hosted agents: throwaway testnet accounts with no power over the treasury. */
  agents?: { relayer?: string; pilot?: string }
}

export const DEPLOYMENTS = deployments as unknown as Deployments
export const HUB = DEPLOYMENTS.hub!
export const HISTORY: RetiredHub[] = DEPLOYMENTS.history ?? []
export const AGENT_ACCOUNTS = DEPLOYMENTS.agents ?? {}
/** The hub's version: 1 for the first hub, one more for every retired one. */
export const HUB_VERSION = HISTORY.length + 1
/** On testnet every venue is the mock in contracts/venue-mock. */
export const MOCK_VENUES = DEPLOYMENTS.network === 'testnet'
export const REPO = 'https://github.com/astrorehan/orrery'
export const RPC = stellar.rpc
export const HORIZON = stellar.horizon ?? 'https://horizon-testnet.stellar.org'
/** Testnet only: friendbot funds the throwaway account the site signs with. */
export const FRIENDBOT = stellar.friendbot
export const PASSPHRASE = stellar.networkPassphrase ?? 'Test SDF Network ; September 2015'
/** USDC on Stellar as a classic asset: a mover needs a trustline to it to claim tips. */
export const USDC_ISSUER = stellar.usdcIssuer

export interface PocketInfo {
  name: string
  label: string
  short: string
  kind: 'stellar' | 'evm' | 'venue'
  domain: number
  explorer: string
  address: string
  sla: number
  note?: string
  rpc?: string
  usdc?: string
  /** EVM chains: the chain id and the gas token, for a wallet. */
  chainId?: number
  gas?: string
  deployTx?: string
  registerTx?: string
  /** Venues: the interest rate, and whether it is the testnet mock. */
  aprBps?: number
  mock?: boolean
  reserveTx?: string
}

const shortLabel = (label: string) => label.replace(/ (testnet|Sepolia|Amoy)$/i, '')

export const VAULT: PocketInfo = {
  name: 'vault',
  label: 'Stellar vault',
  short: 'Stellar',
  kind: 'stellar',
  domain: stellar.domain,
  explorer: stellar.explorer,
  address: HUB.contractId,
  sla: 0,
  deployTx: HUB.deployTx,
}

/** Every deployed spoke, with the chain it lives on. */
export const SPOKES: PocketInfo[] = Object.entries(DEPLOYMENTS.spokes).flatMap(([name, spoke]) => {
  const chain = chains.find(item => item.name === name)
  if (!chain) return []
  return [{
    name,
    label: chain.label,
    short: shortLabel(chain.label),
    kind: 'evm' as const,
    domain: spoke.domain,
    explorer: chain.explorer,
    address: spoke.address,
    sla: chain.slaSecs ?? 0,
    note: chain.note,
    rpc: chain.rpc,
    usdc: chain.usdc,
    chainId: chain.chainId,
    gas: chain.gas,
    deployTx: spoke.deployTx,
    registerTx: spoke.registerTx,
  }]
})

const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

/** Every registered yield venue: contracts on Stellar that only the vault trades with. */
export const VENUES: PocketInfo[] = Object.entries(DEPLOYMENTS.venues ?? {}).map(([name, venue]) => ({
  name,
  label: `${title(name)} venue${MOCK_VENUES ? ' (mock)' : ''}`,
  short: title(name),
  kind: 'venue' as const,
  domain: stellar.domain,
  explorer: stellar.explorer,
  address: venue.contractId,
  sla: 0,
  aprBps: venue.aprBps,
  mock: MOCK_VENUES,
  deployTx: venue.deployTx,
  registerTx: venue.registerTx,
  reserveTx: venue.reserveTx,
}))

const byName = new Map([VAULT, ...SPOKES, ...VENUES].map(info => [info.name, info]))
const byDomain = new Map(chains.map(chain => [chain.domain, chain]))

export function pocketInfo(name: string): PocketInfo {
  return byName.get(name) ?? { name, label: name, short: name, kind: 'evm', domain: -1, explorer: '', address: '', sla: 0 }
}

/** A pocket's facts, from its live kind when this build does not know it (a venue registered later). */
export function infoFor(name: string, kind?: PocketKind): PocketInfo {
  const info = pocketInfo(name)
  if (kind?.tag !== 'Venue' || info.kind === 'venue') return info
  return {
    ...info,
    label: `${title(name)} venue${MOCK_VENUES ? ' (mock)' : ''}`,
    short: title(name),
    kind: 'venue',
    domain: stellar.domain,
    explorer: stellar.explorer,
    address: kind.address,
    mock: MOCK_VENUES,
  }
}

export const chainLabel = (domain: number) => byDomain.get(domain)?.label ?? `CCTP domain ${domain}`

export const stellarTx = (hash: string) => `${stellar.explorer}/tx/${hash}`
export const stellarAccount = (address: string) =>
  `${stellar.explorer}/${address.startsWith('C') ? 'contract' : 'account'}/${address}`

/** Explorer link for a transaction on the pocket's chain. */
export function txUrl(hash: string, pocket?: string): string {
  if (hash.startsWith('0x')) {
    const chain = pocket ? byName.get(pocket) : undefined
    return `${chain?.explorer ?? ''}/tx/${hash}`
  }
  return stellarTx(hash)
}

export const CODES: LawCode[] = parseCodes(errorsSource)
const codeMap = new Map(CODES.map(item => [item.code, item]))
export const lawCode = (code: number): LawCode =>
  codeMap.get(code) ?? { code, name: `Code ${code}`, meaning: '', law: 'Other' }

/** `chain` reads testnet straight from the browser; `auto` tries the console's /api first. */
export const DATA_MODE: 'auto' | 'chain' = import.meta.env.VITE_DATA === 'chain' ? 'chain' : 'auto'
