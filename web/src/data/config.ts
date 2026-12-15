// Build-time facts, read from the repository itself: what is deployed
// (deployments.json), how each chain is reached (chains/*.json), and the law
// codes (errors.rs). Rebuilding the site picks up any change to them.

import deployments from '../../../deployments.json'
import errorsSource from '../../../contracts/hub/src/errors.rs?raw'
import { parseCodes, type LawCode } from './codes.ts'

interface ChainFile {
  name: string
  label: string
  kind: 'stellar' | 'evm'
  domain: number
  rpc: string
  explorer: string
  usdc: string
  horizon?: string
  slaSecs?: number
  gas?: string
  note?: string
}

const chainFiles = import.meta.glob<ChainFile>('../../../chains/*.json', { eager: true, import: 'default' })
const chains = Object.values(chainFiles)

export const stellar = chains.find(chain => chain.kind === 'stellar')!

export interface Deployments {
  network: string
  hub?: { contractId: string; owner: string; deployTx?: string; ledger: number; deployedAt: string; wasmHash?: string }
  spokes: Record<string, { domain: number; address: string; deployTx: string; registerTx?: string; block?: number }>
  evidence: Record<string, unknown>
}

export const DEPLOYMENTS = deployments as unknown as Deployments
export const HUB = DEPLOYMENTS.hub!
export const REPO = 'https://github.com/astrorehan/orrery'
export const RPC = stellar.rpc
export const HORIZON = stellar.horizon ?? 'https://horizon-testnet.stellar.org'

export interface PocketInfo {
  name: string
  label: string
  short: string
  kind: 'stellar' | 'evm'
  domain: number
  explorer: string
  address: string
  sla: number
  note?: string
  rpc?: string
  usdc?: string
  deployTx?: string
  registerTx?: string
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
    deployTx: spoke.deployTx,
    registerTx: spoke.registerTx,
  }]
})

const byName = new Map([VAULT, ...SPOKES].map(info => [info.name, info]))
const byDomain = new Map(chains.map(chain => [chain.domain, chain]))

export function pocketInfo(name: string): PocketInfo {
  return byName.get(name) ?? { name, label: name, short: name, kind: 'evm', domain: -1, explorer: '', address: '', sla: 0 }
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
