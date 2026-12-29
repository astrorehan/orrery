// Keep the treasuries' ledger entries alive. Soroban archives an entry whose
// TTL runs out, and the next call pays to restore it. Calls extend what they
// touch only in its last day, and never the code, which all treasuries share.
// `npm run ttl -- [days]` extends every entry that the live treasury, the
// desk, its examples, the venue and the owner's account read, paid for by a
// throwaway account. Anyone can do this; no contract code runs.
// `npm run ttl -- check` lists the days left.

import { Address, type Keypair, xdr } from "@stellar/stellar-sdk";
import { hubId, loadDeployments, stellar } from "./config.ts";
import { state, type HubState } from "./hub.ts";
import { extendTtl, localKey, server, sv } from "./stellar.ts";

const PERSISTENT = xdr.ContractDataDurability.persistent;
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
/** A `#[contracttype]` enum key: the variant name, then its fields. */
const variant = (name: string, ...fields: xdr.ScVal[]) => xdr.ScVal.scvVec([sym(name), ...fields]);
const data = (contract: string, key: xdr.ScVal) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: Address.fromString(contract).toScAddress(), key, durability: PERSISTENT }));
const instance = (contract: string) => data(contract, xdr.ScVal.scvLedgerKeyContractInstance());

interface Named { key: xdr.LedgerKey; name: string }

/** What one hub reads. */
async function hubEntries(hub: string, label: string): Promise<{ named: Named[]; st: HubState }> {
  const st = await state(hub);
  const named: Named[] = [{ key: instance(hub), name: `${label} instance` }];
  for (const p of st.pockets) {
    const at = xdr.ScVal.scvU32(p.index);
    named.push({ key: data(hub, variant("Pocket", at)), name: `${label} pocket ${p.name}` }, { key: data(hub, variant("Book", at)), name: `${label} book ${p.name}` });
    if (p.kind.tag === "Venue") named.push({ key: data(hub, variant("VenueMark", at)), name: `${label} mark ${p.name}` });
  }
  named.push({ key: data(hub, variant("Flights")), name: `${label} flights` }, { key: data(hub, variant("Obligations")), name: `${label} obligations` });
  named.push({ key: data(stellar.usdc, variant("Balance", Address.fromString(hub).toScVal())), name: `${label} USDC balance` });
  return { named, st };
}

/** Every ledger entry the treasuries read that exists now, with the code of each contract. */
async function treasuryEntries(): Promise<(Named & { liveUntil: number })[]> {
  const d = loadDeployments();
  const live = await hubEntries(hubId(), "live");
  const venues = Object.values(d.venues ?? {}).map((v) => v.contractId);
  const named = [...live.named];
  if (d.agentGuard) named.push({ key: instance(d.agentGuard.contractId), name: "agent guard instance" });
  for (const c of [...venues, stellar.smartAccount.webauthnVerifier, ...(live.st.owner.startsWith("C") ? [live.st.owner] : [])]) named.push({ key: instance(c), name: `instance ${c.slice(0, 6)}…` });
  for (const v of venues) {
    named.push({ key: data(v, variant("Shares", Address.fromString(hubId()).toScVal())), name: `shares in ${v.slice(0, 6)}…` });
    named.push({ key: data(stellar.usdc, variant("Balance", Address.fromString(v).toScVal())), name: `USDC balance ${v.slice(0, 6)}…` });
  }
  if (d.desk) {
    const desk = d.desk.contractId;
    named.push({ key: instance(desk), name: "desk instance" });
    for (const [i, t] of [hubId(), ...(d.desk.examples ?? [])].entries()) {
      const at = Address.fromString(t).toScVal();
      const label = i ? `example ${i}` : "live";
      const { named: own, st } = i ? await hubEntries(t, label) : live;
      if (i) named.push(...own);
      named.push({ key: data(desk, variant("Nth", xdr.ScVal.scvU32(i))), name: `desk list ${i}` });
      for (const entry of ["Card", "Givers"]) named.push({ key: data(desk, variant(entry, at)), name: `${label} ${entry.toLowerCase()}` });
      for (const o of st.obligations) named.push({ key: data(desk, variant("Label", at, sv.u64(o.id))), name: `${label} label ${o.id}` });
    }
    // The paid bill was opened later, outside the first three positions
    // in the desk's list. Its receipt still reads the first payout's label.
    if (d.desk.bill) {
      const at = Address.fromString(d.desk.bill).toScVal();
      named.push(...(await hubEntries(d.desk.bill, "bill")).named);
      for (const entry of ["Card", "Givers"]) named.push({ key: data(desk, variant(entry, at)), name: `bill ${entry.toLowerCase()}` });
      named.push({ key: data(desk, variant("Label", at, sv.u64(1n))), name: "bill label 1" });
    }
  }

  // Keep the entries that exist, and add the code of every contract found.
  // (The RPC returns entries in the SDK's newer XDR classes, hence the loose types.)
  type Found = { key: { toXDR(): Uint8Array }; val: any; liveUntilLedgerSeq?: number };
  const found: Found[] = [];
  for (let i = 0; i < named.length; i += 100) found.push(...((await server.getLedgerEntries(...named.slice(i, i + 100).map((n) => n.key))).entries as unknown as Found[]));
  const until = new Map(found.map((e) => [Buffer.from(e.key.toXDR()).toString("base64"), e.liveUntilLedgerSeq ?? 0]));
  const alive = named.filter((n) => until.has(n.key.toXDR("base64"))).map((n) => ({ ...n, liveUntil: until.get(n.key.toXDR("base64"))! }));
  const hashes = new Set(found.map((e) => e.val?.contractData?.val?.instance?.executable?.wasmHash).filter(Boolean).map(String));
  const code = [...hashes].map((hash) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") })));
  if (code.length) {
    const entries = (await server.getLedgerEntries(...code)).entries as unknown as Found[];
    for (const e of entries) alive.push({ key: xdr.LedgerKey.fromXDR(Buffer.from(e.key.toXDR())), name: `code ${Buffer.from(e.key.toXDR()).toString("hex").slice(-8)}`, liveUntil: e.liveUntilLedgerSeq ?? 0 });
  }
  return alive;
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
 * One transaction may not read more than the network allows, nor cost more
 * than the account holds. When a batch is refused, extend each half apart;
 * when one entry is too costly to extend that far at once (the hub's code),
 * extend it halfway first. Extending is idempotent: an entry already alive
 * that long costs nothing.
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
