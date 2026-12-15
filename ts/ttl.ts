// Keep the treasury's ledger entries alive. Soroban archives an entry whose
// TTL runs out. The hub extends what it writes, but a quiet treasury can
// outlive that: a pocket's record is written only when the owner changes the
// mandate. `npm run ttl -- [days]` extends every entry the hub, the venue and
// the owner's account read, paid for by a throwaway account. Anyone can do
// this; no contract code runs.

import { Address, xdr } from "@stellar/stellar-sdk";
import { hubId, loadDeployments, stellar } from "./config.ts";
import { state } from "./hub.ts";
import { extendTtl, localKey, server } from "./stellar.ts";

const PERSISTENT = xdr.ContractDataDurability.persistent;
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
/** A `#[contracttype]` enum key: the variant name, then its fields. */
const variant = (name: string, ...fields: xdr.ScVal[]) => xdr.ScVal.scvVec([sym(name), ...fields]);
const data = (contract: string, key: xdr.ScVal) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(contract).toScAddress(), key, durability: PERSISTENT }));
const instance = (contract: string) => data(contract, xdr.ScVal.scvLedgerKeyContractInstance());

export async function ttl(args: string[]): Promise<number> {
  const days = Number(args[0] ?? "150");
  const extendTo = Math.floor((days * 86_400) / 5);
  const d = loadDeployments();
  const hub = hubId();
  const st = await state();
  const venues = Object.values(d.venues ?? {}).map((v) => v.contractId);
  const contracts = [hub, ...venues, stellar.smartAccount.webauthnVerifier, ...(st.owner.startsWith("C") ? [st.owner] : [])];

  const keys: xdr.LedgerKey[] = contracts.map(instance);
  for (const p of st.pockets) {
    keys.push(data(hub, variant("Pocket", xdr.ScVal.scvU32(p.index))), data(hub, variant("Book", xdr.ScVal.scvU32(p.index))));
    if (p.kind.tag === "Venue") keys.push(data(hub, variant("VenueMark", xdr.ScVal.scvU32(p.index))));
  }
  keys.push(data(hub, variant("Flights")), data(hub, variant("Obligations")));
  for (const v of venues) keys.push(data(v, variant("Shares", Address.fromString(hub).toScVal())));
  for (const holder of [hub, ...venues]) keys.push(data(stellar.usdc, variant("Balance", Address.fromString(holder).toScVal())));

  // Keep the entries that exist, and add the code of every contract found.
  // (The RPC returns entries in the SDK's newer XDR classes, hence the loose types.)
  const found = (await server.getLedgerEntries(...keys)).entries as unknown as { key: { toXDR(): Uint8Array }; val: any }[];
  const have = new Set(found.map((e) => Buffer.from(e.key.toXDR()).toString("base64")));
  const live = keys.filter((k) => have.has(k.toXDR("base64")));
  for (const e of found) {
    const hash = e.val?.contractData?.val?.instance?.executable?.wasmHash;
    if (hash) live.push(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(String(hash), "hex") })));
  }
  const kp = await localKey("keeper");
  const r = await extendTtl(kp, live, extendTo);
  console.log(`extended ${live.length} ledger entries to ${days} days · ${stellar.explorer}/tx/${r.hash}`);
  return 0;
}
