// Build-time facts, read from the repository itself: what is deployed
// (deployments.json), how each chain is reached (chains/*.json), and the law
// codes (errors.rs). Rebuilding the site picks up any change to them.

import errorsSource from '../../../contracts/hub/src/errors.rs?raw'
import deskErrorsSource from '../../../contracts/desk/src/errors.rs?raw'
import type { Realm } from 'letmein-stellar'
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
  messageTransmitter?: string
  tokenMessenger?: string
  iris?: string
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
/** The desk (contracts/desk): opens treasuries, and keeps their names and labels. */
export interface DeskDeployment { contractId: string; wasmHash?: string; deployTx?: string; ledger: number; examples?: string[]; bill?: string }
/** An earlier hub, retired with its spokes and the runs recorded on it. */
export interface RetiredHub { hub: HubDeployment; spokes: Record<string, SpokeDeployment>; evidence?: Record<string, unknown>; retiredAt?: string }

export interface Deployments {
  network: string
  agentGuard?: { contractId: string; wasmHash: string; deployTx: string; ledger: number }
  hub?: HubDeployment
  spokes: Record<string, SpokeDeployment>
  venues?: Record<string, VenueDeployment>
  desk?: DeskDeployment
  /** The contracts for owners with a LetMeIn passkey, and Orrery's client ID at Google: a `Realm` of the letmein-stellar package. */
  letmein?: Realm
  evidence: Record<string, unknown>
  /** Earlier hubs, oldest first. */
  history?: RetiredHub[]
  /** The project's own hosted agents: throwaway testnet accounts with no power over the treasury. */
  agents?: { relayer?: string; pilot?: string }
}

export const DEPLOYMENTS = __ADDRESSES__
export const HUB = DEPLOYMENTS.hub!
export const DESK = import.meta.env.VITE_DESK || DEPLOYMENTS.desk?.contractId
/** Treasuries that show each use, the live one on seven chains last. */
export const EXAMPLES = [...(DEPLOYMENTS.desk?.examples ?? []), HUB.contractId]
export const PAID_BILL = DESK === DEPLOYMENTS.desk?.contractId ? DEPLOYMENTS.desk?.bill : undefined
export const HISTORY = DEPLOYMENTS.history
// Keep archived receipts readable after a move without listing old treasuries on Home.
export const isExample = (id: string) => EXAMPLES.includes(id) || id === PAID_BILL || HISTORY.some(h => h.hub.contractId === id)
export const AGENT_ACCOUNTS = DEPLOYMENTS.agents ?? {}
/** The hub's version: 1 for the first hub, one more for every retired one. */
export const HUB_VERSION = HISTORY.length + 1
/** On testnet every venue is the mock in contracts/venue-mock. */
export const MOCK_VENUES = DEPLOYMENTS.network === 'testnet'
export const REPO = 'https://github.com/astrorehan/orrery'
export const RPC = stellar.rpc
/** Testnet only: friendbot funds the throwaway account the site signs with. */
export const FRIENDBOT = stellar.friendbot
export const PASSPHRASE = stellar.networkPassphrase ?? 'Test SDF Network ; September 2015'
/** USDC on Stellar as a classic asset: a mover needs a trustline to it to claim tips. */
export const USDC_ISSUER = stellar.usdcIssuer
/** The contract that holds USDC on Stellar, for accounts that are contracts too. */
export const USDC = stellar.usdc
/** Circle's service that signs for USDC burned on another network, and its contract on Stellar that checks the signature. */
export const IRIS = stellar.iris!
export const TRANSMITTER = stellar.messageTransmitter!
/** Circle gives out test USDC on every network. */
export const FAUCET = 'https://faucet.circle.com'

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
  /** EVM chains: Circle's contract that burns USDC for another network; and for a wallet, the chain id and the gas token. */
  tokenMessenger?: string
  /** Circle's contract there that takes messages in. */
  transmitter?: string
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
    tokenMessenger: chain.tokenMessenger,
    transmitter: chain.messageTransmitter,
    chainId: chain.chainId,
    gas: chain.gas,
    deployTx: spoke.deployTx,
    registerTx: spoke.registerTx,
  }]
})

const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

export interface PayingNetwork extends PocketInfo { chainId: number; usdc: string; tokenMessenger: string }
/** The networks someone can put money in from, with a wallet of their own. */
export const FROM = SPOKES.filter((s): s is PayingNetwork => !!s.chainId && !!s.usdc && !!s.tokenMessenger)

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

/** A pocket's facts, from its live kind where this build knows another: another treasury's vault, or a venue registered later. */
export function infoFor(name: string, kind?: PocketKind): PocketInfo {
  if (kind?.tag === 'Spoke') {
    const net = networkOf(kind.domain)
    // Same network, another treasury's vault: not the live one's address, nor its history.
    if (net && !kind.address.toLowerCase().endsWith(net.address.slice(2).toLowerCase())) return { ...net, name, address: `0x${kind.address.slice(-40)}`, deployTx: undefined, registerTx: undefined }
  }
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

/** The network with this CCTP domain, among those a payout can go to. */
export const networkOf = (domain: number) => SPOKES.find(s => s.domain === domain)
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
export const DESK_CODES: LawCode[] = parseCodes(deskErrorsSource)
const codeMap = new Map([...CODES, ...DESK_CODES].map(item => [item.code, item]))
export const lawCode = (code: number): LawCode =>
  codeMap.get(code) ?? { code, name: `Code ${code}`, say: `Code ${code}`, meaning: '', law: 'Other' }

/** `chain` reads testnet straight from the browser; `auto` tries the console's /api first. */
export const DATA_MODE: 'auto' | 'chain' = import.meta.env.VITE_DATA === 'chain' ? 'chain' : 'auto'
