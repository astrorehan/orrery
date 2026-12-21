// Moving the treasury to a new hub (`npm run migrate -- <status|home|pay|execute>`).
//
// A hub is immutable, so a new version is a new contract with new spokes. The
// money crosses over under the old hub's own rules, with no special power:
//
//   home     The owner cancels the open payouts and, with the guardian, sets
//            every pocket's band to zero and the vault's to "any amount", so
//            no lawful move sends money out again. Then `evacuate`: moves
//            stop, the venues pay back, and every spoke is told to send its
//            landed money home. Run it again for money that was still in
//            flight.
//   pay      Once everything is home, the owner approves one payout of the
//            vault to the new hub. It waits out the notice in public, and the
//            guardian may veto it.
//   execute  Anyone pays it once it is due.
//
// Every command works on hubId(): the hub in deployments.json, or
// ORRERY_HUB. After the new hub is deployed, point ORRERY_HUB at the old one;
// `pay` sends to the hub in deployments.json.

import { explorerTx, hubId, loadDeployments, recordEvidence, saveDeployments } from "./config.ts";
import { usdc7 } from "./cctp.ts";
import { loadMandate } from "./deploy.ts";
import { approveObligation, cancelObligation, evacuate, executeObligation, setMandate, state, UNBOUNDED, VAULT, type HubState } from "./hub.ts";
import { ownerSigner } from "./passkey.ts";
import { localKey } from "./stellar.ts";

/**
 * What is still outside the vault: pockets holding money, and flights in the
 * air. A venue keeps earning, so a dust of interest below `min_move` stays.
 */
function outside(st: HubState): string[] {
  const left = st.pockets
    .filter((p) => p.index !== VAULT && p.e > 0n && !(p.kind.tag === "Venue" && p.e < st.params.min_move))
    .map((p) => `${p.name} ${usdc7(p.e)}`);
  return [...left, ...st.flights.map((f) => `flight #${f.id} ${usdc7(f.amount)}`)];
}

type Evidence = Record<string, unknown>;

/** A hub's own evidence: the current hub's, or a retired one's under `history`. */
function evidenceOn(hub: string, key: string): Evidence {
  const d = loadDeployments();
  if (d.hub?.contractId === hub) return (d.evidence[key] ?? {}) as Evidence;
  const old = (d.history ?? []).find((h) => (h as { hub?: { contractId?: string } }).hub?.contractId === hub) as { evidence?: Evidence } | undefined;
  return ((old?.evidence ?? {})[key] ?? {}) as Evidence;
}

/** Record a run on the hub it ran on, even after a newer hub took its place in deployments.json. */
function recordOn(hub: string, key: string, value: unknown): void {
  const d = loadDeployments();
  if (d.hub?.contractId === hub) return recordEvidence(key, value);
  const old = (d.history ?? []).find((h) => (h as { hub?: { contractId?: string } }).hub?.contractId === hub) as { evidence?: Evidence } | undefined;
  if (!old) throw new Error(`hub ${hub} is not in deployments.json`);
  (old.evidence ??= {})[key] = value;
  saveDeployments(d);
}

/** The vault's own money: its USDC less the tips movers may still claim. */
const spendable = (st: HubState) => st.vault_balance - st.tips_owed;

function status(st: HubState): void {
  const left = outside(st);
  console.log(`hub ${hubId()}: vault ${usdc7(spendable(st))} USDC spendable, tips owed ${usdc7(st.tips_owed)}`);
  console.log(left.length ? `still outside the vault: ${left.join(", ")}` : "everything is home");
  for (const o of st.obligations) console.log(`payout #${o.id}: ${usdc7(o.amount)} USDC due ${new Date(Number(o.due) * 1000).toISOString()}`);
}

