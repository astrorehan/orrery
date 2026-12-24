// The networks a treasury keeps money on, and the owner's calls that change
// them: use one more, move a target, set the reward for helpers. The owner
// signs on Stellar only. The vault on the other network goes up by itself: its
// address follows from the treasury (vault.ts), and the project's relayer, or
// anyone, puts it there.

import { SPOKES, type PocketInfo } from './config.ts'
import { landed } from './desk.ts'
import { type Band, type HubState, type Params, type Route } from './model.ts'
import { HALF, mostOnItsWay, withReward, withTarget } from './targets.ts'
import { call, type OnStage } from './signer.ts'
import { isUp, jsonRpc } from './rpc.ts'
import { PROXY, vaultAddress, vaultDeployData } from './vault.ts'
import { fromHex, unstrkey, type Arg } from './xdr.ts'

/** The networks this treasury does not use yet. */
export const unused = (st: HubState) => SPOKES.filter(s => !st.pockets.some(p => p.name === s.name || (p.kind.tag === 'Spoke' && p.kind.domain === s.domain)))

const amounts = <T extends object>(value: T, seconds: (keyof T)[] = []): Arg =>
  ({ map: Object.entries(value).map(([key, v]) => [key, seconds.includes(key as keyof T) ? { u64: v as bigint } : { i128: v as bigint }]) })
const bandArg = (b: Band) => amounts(b, ['lead_secs', 'sla_secs'])
const routeArg = (r: Route) => amounts(r)
const paramsArg = (p: Params) => amounts(p)

/**
 * Where this treasury's vault on a network will be. A network cannot be taken
 * off again, so the network itself has to agree: it runs the deployment
 * without making it, and must come to the same address.
 */
async function vaultOn(id: string, net: PocketInfo): Promise<string> {
  const { default: spoke } = await import('../../../contracts/spoke/OrrerySpoke.json')
  const chain = { messageTransmitter: net.transmitter!, tokenMessenger: net.tokenMessenger!, usdc: net.usdc! }
  const hub = unstrkey(id)
  const address = vaultAddress(spoke.creationCode, chain, hub)
  let made: string
  try {
    if (await isUp(net.rpc!, address)) return address
    made = await jsonRpc<string>(net.rpc!, 'eth_call', [{ to: PROXY, data: vaultDeployData(spoke.creationCode, chain, hub) }, 'latest'])
  } catch {
    throw new Error(`${net.short} did not answer. Nothing was changed; try again in a minute.`)
  }
  if (made.toLowerCase() !== address) throw new Error(`${net.short} gives this vault another address. Nothing was changed.`)
  return address
}

/** Use one more network: keep at least `lo` there, and bring home what is above `hi`. */
export async function addNetwork(id: string, owner: string, net: PocketInfo, lo: bigint, hi: bigint, onStage?: (step: string) => void) {
  onStage?.(`Asking ${net.short}`)
  const address = await vaultOn(id, net)
  const band: Band = { lo, hi, floor: 0n, weight_bps: HALF, lead_secs: 0n, sla_secs: BigInt(net.sla) }
  const route: Route = { max_fee_out: 0n, max_fee_home: 0n, cap: mostOnItsWay(hi) }
  return landed(await call(id, 'register_spoke', () => [
    { symbol: net.name }, { u32: net.domain }, { bytes: fromHex(address.slice(2).padStart(64, '0')) }, bandArg(band), routeArg(route),
  ], { as: owner, onStage }), `Adding ${net.short}`)
}

const setRules = async (id: string, st: HubState, params: Params, bands: Band[], onStage?: OnStage) =>
  landed(await call(id, 'set_mandate', () => [paramsArg(params), { vec: bands.map(bandArg) }], { as: st.owner, onStage }), 'Saving')

/** A network's new target. Nothing at all (0 to 0) brings everything home. */
export const setTarget = (id: string, st: HubState, name: string, lo: bigint, hi: bigint, onStage?: OnStage) =>
  setRules(id, st, st.params, withTarget(st.pockets, name, lo, hi), onStage)

/** The most helpers can earn here in a day. */
export const setReward = (id: string, st: HubState, aDay: bigint, onStage?: OnStage) =>
  setRules(id, st, withReward(st.params, aDay), st.pockets.map(p => p.band), onStage)

/** Transfers to a network stopped after one went wrong: the owner has looked, and lets them start again. */
export const reopen = async (id: string, owner: string, name: string, onStage?: OnStage) =>
  landed(await call(id, 'unquarantine', () => [{ symbol: name }], { as: owner, onStage }), 'Opening it again')
