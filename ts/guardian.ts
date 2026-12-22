// The guardian (`npm run guardian -- <command>`; `help` lists them).
//
// The hub can name a second key. With a guardian, every rule and perimeter
// change (spokes, venues, the mandate, ownership, re-arming a venue, the
// guardian itself) needs the owner and the guardian. Payouts stay the
// owner's alone, but must be approved `notice` seconds before they are due,
// and the guardian may veto any of them until it is paid. A stolen owner key
// can then neither change the rules nor pay itself before someone notices.
//
// Either key can be lost. One key alone may then propose a key change that
// waits out the recovery delay (hub v4): the owner may replace or drop a
// guardian, and the guardian cannot stop it; the guardian may name a new
// owner, and the owner may withdraw that. Both keys together act at once.
//
// On testnet the guardian is a plain Stellar key in .orrery/guardian.key (git
// ignored), on the same machine as the owner's passkey: that shows the
// mechanism, not the separation. In use it is someone else's device.

import fs from "node:fs";
import path from "node:path";
import { explorerTx, hubId, loadDeployments, recordEvidence, STATE_DIR } from "./config.ts";
import { usdc7 } from "./cctp.ts";
import { loadMandate } from "./deploy.ts";
import { applyProposal, approveObligation, describe, enc, hubCall, proposeGuardian, proposeOwner, setGuardian, state, veto, withdrawProposal, type HubState, type Proposal } from "./hub.ts";
import { ownerSigner } from "./passkey.ts";
import { ContractError, freshKey, keyAuth, localKey, refusedOnLedger, simulate, xdr, type Keypair, type Signers } from "./stellar.ts";

/** Ten minutes: long enough to notice a payout, short enough not to slow payroll. */
export const DEFAULT_NOTICE = 600n;
/** One hour, the least the hub accepts: short enough for a drill on testnet. A real treasury would wait days. */
export const DEFAULT_RECOVERY = 3600n;

export const guardianKey = () => localKey("guardian");
/** A guardian proposed by the owner alone, until the change applies. */
const nextGuardianKey = () => localKey("guardian-next");

/** The local key of the hub's guardian. A hub being retired may still have an earlier one, kept as guardian-retired-*.key. */
export async function guardianKeyFor(address: string): Promise<Keypair> {
  const kp = await guardianKey();
  if (kp.publicKey() === address) return kp;
  for (const name of fs.readdirSync(STATE_DIR)) {
    if (!/^guardian-retired-.*\.key$/.test(name)) continue;
    const old = await localKey(name.slice(0, -".key".length));
    if (old.publicKey() === address) return old;
  }
  throw new Error(`the hub's guardian is ${address}; this machine holds ${kp.publicKey()}`);
}

/** Owner and current guardian, plus `extra` (a new guardian must accept). */
async function bothKeys(extra?: Keypair): Promise<Signers> {
  const s = await ownerSigner({ guardian: true });
  const signers: Signers = "source" in s ? { source: s.source, auth: [...s.auth] } : { source: s, auth: [] };
  if (extra && !signers.auth.some((a) => a.address === extra.publicKey())) signers.auth.push(keyAuth(extra));
  return signers;
}

/** "in 59 min", "now". */
const until = (at: bigint, now: bigint) => (at <= now ? "now" : `in ${Math.ceil(Number(at - now) / 60)} min`);

async function status(st: HubState): Promise<void> {
  console.log(`guardian ${st.guardian ?? "none"}`);
  console.log(`notice   ${st.notice} s (a payout must be approved this far ahead of its due time)`);
  console.log(`recovery ${st.recovery} s (a key change asked for by one key alone waits this long)`);
  if (st.guardian) console.log("rule and perimeter changes need the owner and the guardian; the guardian may veto any payout");
  for (const p of st.proposals) {
    const what = p.change === "owner" ? `new owner ${p.key}` : p.key ? `new guardian ${p.key}` : "no guardian";
    console.log(`waiting: ${what}, applies ${until(p.at, st.now)} (npm run guardian -- apply ${p.change})`);
  }
}

async function set(notice: bigint, recovery: bigint): Promise<void> {
  const g = await guardianKey();
  const r = await setGuardian(await bothKeys(g), g.publicKey(), notice, recovery);
  console.log(`guardian ${g.publicKey()}, notice ${notice} s, recovery ${recovery} s · ${explorerTx("stellar", r.hash)}`);
  recordEvidence("guardian", { at: new Date().toISOString(), guardian: g.publicKey(), notice: String(notice), recovery: String(recovery), setTx: r.hash });
}

