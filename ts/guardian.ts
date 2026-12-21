// The guardian (`npm run guardian -- <status|set [notice]|veto <id>|remove|drill|prove>`).
//
// Hub v3 can name a second key. With a guardian, every rule and perimeter
// change (spokes, venues, the mandate, ownership, re-arming a venue, the
// guardian itself) needs the owner and the guardian. Payouts stay the
// owner's alone, but must be approved `notice` seconds before they are due,
// and the guardian may veto any of them until it is paid. A stolen owner key
// can then neither change the rules nor pay itself before someone notices.
//
// On testnet the guardian is a plain Stellar key in .orrery/guardian.key (git
// ignored), on the same machine as the owner's passkey: that shows the
// mechanism, not the separation. In use it is someone else's device.

import { explorerTx, hubId, loadDeployments, recordEvidence } from "./config.ts";
import { usdc7 } from "./cctp.ts";
import { loadMandate } from "./deploy.ts";
import { approveObligation, enc, hubCall, setGuardian, state, veto, type HubState } from "./hub.ts";
import { ownerSigner } from "./passkey.ts";
import { ContractError, freshKey, keyAuth, localKey, refusedOnLedger, xdr, type Keypair, type Signers } from "./stellar.ts";

/** Ten minutes: long enough to notice a payout, short enough not to slow payroll. */
export const DEFAULT_NOTICE = 600n;

export const guardianKey = () => localKey("guardian");

/** The local guardian key, checked against the hub's guardian. */
export async function guardianKeyFor(address: string): Promise<Keypair> {
  const kp = await guardianKey();
  if (kp.publicKey() !== address) throw new Error(`the hub's guardian is ${address}; this machine holds ${kp.publicKey()}`);
  return kp;
}

/** Owner and current guardian, plus `extra` (a new guardian must accept). */
async function bothKeys(extra?: Keypair): Promise<Signers> {
  const s = await ownerSigner({ guardian: true });
  const signers: Signers = "source" in s ? { source: s.source, auth: [...s.auth] } : { source: s, auth: [] };
  if (extra && !signers.auth.some((a) => a.address === extra.publicKey())) signers.auth.push(keyAuth(extra));
  return signers;
}

async function status(st: HubState): Promise<void> {
  console.log(`guardian ${st.guardian ?? "none"}`);
  console.log(`notice   ${st.notice} s (a payout must be approved this far ahead of its due time)`);
  if (st.guardian) console.log("rule and perimeter changes need the owner and the guardian; the guardian may veto any payout");
}

async function set(notice: bigint): Promise<void> {
  const g = await guardianKey();
  const r = await setGuardian(await bothKeys(g), g.publicKey(), notice);
  console.log(`guardian ${g.publicKey()}, notice ${notice} s · ${explorerTx("stellar", r.hash)}`);
  recordEvidence("guardian", { at: new Date().toISOString(), guardian: g.publicKey(), notice: String(notice), setTx: r.hash });
}

async function remove(st: HubState): Promise<void> {
  const r = await setGuardian(await bothKeys(), undefined, st.notice);
  console.log(`guardian removed · ${explorerTx("stellar", r.hash)}`);
}

/**
 * The stolen-key drill, on chain: the owner's key approves a payout to a
 * stranger. It cannot be due before the notice runs out (109 in simulation),
 * so it is approved for later, and the guardian vetoes it first.
 */
async function drill(st: HubState): Promise<void> {
  if (!st.guardian) throw new Error("the hub has no guardian: npm run guardian -- set");
  const g = await guardianKeyFor(st.guardian);
  const thief = await freshKey();
  const owner = await ownerSigner();
  const payee = { tag: "Stellar" as const, address: thief.publicKey() };
  const amount = 1_000_000n;
  console.log(`a stranger, ${thief.publicKey()}, holds the owner's key and wants ${usdc7(amount)} USDC now`);
  try {
    await approveObligation(owner, payee, amount, 0n, st.now + 30n);
    throw new Error("a payout due in 30 s was accepted");
  } catch (err) {
    if (!(err instanceof ContractError) || err.code !== 109) throw err;
    console.log(`  due in 30 s: refused, 109 NoticeTooShort (the notice is ${st.notice} s)`);
  }
  const due = (await state()).now + st.notice + 60n;
  const a = await approveObligation(owner, payee, amount, 0n, due);
  const id = a.result as bigint;
  console.log(`  approved for ${st.notice + 60n} s from now as obligation #${id} · ${explorerTx("stellar", a.hash)}`);
  const v = await veto(g, id);
  console.log(`  the guardian vetoed it · ${explorerTx("stellar", v.hash)}`);
  const after = await state();
  if (after.obligations.some((o) => o.id === id)) throw new Error("the vetoed payout is still listed");
  console.log("  nothing was paid; the rules never changed");
  recordEvidence("guardianDrill", { at: new Date().toISOString(), thief: thief.publicKey(), obligation: String(id), approveTx: a.hash, vetoTx: v.hash, notice: String(st.notice) });
}

/**
 * Two keys, on the ledger: mandate.json applied with the passkey and the
 * guardian, then the same call with the guardian's signature left out, and
 * with the passkey's left out (sent by the old owner key). Both are refused.
 */
async function prove(st: HubState): Promise<void> {
  if (!st.guardian) throw new Error("the hub has no guardian: npm run guardian -- set");
  const m = loadMandate();
  const args = [enc.params(m.params), xdr.ScVal.scvVec(st.pockets.map((p) => enc.band(m.bandOf(p.name))))];
  const both = await bothKeys();
  const ok = await hubCall(both, "set_mandate", args);
  console.log(`mandate signed by the passkey and the guardian · ${explorerTx("stellar", ok.hash)}`);
  const lone = await refusedOnLedger(both, hubId(), "set_mandate", args, (a) => a !== st.guardian);
  console.log(`the passkey alone: refused on the ledger, ${lone.reason} · ${explorerTx("stellar", lone.hash)}`);
  const old = await refusedOnLedger(both, hubId(), "set_mandate", args, (a) => a !== st.owner);
  console.log(`the old owner key with the guardian, without the passkey: refused, ${old.reason} · ${explorerTx("stellar", old.hash)}`);
  const previous = (loadDeployments().evidence.passkey ?? {}) as Record<string, unknown>;
  recordEvidence("passkey", { ...previous, mandateTx: ok.hash, oneKeyRefusedTx: lone.hash, oldKeyRefusedTx: old.hash });
}

export async function guardian(args: string[]): Promise<void> {
  const st = await state();
  const cmd = args[0] ?? "status";
  if (cmd === "status") return status(st);
  if (cmd === "set") return set(args[1] ? BigInt(args[1]) : DEFAULT_NOTICE);
  if (cmd === "remove") return remove(st);
  if (cmd === "drill") return drill(st);
  if (cmd === "prove") return prove(st);
  if (cmd === "veto") {
    if (!st.guardian || !args[1]) throw new Error("usage: npm run guardian -- veto <obligation id>");
    const r = await veto(await guardianKeyFor(st.guardian), BigInt(args[1]));
    console.log(`vetoed obligation #${args[1]} · ${explorerTx("stellar", r.hash)}`);
    return;
  }
  throw new Error("usage: npm run guardian -- <status|set [notice seconds]|veto <id>|remove|drill|prove>");
}