async function home(st: HubState): Promise<void> {
  const owner = await ownerSigner();
  const prev = evidenceOn(hubId(), "retire");
  for (const o of st.obligations) {
    const r = await cancelObligation(owner, o.id);
    console.log(`cancelled payout #${o.id} · ${explorerTx("stellar", r.hash)}`);
  }
  const zero = st.pockets.every((p) => (p.index === VAULT ? p.band.hi === UNBOUNDED : p.band.hi === 0n));
  let mandateTx = prev.mandateTx as string | undefined;
  if (!zero) {
    const m = loadMandate();
    const bands = st.pockets.map((p) =>
      p.index === VAULT ? { ...m.vault, lo: 0n, hi: UNBOUNDED, floor: 0n } : { ...m.bandOf(p.name), lo: 0n, hi: 0n, floor: 0n },
    );
    const r = await setMandate(await ownerSigner({ guardian: true }), m.params, bands);
    mandateTx = r.hash;
    console.log(`every band is now zero, the vault's unbounded · ${explorerTx("stellar", r.hash)}`);
  }
  const e = await evacuate(owner);
  const ids = (e.result as bigint[]).map(String);
  console.log(`evacuated: moves frozen, venues emptied${ids.length ? `, recalls ${ids.map((i) => `#${i}`).join(", ")}` : ""} · ${explorerTx("stellar", e.hash)}`);
  const after = await state();
  const left = outside(after);
  // A spoke whose push had not landed holds money evacuate could not recall yet.
  const stuck = after.pockets.some((p) => p.index !== VAULT && p.kind.tag === "Spoke" && p.e > 0n);
  if (left.length) console.log(`still outside: ${left.join(", ")}. Once it has landed: ${stuck ? "run home again" : "npm run migrate -- pay"}.`);
  const evacuations = [...((prev.evacuations as unknown[]) ?? []), { tx: e.hash, recalls: ids }];
  recordOn(hubId(), "retire", { ...prev, at: prev.at ?? new Date().toISOString(), mandateTx, evacuations });
}

async function pay(st: HubState, to: string): Promise<void> {
  if (to === hubId()) throw new Error("set ORRERY_HUB to the old hub: it pays the hub in deployments.json");
  const left = outside(st);
  if (left.length) throw new Error(`not everything is home yet: ${left.join(", ")}`);
  const amount = spendable(st);
  const due = st.now + st.notice + 120n;
  const r = await approveObligation(await ownerSigner(), { tag: "Stellar", address: to }, amount, 0n, due);
  console.log(`payout #${r.result} of ${usdc7(amount)} USDC to ${to}, due ${new Date(Number(due) * 1000).toISOString()} · ${explorerTx("stellar", r.hash)}`);
  console.log(st.guardian ? `it waits ${st.notice} s in public; the guardian may veto it` : "the hub has no guardian");
  recordEvidence("migration", { from: hubId(), to, amount: String(amount), obligation: String(r.result), approveTx: r.hash, due: String(due) });
  recordOn(hubId(), "retire", { ...evidenceOn(hubId(), "retire"), to, payoutApproveTx: r.hash });
}

async function execute(st: HubState): Promise<void> {
  const d = loadDeployments();
  const to = d.hub?.contractId;
  const o = st.obligations.find((x) => x.payee.tag === "Stellar" && x.payee.address === to);
  if (!o) throw new Error(`no payout to ${to} is waiting`);
  const wait = Number(o.due - st.now);
  if (wait > 0) {
    console.log(`due in ${wait} s; waiting`);
    await new Promise((r) => setTimeout(r, (wait + 10) * 1000));
  }
  const r = await executeObligation(await localKey("keeper"), o.id);
  console.log(`paid ${usdc7(o.amount)} USDC to the new hub · ${explorerTx("stellar", r.hash)}`);
  const prev = (d.evidence.migration ?? {}) as Record<string, unknown>;
  recordEvidence("migration", { ...prev, executeTx: r.hash, paidAt: new Date().toISOString() });
  recordOn(hubId(), "retire", { ...evidenceOn(hubId(), "retire"), payoutTx: r.hash });
}

export async function migrate(args: string[]): Promise<void> {
  const st = await state();
  const cmd = args[0] ?? "status";
  if (cmd === "status") return status(st);
  if (cmd === "home") return home(st);
  if (cmd === "pay") return pay(st, args[1] ?? loadDeployments().hub!.contractId);
  if (cmd === "execute") return execute(st);
  throw new Error("usage: npm run migrate -- <status|home|pay [new hub]|execute>");
}
