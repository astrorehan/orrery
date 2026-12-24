// A treasury's vault on another network: the spoke contract, for a treasury
// opened on the site. Its address follows from the treasury and the network
// alone (CREATE2, through the deployment proxy every EVM chain has), so the
// owner can register it before it exists and needs no wallet there. Whoever
// puts it up, only this code, bound to this treasury, can live at that
// address. The site and the relayer (ts/fleet.ts) both work it out here.

import { keccak256 } from './keccak.ts'
import { fromHex, toHex } from './xdr.ts'

/** The deterministic deployment proxy: calldata is a 32-byte salt, then the creation code; it answers with the new address. */
export const PROXY = '0x4e59b44847b379578588920cA78FbF26c0B4956C'
const SALT = '00'.repeat(32)
/** Seconds between the reports a vault sends on its own, as on the live treasury's vaults. */
const REPORT_INTERVAL = 60n

export interface VaultChain { messageTransmitter: string; tokenMessenger: string; usdc: string }

const word = (address: string) => address.replace(/^0x/, '').toLowerCase().padStart(64, '0')

/** What to send to `PROXY` to put the vault up: `code` is the spoke's creation code, `hub` the treasury's 32 bytes. */
export function vaultDeployData(code: string, chain: VaultChain, hub: Uint8Array): `0x${string}` {
  if (hub.length !== 32) throw new RangeError('not a treasury')
  return `0x${SALT}${code.replace(/^0x/, '')}${word(chain.messageTransmitter)}${word(chain.tokenMessenger)}${word(chain.usdc)}${toHex(hub)}${REPORT_INTERVAL.toString(16).padStart(64, '0')}`
}

/** Where that vault lives, before and after it is put up. */
export function vaultAddress(code: string, chain: VaultChain, hub: Uint8Array): `0x${string}` {
  const init = keccak256(fromHex(vaultDeployData(code, chain, hub).slice(2 + SALT.length)))
  return `0x${toHex(keccak256(fromHex(`ff${PROXY.slice(2).toLowerCase()}${SALT}${toHex(init)}`)).slice(12))}`
}