async function remove(st: HubState): Promise<void> {
  const r = await setGuardian(await bothKeys(), undefined, st.notice, st.recovery);
  console.log(`guardian removed · ${explorerTx("stellar", r.hash)}`);
}

/** The owner alone proposes a new guardian (a fresh local key, which signs). */
async function replace(st: HubState): Promise<{ hash: string; next: Keypair; at: bigint }> {
  if (!st.guardian) throw new Error("the hub has no guardian: npm run guardian -- set");
  const next = await nextGuardianKey();
  const owner = await ownerSigner();
  const signers: Signers = "source" in owner ? { source: owner.source, auth: [...owner.auth, keyAuth(next)] } : { source: owner, auth: [keyAuth(next)] };
  const r = await proposeGuardian(signers, next.publicKey());
  const at = r.result as bigint;
  console.log(`the owner alone proposed guardian ${next.publicKey()}; it applies ${until(at, (await state()).now)} · ${explorerTx("stellar", r.hash)}`);
  return { hash: r.hash, next, at };
}

/** The guardian alone proposes a new owner (`key`, which signs). */
async function nameOwner(st: HubState, key: Keypair): Promise<{ hash: string; at: bigint }> {
  if (!st.guardian) throw new Error("the hub has no guardian: npm run guardian -- set");
  const g = await guardianKeyFor(st.guardian);
  const r = await proposeOwner({ source: g, auth: [keyAuth(key)] }, key.publicKey());
  const at = r.result as bigint;
  console.log(`the guardian alone proposed owner ${key.publicKey()}; it applies ${until(at, (await state()).now)} · ${explorerTx("stellar", r.hash)}`);
  return { hash: r.hash, at };
}

async function withdraw(change: Proposal["change"]): Promise<string> {
  const r = await withdrawProposal(await ownerSigner(), change);
  console.log(`the owner withdrew the ${change} change · ${explorerTx("stellar", r.hash)}`);
  return r.hash;
}

/** What applying `change` now would return: the hub's refusal code, or 0 if it would go through. */
async function tryApply(change: Proposal["change"]): Promise<number> {
  try {
    const kp = await localKey("keeper");
    await simulate(hubId(), "apply_proposal", [xdr.ScVal.scvSymbol(change)], kp.publicKey());
    return 0;
  } catch (err) {
    if (err instanceof ContractError) return err.code;
    throw err;
  }
}

/** Anyone applies a key change whose delay has passed; a replaced local guardian key is retired. */
async function apply(change: Proposal["change"]): Promise<string> {
  const before = await state();
  const p = before.proposals.find((x) => x.change === change);
  if (!p) throw new Error(`no ${change} change is waiting`);
  const r = await applyProposal(await localKey("keeper"), change);
  console.log(`applied the ${change} change · ${explorerTx("stellar", r.hash)}`);
  if (change === "guardian") retireGuardianKey(p.key);
  return r.hash;
}

/** After a guardian change: guardian.key is retired, and guardian-next.key becomes guardian.key if it is the new one. */
function retireGuardianKey(newGuardian: string | undefined): void {
  const file = (name: string) => path.join(STATE_DIR, `${name}.key`);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  if (fs.existsSync(file("guardian"))) fs.renameSync(file("guardian"), file(`guardian-retired-${stamp}`));
  if (newGuardian && fs.existsSync(file("guardian-next"))) fs.renameSync(file("guardian-next"), file("guardian"));
  console.log(`  local keys: the old guardian key is retired${newGuardian ? "; guardian-next is now the guardian" : ""}`);
}

/**
 * The recovery drill, on chain. First the guardian alone tries to take the
 * hub: it proposes a new owner, applying it at once is refused (112), and
 * the owner withdraws it. Then the guardian is "lost": the owner alone
 * proposes a fresh guardian, applying it early is refused (112), and after
 * the recovery delay anyone applies it.
 */
