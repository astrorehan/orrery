// The owner's end-to-end cycle on testnet: push, recall and a cross-chain
// payout, every step on chain, with the transaction hashes written to
// deployments.json (evidence.e2e). Needs the owner key (stellar CLI identity
// `dev` or STELLAR_SECRET) and EVM_KEY_FILE for relaying on the spoke chain.
//
//   1. push        the vault is above its band, so a mover sends the surplus to Arc
//   2. obligation  the owner approves a payout to an address on Base Sepolia
//   3. recall      the payout raises the vault's band; a mover pulls money home from Arc
//   4. payout      at the due time anyone executes it; Circle mints on Base

import { Keypair } from "@stellar/stellar-sdk";
import { deployedSpokes, explorerTx, hubId, recordEvidence, stellar, evmChain } from "./config.ts";
import { evmTo32, usdc7 } from "./cctp.ts";
import { evmAccount, publicClient, usdcBalance6 } from "./evm.ts";
import { U, approveObligation, executeObligation, moveFunds, state, type HubState } from "./hub.ts";
import { attested, waitAttested } from "./iris.ts";
import { ownerSigner } from "./passkey.ts";
import { bestMove } from "./laws.ts";
import { Relayer } from "./relayer.ts";
import { buyUsdc, events, invoke, latestLedger, localKey, ownerKey, sv, usdcBalance } from "./stellar.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s = "") => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);

/** Wait for a hub event matching `pred`, from `startLedger`. */
async function waitEvent(pred: (name: string, topics: unknown[], data: Record<string, unknown>) => boolean, startLedger: number, timeoutS: number) {
  const hub = hubId();
  let cursor: string | undefined;
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutS * 1000) {
    const page = await events([hub], cursor ? { cursor } : { startLedger });
    cursor = page.cursor;
    const e = page.events.find((x) => pred(x.name, x.topics, x.data));
    if (e) return e;
    await sleep(3000);
  }
  throw new Error(`timed out after ${timeoutS} s`);
}

async function ownerFunds(owner: Keypair, amount: bigint): Promise<string> {
  const have = await usdcBalance(owner.publicKey());
  if (have < amount) {
    const buy = (Number(amount - have) / 1e7 + 0.5).toFixed(2);
    const b = await buyUsdc(owner, buy, "2000");
    say(`owner bought ${buy} USDC on the testnet DEX · ${explorerTx("stellar", b.hash)}`);
  }
  const r = await invoke(owner, stellar.usdc, "transfer", [sv.address(owner.publicKey()), sv.address(hubId()), sv.i128(amount)]);
  return r.hash;
}

/** Move the best lawful move and wait until it lands. Returns the stage txs. */
async function moveAndLand(mover: Keypair, relayer: Relayer, label: string, want: (st: HubState, from: number, to: number) => boolean) {
  const st = await state();
  // The best move of the kind this step shows (a venue may offer a better one).
  const c = bestMove(st, (from, to) => want(st, from, to));
  if (!c) throw new Error(`${label}: expected a lawful move, the planner found none`);
  const from = st.pockets[c.from].name;
  const to = st.pockets[c.to].name;
  const start = await latestLedger();
  const r = await moveFunds(mover, from, to, c.quote.amount);
  if (!r.result.accepted) throw new Error(`${label}: refused with ${r.result.code}`);
  const id = r.result.id;
  say(`${label}: ${usdc7(c.quote.amount)} USDC ${from} → ${to} accepted as flight #${id} · ${explorerTx("stellar", r.hash)}`);
  const landed = await waitEvent((n, t) => n === "landed" && BigInt(t[0] as bigint) === id, start, 1200);
  say(`${label}: flight #${id} landed in ${landed.data.pocket} (${landed.data.on_time ? "on time" : "late"}) · ${explorerTx("stellar", landed.txHash)}`);
  const leg1 = relayer.delivered.get(r.hash) ?? [];
  return { id: id.toString(), move: r.hash, relayed: leg1, landed: landed.txHash };
}

