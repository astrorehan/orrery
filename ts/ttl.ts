// Keep the treasury's ledger entries alive. Soroban archives an entry whose
// TTL runs out. The hub extends what it writes, but a quiet treasury can
// outlive that: a pocket's record is written only when the owner changes the
// mandate. `npm run ttl -- [days]` extends every entry the hub, the venue and
// the owner's account read, paid for by a throwaway account. Anyone can do
// this; no contract code runs. `npm run ttl -- check` lists the days left.

import { Address, type Keypair, xdr } from "@stellar/stellar-sdk";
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

/** Every ledger entry the treasury reads that exists now, with the code of each contract. */
async function treasuryEntries(): Promise<{ key: xdr.LedgerKey; name: string; liveUntil: number }[]> {
  const d = loadDeployments();
  const hub = hubId();
  const st = await state();
  const venues = Object.values(d.venues ?? {}).map((v) => v.contractId);
  const contracts = [hub, ...venues, stellar.smartAccount.webauthnVerifier, ...(st.owner.startsWith("C") ? [st.owner] : [])];

  const named: { key: xdr.LedgerKey; name: string }[] = contracts.map((c) => ({ key: instance(c), name: `instance ${c.slice(0, 6)}…` }));
  for (const p of st.pockets) {
    named.push({ key: data(hub, variant("Pocket", xdr.ScVal.scvU32(p.index))), name: `pocket ${p.name}` }, { key: data(hub, variant("Book", xdr.ScVal.scvU32(p.index))), name: `book ${p.name}` });
    if (p.kind.tag === "Venue") named.push({ key: data(hub, variant("VenueMark", xdr.ScVal.scvU32(p.index))), name: `mark ${p.name}` });
  }
  named.push({ key: data(hub, variant("Flights")), name: "flights" }, { key: data(hub, variant("Obligations")), name: "obligations" });
  for (const v of venues) named.push({ key: data(v, variant("Shares", Address.fromString(hub).toScVal())), name: `shares in ${v.slice(0, 6)}…` });
  for (const holder of [hub, ...venues]) named.push({ key: data(stellar.usdc, variant("Balance", Address.fromString(holder).toScVal())), name: `USDC balance ${holder.slice(0, 6)}…` });

  // Keep the entries that exist, and add the code of every contract found.
  // (The RPC returns entries in the SDK's newer XDR classes, hence the loose types.)
  const found = (await server.getLedgerEntries(...named.map((n) => n.key))).entries as unknown as { key: { toXDR(): Uint8Array }; val: any; liveUntilLedgerSeq?: number }[];
  const until = new Map(found.map((e) => [Buffer.from(e.key.toXDR()).toString("base64"), e.liveUntilLedgerSeq ?? 0]));
  const live = named.filter((n) => until.has(n.key.toXDR("base64"))).map((n) => ({ ...n, liveUntil: until.get(n.key.toXDR("base64"))! }));
  const code = [];
  for (const e of found) {
    const hash = e.val?.contractData?.val?.instance?.executable?.wasmHash;
    if (hash) code.push(xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(String(hash), "hex") })));
  }
  if (code.length) {
    const entries = (await server.getLedgerEntries(...code)).entries as unknown as { key: { toXDR(): Uint8Array }; liveUntilLedgerSeq?: number }[];
    for (const e of entries) live.push({ key: xdr.LedgerKey.fromXDR(Buffer.from(e.key.toXDR())), name: `code ${Buffer.from(e.key.toXDR()).toString("hex").slice(-8)}`, liveUntil: e.liveUntilLedgerSeq ?? 0 });
  }
  return live;
}

export async function ttl(args: string[]): Promise<number> {
  const entries = await treasuryEntries();
  const now = (await server.getLatestLedger()).sequence;
  const daysLeft = (until: number) => ((until - now) * 5) / 86_400;
  if (args[0] === "check") {
    for (const e of entries.sort((a, b) => a.liveUntil - b.liveUntil)) console.log(`${daysLeft(e.liveUntil).toFixed(1).padStart(6)} days  ${e.name}`);
    return 0;
  }
  const days = Number(args[0] ?? "150");
  const extendTo = Math.floor((days * 86_400) / 5);
  const live = entries.map((e) => e.key);
  const kp = await localKey("keeper");
  const hashes = await extendAll(kp, live, extendTo);
  console.log(`extended ${live.length} ledger entries to ${days} days · ${hashes.map((h) => `${stellar.explorer}/tx/${h}`).join(" ")}`);
  return 0;
}

/**
 * One transaction may not cost more than a uint32 of stroops (about 429 XLM),
 * nor read more than the network allows. When a batch is refused, extend each
 * half apart; when one entry is too costly to extend that far at once (the
 * hub's code), extend it halfway first. Extending is idempotent: an entry
 * already alive that long costs nothing.
 */
async function extendAll(kp: Keypair, keys: xdr.LedgerKey[], extendTo: number, reached = 0): Promise<string[]> {
  try {
    return [(await extendTtl(kp, keys, extendTo)).hash];
  } catch (err) {
    if (keys.length > 1) {
      const half = Math.ceil(keys.length / 2);
      return [...(await extendAll(kp, keys.slice(0, half), extendTo, reached)), ...(await extendAll(kp, keys.slice(half), extendTo, reached))];
    }
    const mid = Math.floor((reached + extendTo) / 2);
    if (extendTo - mid < 17_280) throw err; // less than a day apart: not a matter of cost
    return [...(await extendAll(kp, keys, mid, reached)), ...(await extendAll(kp, keys, extendTo, mid))];
  }
}