async function recoveryDrill(st: HubState): Promise<void> {
  if (!st.guardian) throw new Error("the hub has no guardian: npm run guardian -- set");
  if (st.proposals.length) throw new Error("a key change is already waiting: npm run guardian -- status");
  console.log(`recovery delay ${st.recovery} s, payout notice ${st.notice} s`);

  console.log("1. A guardian alone cannot take the hub");
  const stranger = await freshKey();
  const takeover = await nameOwner(st, stranger);
  const early1 = await tryApply("owner");
  console.log(`  applying it now: refused, ${describe(early1)}`);
  if (early1 !== 112) throw new Error(`expected 112 TooEarly, got ${early1}`);
  const withdrawTx = await withdraw("owner");

  console.log("2. A lost guardian does not lock the treasury");
  const oldGuardian = st.guardian;
  const repl = await replace(await state());
  const early2 = await tryApply("guardian");
  console.log(`  applying it now: refused, ${describe(early2)}`);
  if (early2 !== 112) throw new Error(`expected 112 TooEarly, got ${early2}`);
  recordEvidence("recoveryDrill", {
    at: new Date().toISOString(), recovery: String(st.recovery),
    takeover: { newOwner: stranger.publicKey(), proposeTx: takeover.hash, tooEarly: early1, withdrawTx },
    replace: { oldGuardian, newGuardian: repl.next.publicKey(), proposeTx: repl.hash, tooEarly: early2, appliesAt: String(repl.at) },
  });
  const started = Date.now();
  console.log(`  waiting for ${new Date(Number(repl.at) * 1000).toISOString()} (the ledger's clock)...`);
  for (;;) {
    const now = (await state()).now;
    if (now >= repl.at) break;
    await new Promise((r) => setTimeout(r, Math.min(60_000, Math.max(5_000, Number(repl.at - now) * 1000))));
  }
  const applyTx = await apply("guardian");
  const after = await state();
  if (after.guardian !== repl.next.publicKey()) throw new Error(`the guardian is ${after.guardian}, not ${repl.next.publicKey()}`);
  console.log(`  the guardian is now ${after.guardian}, after ${Math.round((Date.now() - started) / 60_000)} min; nothing else changed`);
  const prev = (loadDeployments().evidence.recoveryDrill ?? {}) as Record<string, Record<string, unknown>>;
  recordEvidence("recoveryDrill", { ...prev, replace: { ...prev.replace, applyTx, appliedAt: new Date().toISOString() } });
  recordEvidence("guardian", { ...((loadDeployments().evidence.guardian ?? {}) as Record<string, unknown>), guardian: after.guardian, replacedTx: applyTx });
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

const USAGE = `usage: npm run guardian -- <command>
  status                      the guardian, the notice, the recovery delay, waiting key changes
  set [notice] [recovery]     name .orrery/guardian.key (both keys; seconds, default ${DEFAULT_NOTICE} and ${DEFAULT_RECOVERY})
  remove                      drop the guardian (both keys)
  veto <id>                   the guardian strikes a payout
  replace                     the owner alone proposes a fresh guardian (applies after the recovery delay)
  withdraw <owner|guardian>   the owner strikes a waiting key change
  apply <owner|guardian>      anyone applies a key change whose delay has passed
  drill                       stolen owner key: a payout to a stranger, vetoed
  recovery-drill              a guardian cannot take the hub; a lost guardian is replaced after the delay
  prove                       one key alone cannot change the rules (refusals on the ledger)`;

const change = (arg: string | undefined): Proposal["change"] => {
  if (arg === "owner" || arg === "guardian") return arg;
  throw new Error(USAGE);
};

export async function guardian(args: string[]): Promise<void> {
  const st = await state();
  const cmd = args[0] ?? "status";
  if (cmd === "status") return status(st);
  if (cmd === "set") return set(args[1] ? BigInt(args[1]) : DEFAULT_NOTICE, args[2] ? BigInt(args[2]) : DEFAULT_RECOVERY);
  if (cmd === "remove") return remove(st);
  if (cmd === "drill") return drill(st);
  if (cmd === "recovery-drill") return recoveryDrill(st);
  if (cmd === "prove") return prove(st);
  if (cmd === "replace") return void (await replace(st));
  if (cmd === "withdraw") return void (await withdraw(change(args[1])));
  if (cmd === "apply") return void (await apply(change(args[1])));
  if (cmd === "veto") {
    if (!st.guardian || !args[1]) throw new Error("usage: npm run guardian -- veto <obligation id>");
    const r = await veto(await guardianKeyFor(st.guardian), BigInt(args[1]));
    console.log(`vetoed obligation #${args[1]} · ${explorerTx("stellar", r.hash)}`);
    return;
  }
  throw new Error(USAGE);
}
