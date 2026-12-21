// The breaker, live: what the treasury does when nobody relays a flight.
//
//   npm run drill -- outage [spoke] [--record]
//
// Stop every relayer first (on the project's server: systemctl --user stop
// orrery-agents), and set EVM_KEY_FILE. A fresh account makes a lawful push to
// the spoke (Arc by default: the fastest rail, a 5-minute SLA). Nobody relays
// it, so it misses its deadline: its money stops counting in D, anyone may
// open the breaker, and every move on that rail is refused with 408. Then the
// account relays the flight itself: it lands late, with no tip. The owner's
// passkey closes the breaker after the review.

import { Keypair } from "@stellar/stellar-sdk";
import { explorerTx, hubId, recordEvidence } from "./config.ts";
import { usdc7 } from "./cctp.ts";
import { evmAccount } from "./evm.ts";
import { describe, flagOverdue, hubCall, moveFunds, state, type HubState } from "./hub.ts";
import { bestMove } from "./laws.ts";
import { ownerSigner } from "./passkey.ts";
import { Relayer } from "./relayer.ts";
import { events, freshKey, latestLedger, sv } from "./stellar.ts";
import { payTheVault } from "./challenge.ts";

const say = (line = "") => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The hub's first event named `name` for flight `id`, from `startLedger`. */
async function find(name: string, id: bigint, startLedger: number) {
  let page = await events([hubId()], { startLedger });
  for (;;) {
    const hit = page.events.find((e) => e.name === name && BigInt((e.topics[0] as bigint) ?? -1n) === id);
    if (hit || page.events.length < 200) return hit;
    page = await events([hubId()], { cursor: page.cursor });
  }
}

async function outage(args: string[]): Promise<number> {
  const record = args.includes("--record");
  const spoke = args.find((a) => !a.startsWith("--")) ?? "arc";
  const evm = evmAccount();
  if (!evm) throw new Error("set EVM_KEY_FILE: the drill relays the late flight itself at the end");
  let st = await state();
  const to = st.pockets.findIndex((p) => p.name === spoke);
  if (to < 1 || st.pockets[to].kind.tag !== "Spoke") throw new Error(`${spoke} is not a spoke of this hub`);
  if (st.pockets[to].quarantined) throw new Error(`${spoke} is already quarantined`);
  if (st.flights.some((f) => f.from === to || f.to === to)) throw new Error(`a flight on ${spoke} is still open; run the drill when it has landed`);

  const mover: Keypair = await freshKey();
  say(`mover: a fresh account, ${mover.publicKey()}`);
  const evidence: Record<string, unknown> = { at: new Date().toISOString(), spoke, mover: mover.publicKey() };

  // 1. A lawful push to the spoke (paying the vault above its band first, if no move would help).
  const push = (s: HubState) => bestMove(s, (from, dest) => from === 0 && dest === to);
  let c = push(st);
  if (!c && (await payTheVault(mover, st))) {
    st = await state();
    c = push(st);
  }
  if (!c) throw new Error(`no lawful push to ${spoke} right now`);
  const start = await latestLedger();
  const mv = await moveFunds(mover, "vault", spoke, c.quote.amount);
  if (!mv.result.accepted) throw new Error(`the push was refused with ${describe(mv.result.code)}`);
  const id = mv.result.id;
  st = await state();
  const flight = st.flights.find((f) => f.id === id)!;
  say(`1. ${usdc7(c.quote.amount)} USDC vault → ${spoke} as flight #${id}, deadline in ${Number(flight.deadline - st.now)} s · ${explorerTx("stellar", mv.hash)}`);
  evidence.move = { id: id.toString(), amount: usdc7(c.quote.amount), tx: mv.hash, deadline: flight.deadline.toString() };

  // 2. Nobody relays it. Wait for the deadline.
  say(`2. Nobody relays it. Waiting for the deadline…`);
  const before = { d: st.d, e: st.pockets[to].e };
  for (;;) {
    await sleep(15_000);
    st = await state();
    if (!st.flights.some((f) => f.id === id)) throw new Error(`flight #${id} landed: a relayer is still running. Stop every relayer and run the drill again.`);
    if (st.now > flight.deadline) break;
  }
  say(`   deadline passed: ${spoke} counts ${usdc7(st.pockets[to].e)} USDC (was ${usdc7(before.e)}), D ${usdc7(before.d / 10_000n)} → ${usdc7(st.d / 10_000n)}: late money stops counting`);
  evidence.late = { counted: [usdc7(before.e), usdc7(st.pockets[to].e)], d: [usdc7(before.d / 10_000n), usdc7(st.d / 10_000n)] };

  // 3. Anyone may open the breaker.
  const flag = await flagOverdue(mover, id);
  say(`3. flag_overdue(#${id}) by the same stranger: ${spoke} quarantined · ${explorerTx("stellar", flag.hash)}`);
  evidence.flagTx = flag.hash;

  // 4. Every move on that rail is refused, on chain.
  st = await state();
  const probe = st.params.min_move * 2n;
  const refused = await moveFunds(mover, "vault", spoke, probe);
  say(`4. move_funds(vault → ${spoke}, ${usdc7(probe)}) → ${refused.result.accepted ? "ACCEPTED" : describe(refused.result.code)} · ${explorerTx("stellar", refused.hash)}`);
  evidence.refused = { code: refused.result.code, tx: refused.hash };

  // 5. The money is not lost: relaying it late lands it, with no tip.
  say(`5. Relaying flight #${id} now, late…`);
  let spokeTx: string | undefined;
  const relayer = new Relayer({
    stellarKey: mover, evm, log: (l) => say(`   ${l}`), stateFile: "",
    lookbackLedgers: Math.max(10, (await latestLedger()) - start + 10),
    delivered: (name, tx, flight) => { if (name === spoke && flight === id) spokeTx = tx; },
  });
  void relayer.start();
  let landed: Awaited<ReturnType<typeof find>>;
  try {
    for (let i = 0; i < 240 && !landed; i++) {
      await sleep(5000);
      landed = await find("landed", id, start);
    }
  } finally {
    relayer.stop();
  }
  if (!landed) throw new Error(`flight #${id} did not land within 20 minutes`);
  say(`   flight #${id} landed ${landed.data.on_time ? "on time" : "late"}, tip ${usdc7((landed.data.tip as bigint) ?? 0n, 4)} · ${explorerTx("stellar", landed.txHash)}`);
  evidence.landed = { tx: landed.txHash, onTime: Boolean(landed.data.on_time), spokeTx };

  // 6. The owner reviews and closes the breaker.
  const lift = await hubCall(await ownerSigner(), "unquarantine", [sv.sym(spoke)]);
  say(`6. The owner's passkey closes the breaker on ${spoke} · ${explorerTx("stellar", lift.hash)}`);
  evidence.liftTx = lift.hash;
  if (record) {
    recordEvidence("breakerDrill", evidence);
    say("Recorded in deployments.json under evidence.breakerDrill.");
  }
  return 0;
}

export async function drill(args: string[]): Promise<number> {
  if (args[0] === "outage") return outage(args.slice(1));
  console.log("usage: npm run drill -- outage [spoke] [--record]   (stop every relayer first)");
  return 1;
}