export async function e2e(_args: string[]): Promise<void> {
  const owner = ownerKey();
  const evm = evmAccount();
  if (!evm) throw new Error("set EVM_KEY_FILE: the e2e cycle relays on the spoke chain itself");
  const arc = deployedSpokes().find((s) => s.name === "arc");
  if (!arc) throw new Error("deploy the arc spoke first: npm run deploy -- arc");
  const mover = await localKey("e2e-mover");
  const relayerKey = await localKey("e2e-relayer");
  const relayer = new Relayer({ stellarKey: relayerKey, evm, log: (l) => say(l), stateFile: "", lookbackLedgers: 10 });
  void relayer.start();
  const evidence: Record<string, unknown> = { at: new Date().toISOString(), hub: hubId(), arc: arc.address };

  try {
    // 1. Push: make sure the vault is above its band, then let a mover send the surplus.
    let st = await state();
    const v = st.pockets[0];
    const want = v.hi_eff + 2n * U - v.e;
    if (want > 0n) {
      const tx = await ownerFunds(owner, want);
      say(`owner paid ${usdc7(want)} USDC into the vault, now above its band · ${explorerTx("stellar", tx)}`);
      evidence.fund = tx;
    }
    const push = await moveAndLand(mover, relayer, "push", (s, from, to) => from === 0 && s.pockets[to].name === "arc");
    // The arc completion tx is the delivery of the push; its receipt went back in another tx.
    const complete = push.relayed[0];
    evidence.push = { ...push, complete, receipt: complete ? relayer.delivered.get(complete) : undefined };

    // Samples for the challenge's replay attacks: a push to Arc and a receipt from Arc.
    const pushMsg = (await waitAttested(27, push.move))[0];
    const receiptMsg = complete ? (await attested(26, complete))?.[0] : undefined;
    recordEvidence("samples", {
      push: { tx: push.move, message: pushMsg.message, attestation: pushMsg.attestation },
      receipt: receiptMsg ? { tx: complete, message: receiptMsg.message, attestation: receiptMsg.attestation } : undefined,
    });

    // 2. Obligation: a payout to our EVM address on Base Sepolia, large enough
    //    to lift the vault's band above its balance, due after Arc's SLA.
    st = await state();
    const vault = st.pockets[0];
    const base = evmChain("base");
    const maxFee = 1_000_000n; // 0.1 USDC; Iris quotes about 0.052 for forwarding 27 → 6
    const amount = ((vault.e - vault.band.lo + 15n * (U / 10n) - maxFee) / 10n) * 10n;
    const due = st.now + BigInt(arc.chain.slaSecs) + 120n;
    const payee = { tag: "Cctp" as const, to: { domain: base.domain, address: Buffer.from(evmTo32(evm.address).slice(2), "hex") } };
    const ap = await approveObligation(await ownerSigner(), payee, amount, maxFee, due);
    const obligationId = BigInt(ap.result as bigint);
    say(`obligation #${obligationId}: ${usdc7(amount)} USDC to ${evm.address} on Base Sepolia, due in ${Number(due - st.now)} s · ${explorerTx("stellar", ap.hash)}`);
    st = await state();
    say(`the vault's band moved up by ${usdc7(st.pockets[0].owed)}: it is now ${usdc7(st.pockets[0].lo_eff - st.pockets[0].e)} short, so a recall is lawful`);

    // 3. Recall from Arc into the vault.
    const recall = await moveAndLand(mover, relayer, "recall", (s, from, to) => to === 0 && s.pockets[from].name === "arc");
    const command = recall.relayed[0];
    evidence.recall = { ...recall, command, settle: command ? relayer.delivered.get(command) : undefined };

    // 4. Payout at the due time, then watch Circle mint on Base.
    const before6 = await usdcBalance6(base, evm.address);
    for (;;) {
      st = await state();
      if (st.now >= due) break;
      await sleep(5000);
    }
    const pay = await executeObligation(mover, obligationId);
    say(`payout #${obligationId} executed by a non-owner at the due time · ${explorerTx("stellar", pay.hash)}`);
    let minted = false;
    for (let i = 0; i < 120 && !minted; i++) {
      await sleep(5000);
      minted = (await usdcBalance6(base, evm.address)) >= before6 + amount / 10n;
    }
    const iris = await attested(27, pay.hash).catch(() => undefined);
    const mintTx = iris?.[0]?.forwardTxHash;
    say(
      minted
        ? `Circle minted ${usdc7(amount)} USDC on Base Sepolia to ${evm.address} (Forwarding Service, no relayer)${mintTx ? ` · ${base.explorer}/tx/${mintTx}` : ""}`
        : "payout not seen on Base Sepolia yet",
    );
    evidence.obligation = { id: obligationId.toString(), approve: ap.hash, execute: pay.hash, mintedOnBase: minted, baseMintTx: mintTx, irisNonce: iris?.[0]?.eventNonce };
    recordEvidence("e2e", evidence);
    say("e2e cycle complete; evidence written to deployments.json");
    void publicClient;
  } finally {
    relayer.stop();
  }
}
