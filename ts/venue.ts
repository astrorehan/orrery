// The yield venue: its status, and a run that shows a payout ahead pulling
// money back out of it. On testnet the venue is the MOCK in
// contracts/venue-mock (a fixed APR paid from a reserve).
//
//   npm run venue                          status
//   npm run venue -- payout [usdc] [--record]
//
// `payout` needs the owner (this machine's passkey, or the owner key on a
// fresh hub): the owner approves a payout to a fresh account, due in ten
// minutes. The vault's band rises at once, and a stranger makes the best
// lawful move, which is a withdrawal from the venue (no fee, settled in the
// same transaction). At the due time anyone executes the payout.

import { Keypair } from "@stellar/stellar-sdk";
import { parseUsdc, plainUsdc } from "./cctp.ts";
import { explorerTx, hubId, loadDeployments, recordEvidence } from "./config.ts";
import { approveObligation, executeObligation, moveFunds, quoteMove, state, type HubState } from "./hub.ts";
import { bestMove, moveLabel } from "./laws.ts";
import { ownerSigner } from "./passkey.ts";
import { ensureUsdcTrust, events, friendbot, simulate, usdcBalance } from "./stellar.ts";

const say = (line = "") => console.log(line);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function venueOf(st: HubState) {
  const pocket = st.pockets.find((p) => p.kind.tag === "Venue");
  if (!pocket || pocket.kind.tag !== "Venue") throw new Error("this hub has no venue");
  return { pocket, id: pocket.kind.venue };
}

async function status(): Promise<number> {
  const st = await state();
  const { pocket, id } = venueOf(st);
  const rate = BigInt(await simulate<bigint>(id, "rate", []));
  const held = await usdcBalance(id);
  const apr = loadDeployments().venues?.[pocket.name]?.aprBps;
  say(`venue ${pocket.name} ${id} (MOCK${apr ? `, ${apr / 100}% a year` : ""})`);
  say(`  the hub's shares are worth ${plainUsdc(pocket.e)} USDC; band [${plainUsdc(pocket.lo_eff)}, ${plainUsdc(pocket.hi_eff)}]`);
  say(`  share rate ${(Number(rate) / 1e7).toFixed(7)} USDC; ${plainUsdc(held)} USDC in the contract, the rest of it is the reserve`);
  say(`  breaker ${pocket.impaired ? "open: deposits are refused (414), withdrawals still work" : "closed"}`);
  return 0;
}

async function payout(args: string[]): Promise<number> {
  const record = args.includes("--record");
  const amount = parseUsdc(args.find((a) => /^\d/.test(a)) ?? "3");
  let st = await state();
  const { pocket } = venueOf(st);
  say(`hub ${hubId()} · ${pocket.name} holds ${plainUsdc(pocket.e)} USDC · the vault counts ${plainUsdc(st.pockets[0].e)}`);

  const mover = Keypair.random();
  const payee = Keypair.random();
  await Promise.all([friendbot(mover.publicKey()), friendbot(payee.publicKey())]);
  await ensureUsdcTrust(payee);

  // Ten minutes ahead, or past the guardian's notice on a hub that has one.
  const lead = st.notice + 120n > 600n ? st.notice + 120n : 600n;
  say(`1. The owner approves a payout of ${plainUsdc(amount)} USDC to a fresh account, due in ${Number(lead) / 60} minutes.`);
  const due = st.now + lead;
  const ap = await approveObligation(await ownerSigner(), { tag: "Stellar", address: payee.publicKey() }, amount, 0n, due);
  const id = BigInt(ap.result as bigint);
  say(`   obligation #${id} · ${explorerTx("stellar", ap.hash)}`);
  st = await state();
  say(`   the vault's band is now [${plainUsdc(st.pockets[0].lo_eff)}, ${plainUsdc(st.pockets[0].hi_eff)}]; it counts ${plainUsdc(st.pockets[0].e)}`);

  say("2. A stranger makes the best lawful move.");
  const c = bestMove(st);
  if (!c) {
    say("   no lawful move: the vault already holds enough");
    return 1;
  }
  const from = st.pockets[c.from].name;
  const to = st.pockets[c.to].name;
  const q = await quoteMove(from, to, c.quote.amount);
  const mv = await moveFunds(mover, from, to, q.amount);
  if (!mv.result.accepted) {
    say(`   refused with ${mv.result.code}`);
    return 1;
  }
  say(`   ${plainUsdc(q.amount)} USDC ${from} → ${to}, fee ${plainUsdc(q.fee)}: ${moveLabel(st, c.from, c.to, mv.result.id)} · ${explorerTx("stellar", mv.hash)}`);

  say("3. At the due time, anyone executes the payout.");
  let payTx: string | undefined;
  for (;;) {
    st = await state();
    if (!st.obligations.some((o) => o.id === id)) break;
    if (st.now >= due) {
      try {
        payTx = (await executeObligation(mover, id)).hash;
        break;
      } catch {
        // Someone else executed it first, or the ledger is not there yet.
      }
    }
    await sleep(10_000);
  }
  if (!payTx) {
    const page = await events([hubId()], { startLedger: ap.ledger });
    payTx = page.events.find((e) => e.name === "paid" && BigInt(e.topics[0] as bigint) === id)?.txHash;
  }
  const got = await usdcBalance(payee.publicKey());
  say(`   paid: the payee holds ${plainUsdc(got)} USDC${payTx ? ` · ${explorerTx("stellar", payTx)}` : ""}`);
  const ok = got === amount && from === pocket.name && to === "vault";
  say(ok ? "The payout was covered from the venue, in one transaction, with no fee." : "Done, but the move did not come from the venue.");
  if (record) {
    recordEvidence("venue", {
      at: new Date().toISOString(),
      obligation: { id: id.toString(), amount: plainUsdc(amount), approveTx: ap.hash, payTx },
      move: { from, to, amount: plainUsdc(q.amount), fee: plainUsdc(q.fee), tx: mv.hash, mover: mover.publicKey() },
      payee: payee.publicKey(),
    });
    say("Recorded in deployments.json under evidence.venue.");
  }
  return ok ? 0 : 1;
}

export async function venue(args: string[]): Promise<number> {
  return args[0] === "payout" ? payout(args.slice(1)) : status();
}
