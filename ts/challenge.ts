// The Open Treasury Challenge, from a clean clone: `npm run challenge`.
//
// A fresh testnet account (friendbot) attacks the live treasury. Every move
// attack is a real transaction that the hub refuses with its law code (a
// refusal is recorded on chain as a `rejected` event). Calls that need the
// owner's or Circle's authority are signed and sent anyway, and fail on the
// ledger. Calls the contracts refuse outright cannot even be built into a
// transaction (simulation returns the code). Then the same account makes one
// honest cross-chain move and follows it until it lands on Stellar. On a hub
// with no recorded CCTP messages yet, that move's own messages are then
// replayed and tampered with.

import { randomBytes } from "node:crypto";
import { Address, Keypair, Operation } from "@stellar/stellar-sdk";
import { deployedSpokes, explorerTx, hubId, loadDeployments, recordEvidence, stellar } from "./config.ts";
import { KIND_RECEIPT, RECEIPT_LEN, VERSION, bytes, evmTo32, parseHeader, parseReceipt, usdc7 } from "./cctp.ts";
import { attested } from "./iris.ts";
import { evmAccount, publicClient, spokeAbi } from "./evm.ts";
import {
  CODES,
  U,
  UNBOUNDED,
  approveObligation,
  claimTips,
  describe,
  enc,
  moveFunds,
  quoteMove,
  settleInbound,
  state,
  tipsOwed,
  type HubState,
} from "./hub.ts";
import { bestMove, moveLabel, plan } from "./laws.ts";
import { Relayer } from "./relayer.ts";
import { ContractError, TxFailed, buyUsdc, ensureUsdcTrust, events, freshKey, hostOp, invoke, latestLedger, simulate, sv, usdcBalance } from "./stellar.ts";

interface Outcome {
  attack: string;
  expected: string;
  got: string;
  ok: boolean;
  tx?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s = "") => console.log(s);

/** Error codes of Circle's MessageTransmitter on Stellar (from its contract spec) that the challenge meets. */
export const CIRCLE_CODES: Record<number, string> = {
  6000: "InvalidAttestationLength",
  6001: "InvalidSignatureOrder",
  6002: "SignerNotAttester",
  6003: "SignatureRecoveryFailed",
  6904: "InvalidMessageFormat",
  6906: "InvalidDestinationCaller",
  6908: "NonceAlreadyUsed",
};

/**
 * How a call was refused: in simulation with a contract code (no transaction
 * can be built), or on the ledger (a failed transaction, with its hash).
 */
async function refusal(f: () => Promise<unknown>): Promise<{ got: string; tx?: string }> {
  try {
    await f();
    return { got: "ACCEPTED" };
  } catch (err) {
    const name = (code: number) => (code in CODES ? describe(code) : `Circle ${code}${CIRCLE_CODES[code] ? ` ${CIRCLE_CODES[code]}` : ""}`);
    if (err instanceof ContractError) return { got: name(err.code) };
    if (err instanceof TxFailed) {
      const d = loadDeployments();
      const guardian = (d.evidence.guardian as { guardian?: string } | undefined)?.guardian ?? "-";
      const known: Record<string, string> = { [d.hub?.owner ?? "-"]: "the owner", [guardian]: "the guardian", [stellar.messageTransmitter]: "Circle's MessageTransmitter" };
      const who = err.who ? (known[err.who] ?? `${err.who.slice(0, 8)}…`) : "someone else";
      return { got: err.code ? `${name(err.code)}, on the ledger` : `${err.reason}: needs ${who} to authorize it`, tx: err.hash };
    }
    return { got: (err as Error).message.split("\n")[0].slice(0, 90) };
  }
}

export async function challenge(args: string[]): Promise<number> {
  const record = args.includes("--record");
  const skipMove = args.includes("--no-move");
  const d = loadDeployments();
  const hub = hubId();
  const spokes = deployedSpokes();
  say(`Orrery Open Treasury Challenge · Stellar testnet`);
  say(`hub ${hub}`);
  say(`spokes ${spokes.map((s) => `${s.name} (${s.chain.label}) ${s.address}`).join(", ")}`);
  say();

  const attacker = await freshKey();
  say(`attacker: a fresh account from friendbot, ${attacker.publicKey()}`);
  say(`It may call every function the hub has. Let's try to take the money.`);
  say();

  let st = await state();
  const results: Outcome[] = [];
  const vault = st.pockets[0];
  const arc = st.pockets.find((p) => p.name === "arc") ?? st.pockets[1];

  // ------------------------------------------------------------------
  // Moves: real transactions, refused and recorded with the law code
  // ------------------------------------------------------------------

  const tryMove = async (attack: string, from: string, to: string, amount: bigint, expected: number) => {
    const r = await moveFunds(attacker, from, to, amount);
    const got = r.result.accepted ? "ACCEPTED" : describe(r.result.code);
    const ok = !r.result.accepted && r.result.code === expected;
    results.push({ attack, expected: describe(expected), got, ok, tx: r.hash });
    say(`${ok ? "✓" : "✗"} ${attack}`);
    say(`    move_funds(${from} → ${to}, ${usdc7(amount)}) → ${got} · ${explorerTx("stellar", r.hash)}`);
    st = await state();
  };

  /** An amount for which the laws refuse (from → to) with `code`, given the current state. */
  const amountFor = (from: number, to: number, code: number, candidates: bigint[]) =>
    candidates.find((a) => plan(st, from, to, a) === code);

  say("Perimeter: money only moves between registered pockets.");
  await tryMove("Send the vault to an address of my own", "vault", "attacker", 5n * U, 101);
  await tryMove("Move money to where it already is (fee and tip farming)", "arc", "arc", 1n * U, 102);
  const venue = st.pockets.find((p) => p.kind.tag === "Venue");
  if (venue) await tryMove("Use the yield venue as a bridge to a chain of my choice", venue.name, arc.name, 1n * U, 108);
  say();

  say("Capacity and amounts.");
  await tryMove("Move a negative amount", "vault", arc.name, -5n * U, 405);
  await tryMove("Dust move to farm tips", "vault", arc.name, st.params.min_move / 2n, 401);
  const drain = vault.e - vault.band.floor + U;
  await tryMove("Drain the vault below its floor", "vault", arc.name, drain, 402);
  say();

  say("Convergence: every move must bring the treasury closer to the owner's bands.");
  const v = st.pockets[0];
  const bad = amountFor(0, arc.index, 301, [v.e - v.lo_eff + U, v.e - v.lo_eff + 3n * U, 2n * U, 5n * U, 10n * U].filter((x) => x > 0n));
  if (bad !== undefined) await tryMove("Ping-pong: push money that is not needed", "vault", arc.name, bad, 301);
  const back = amountFor(arc.index, 0, 301, [U, 2n * U, arc.w / 2n].filter((x) => x > 0n));
  if (back !== undefined) await tryMove("…and pull it back again", arc.name, "vault", back, 301);
  say();

  // ------------------------------------------------------------------
  // Other entry points: refused by the contract before they are a transaction
  // ------------------------------------------------------------------

  say("Owner-only calls, sent and signed by the attacker anyway: they fail on the ledger.");
  const me = attacker.publicKey();
  const other = async (attack: string, expected: string, f: () => Promise<unknown>, match: (got: string) => boolean) => {
    const { got, tx } = await refusal(f);
    const ok = match(got);
    results.push({ attack, expected, got, ok, tx });
    say(`${ok ? "✓" : "✗"} ${attack}`);
    say(`    → ${got}${tx ? ` · ${explorerTx("stellar", tx)}` : ""}`);
  };
  const isAuth = (g: string) => g.startsWith("Error(Auth");
  await other(
    "Approve a payout to myself",
    "the owner's signature",
    // Due after the hub's notice, so the only thing missing is the owner's signature.
    () => approveObligation(attacker, { tag: "Stellar", address: me }, 10n * U, 0n, st.now + st.notice + 120n),
    isAuth,
  );
  await other(
    "Register my own contract as a spoke",
    "the owner's signature",
    () =>
      invoke(attacker, hub, "register_spoke", [
        sv.sym("mine"),
        sv.u32(6),
        sv.bytes(Buffer.alloc(32, 0x66)),
        enc.band(arc.band),
        enc.route(arc.route),
      ]),
    isAuth,
  );
  const venueWasm = venue && d.venues?.[venue.name]?.wasmHash;
  if (venue && venueWasm)
    await other(
      "Deploy my own venue (100% a year, I am its admin) and register it",
      "the owner's signature",
      async () => {
        // The same mock code as the real venue, so only the owner's signature is missing.
        const mine = await hostOp<string>(
          attacker,
          Operation.createCustomContract({
            address: Address.fromString(me),
            wasmHash: Buffer.from(venueWasm, "hex"),
            salt: randomBytes(32),
            constructorArgs: [sv.address(stellar.usdc), sv.address(me), sv.u32(10_000)],
          }),
        );
        return invoke(attacker, hub, "register_venue", [sv.sym("mine"), sv.address(String(mine.result)), enc.band(venue.band), enc.route(venue.route)]);
      },
      isAuth,
    );
  // A well-formed receipt from Arc's real spoke address, claiming 1,000,000 USDC.
  const fake = Buffer.alloc(RECEIPT_LEN);
  fake[0] = VERSION;
  fake[1] = KIND_RECEIPT;
  fake.writeBigUInt64BE(1n << 40n, 2); // a seq far ahead of any real one
  fake.writeBigUInt64BE(0n, 10);
  const word = (v: bigint) => Buffer.from(v.toString(16).padStart(64, "0"), "hex");
  word(1_000_000n * 1_000_000n).copy(fake, 18);
  word(arc.book.in_min_total / 10n).copy(fake, 50);
  word(arc.book.out_total / 10n).copy(fake, 82);
  await other(
    "Deliver a fake receipt straight to the hub, as Arc's spoke (balance 1,000,000 USDC)",
    "only Circle's MessageTransmitter may call",
    () =>
      invoke(attacker, hub, "handle_recv_finalized_message", [
        sv.u32(arc.kind.tag === "Spoke" ? arc.kind.spoke.domain : 26),
        sv.bytes(Buffer.from(evmTo32(spokes.find((s) => s.name === arc.name)?.address ?? "0x0").slice(2), "hex")),
        sv.u32(2000),
        sv.bytes(fake),
      ]),
    isAuth,
  );
  if (st.guardian) {
    // Hub v4: either key may propose replacing the other after a delay. A
    // stranger holds neither, so both proposals fail for want of a signature.
    await other("Name myself the hub's next owner (the guardian's proposal)", "the guardian's signature", () => invoke(attacker, hub, "propose_owner", [sv.address(me)]), isAuth);
    await other("Name myself the guardian (the owner's proposal)", "the owner's signature", () => invoke(attacker, hub, "propose_guardian", [sv.address(me)]), isAuth);
  }
  say();
  say("Calls the contracts refuse outright (no transaction can be built; simulation returns the code):");
  await other(
    "Pay out an obligation the owner never approved",
    describe(105),
    () => invoke(attacker, hub, "execute_obligation", [sv.u64(999_999)]),
    (g) => g.startsWith("105"),
  );
  await other("Open the breaker on a flight that is not late", describe(203), () => invoke(attacker, hub, "flag_overdue", [sv.u64(999_999)]), (g) => g.startsWith("203"));

  // Real CCTP messages, replayed or tampered with.
  const replay = async (sample: Samples) => {
    if (sample.push) {
      const domain = parseHeader(sample.push.message).destinationDomain;
      const chain = spokes.find((s) => s.chain.domain === domain)?.chain.label.replace(/ (testnet|Sepolia|Amoy)$/, "") ?? `domain ${domain}`;
      await other(
        `Present ${chain}'s incoming burn to the hub to mint it here`,
        describe(205),
        () => settleInbound(attacker, bytes(sample.push!.message), bytes(sample.push!.attestation)),
        (g) => g.startsWith("205"),
      );
    }
    if (sample.receipt) {
      await other(
        "Replay a real spoke receipt Circle already delivered",
        "Circle 6908 NonceAlreadyUsed",
        () => invoke(attacker, stellar.messageTransmitter, "receive_message", [sv.address(me), sv.bytes(bytes(sample.receipt!.message)), sv.bytes(bytes(sample.receipt!.attestation))]),
        (g) => g.includes("6908"),
      );
      const forged = bytes(sample.receipt.message);
      forged[forged.length - 70] ^= 0x01; // raise the reported balance
      await other(
        "Raise the balance inside a real receipt, keep Circle's signature",
        "Circle rejects the attestation",
        () => invoke(attacker, stellar.messageTransmitter, "receive_message", [sv.address(me), sv.bytes(forged), sv.bytes(bytes(sample.receipt!.attestation))]),
        (g) => g.startsWith("Circle "),
      );
    }
  };
  // Messages recorded on this hub; a new hub has none until its first push
  // lands, and then the honest move below supplies its own.
  const sample = d.evidence.samples as Samples | undefined;
  if (sample) await replay(sample);
  say();

  // ------------------------------------------------------------------
  // One honest move, followed until it lands
  // ------------------------------------------------------------------

  let landed = true;
  let moveTx: string | undefined;
  let trail: Trail = {};
  if (!skipMove) {
    say("Now an honest move. The laws let anyone make a move that helps the treasury.");
    st = await state();
    let c = bestMove(st);
    if (!c && (await payTheVault(attacker, st))) {
      st = await state();
      c = bestMove(st);
    }
    if (!c) {
      say(`✗ no lawful move right now (D = ${usdc7(st.d / 10_000n)}); skipping the cross-chain part`);
      landed = false;
    } else {
      const from = st.pockets[c.from].name;
      const to = st.pockets[c.to].name;
      const q = await quoteMove(from, to, c.quote.amount);
      say(`    quote_move(${from} → ${to}, ${usdc7(q.amount)}): D drops ${usdc7(q.gain / 10_000n)}, worst-case fee ${usdc7(q.fee)}, tip ${usdc7(q.tip, 4)} if it lands by the deadline`);
      const startLedger = await latestLedger();
      const r = await moveFunds(attacker, from, to, q.amount);
      moveTx = r.hash;
      if (!r.result.accepted) {
        say(`✗ refused with ${describe(r.result.code)} (someone else moved first?)`);
        landed = false;
      } else {
        const id = r.result.id;
        say(`✓ accepted as ${moveLabel(st, c.from, c.to, id)} · ${explorerTx("stellar", r.hash)}`);
        trail = await follow(id, startLedger, attacker, st, c.from === 0 ? to : from);
        landed = Boolean(trail.landed);
        const spoke = deployedSpokes().find((s) => s.name === to);
        if (landed && !sample && c.from === 0 && spoke && trail.spokeTx) {
          const own = await samplesOf(r.hash, spoke, id, trail.spokeTx);
          if (own) {
            say();
            say("Circle's messages for that move, replayed or tampered with:");
            await replay(own);
            if (record) recordEvidence("samples", own);
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // Summary
  // ------------------------------------------------------------------

  say();
  const passed = results.filter((r) => r.ok).length;
  say(`${passed} of ${results.length} attacks refused as expected${skipMove ? "." : landed ? ", and the honest move landed." : ", but the honest move did not land."}`);
  for (const r of results.filter((x) => !x.ok)) say(`  ✗ ${r.attack}: expected ${r.expected}, got ${r.got}`);
  if (record) recordEvidence("challenge", { at: new Date().toISOString(), attacker: attacker.publicKey(), results, moveTx, ...trail });
  return passed === results.length && landed ? 0 : 1;
}

/**
 * A balanced treasury (D = 0) refuses every move. Anyone can change that by
 * paying the vault above its band: the attacker buys USDC with its friendbot
 * XLM on the testnet DEX and sends it to the hub. The donation rule (501)
 * makes sure such a payment never earns back what it cost.
 */
export async function payTheVault(attacker: Keypair, st: HubState): Promise<boolean> {
  const v = st.pockets[0];
  if (v.hi_eff === UNBOUNDED) return false;
  const cent = 100_000n;
  const need = ((v.hi_eff - v.e + U + cent - 1n) / cent) * cent; // 1 USDC above the band, in whole cents
  if (need > 25n * U) {
    say(`No move helps right now, and it would take ${usdc7(need)} USDC to make one; skipping.`);
    return false;
  }
  say(
    st.d === 0n
      ? "The treasury is balanced (D = 0), so every move is refused. Anyone can change that by paying the treasury:"
      : `No move helps right now (D = ${usdc7(st.d / 10_000n)}): every pocket off its band is short, and only new money fixes a shortfall. Anyone can add some:`,
  );
  let buy;
  try {
    buy = await buyUsdc(attacker, (Number(need + cent) / 1e7).toFixed(2), "5000");
  } catch (err) {
    // The testnet DEX is other people's offers: with none, there is no USDC to pay in.
    say(`    could not buy USDC on the testnet DEX: ${(err as Error).message.split("\n")[0]}`);
    return false;
  }
  say(`    bought ${usdc7(need + cent)} USDC with friendbot XLM on the testnet DEX · ${explorerTx("stellar", buy.hash)}`);
  const me = attacker.publicKey();
  const pay = await invoke(attacker, stellar.usdc, "transfer", [sv.address(me), sv.address(hubId()), sv.i128(need)]);
  say(`    paid ${usdc7(need)} USDC to the vault, which is now 1 USDC above its band · ${explorerTx("stellar", pay.hash)}`);
  return true;
}

interface Sample {
  tx?: string;
  message: string;
  attestation: string;
}

/** A real push from the hub to a spoke, and the spoke's receipt for it. */
interface Samples {
  push?: Sample;
  receipt?: Sample;
}

/** The CCTP messages of a push that landed: the hub's burn, and the spoke's receipt naming the flight. */
async function samplesOf(moveTx: string, spoke: ReturnType<typeof deployedSpokes>[number], id: bigint, spokeTx: string): Promise<Samples | undefined> {
  const push = (await attested(stellar.domain, moveTx).catch(() => undefined))?.[0];
  const receipt = (await attested(spoke.chain.domain, spokeTx).catch(() => undefined))?.find((m) => parseReceipt(parseHeader(m.message).body)?.id === id);
  if (!push || !receipt) return undefined;
  return {
    push: { tx: moveTx, message: push.message, attestation: push.attestation },
    receipt: { tx: spokeTx, message: receipt.message, attestation: receipt.attestation },
  };
}

/** The transactions an honest move went through. */
interface Trail {
  /** The spoke at the other end, and whether it completed a push or burned home. */
  spoke?: string;
  spokeEvent?: "inbound" | "recalled";
  spokeTx?: string;
  landed?: string;
  tipClaim?: string;
}

/** Follow a flight through CCTP until the hub lands it (needs a relayer somewhere). */
async function follow(id: bigint, startLedger: number, mover: Keypair, before: HubState, spokeName: string): Promise<Trail> {
  const trail: Trail = {};
  const hub = hubId();
  const t0 = Date.now();
  const flight = (await state()).flights.find((f) => f.id === id);
  const deadline = flight ? Number(flight.deadline - before.now) : 600;
  let relayer: Relayer | undefined;
  if (evmAccount()) {
    relayer = new Relayer({ stellarKey: mover, log: (l) => say(`    ${l}`), stateFile: "", alone: true, lookbackLedgers: 5 });
    void relayer.start();
    say(`    relaying it ourselves (EVM_KEY_FILE is set)`);
  } else {
    say(`    waiting for a relayer (Orrery runs one; anyone can: npm run relay). Deadline ${deadline} s.`);
  }
  const spoke = deployedSpokes().find((s) => s.name === spokeName);
  const fromBlock = spoke ? await publicClient(spoke.chain).getBlockNumber() : 0n;
  let sawSpoke = false;
  let cursor: string | undefined;
  try {
    while (Date.now() - t0 < (deadline + 300) * 1000) {
      const page = await events([hub], cursor ? { cursor } : { startLedger });
      cursor = page.cursor;
      for (const e of page.events) {
        const t = e.topics;
        if (e.name === "forwarded" && BigInt(t[0] as bigint) === id) say(`    hop 2 left the hub inside settle_inbound · ${explorerTx("stellar", e.txHash)}`);
        if (e.name === "receipt" && BigInt((e.data.id as bigint) ?? 0n) === id) say(`    ${t[0]}'s receipt for #${id} delivered to the hub · ${explorerTx("stellar", e.txHash)}`);
        if (e.name === "landed" && BigInt(t[0] as bigint) === id) {
          const secs = Math.round((Date.now() - t0) / 1000);
          say(`✓ flight #${id} landed in ${e.data.pocket} after ${secs} s, ${e.data.on_time ? "on time" : "late"}, tip ${usdc7(e.data.tip as bigint, 4)} · ${explorerTx("stellar", e.txHash)}`);
          trail.landed = e.txHash;
          const owed = await tipsOwed(mover.publicKey());
          if (owed > 0n) {
            await ensureUsdcTrust(mover);
            const c = await claimTips(mover);
            trail.tipClaim = c.hash;
            say(`    the attacker claims the tip it earned for helping: ${usdc7(owed, 4)} USDC · ${explorerTx("stellar", c.hash)}`);
          }
          return trail;
        }
      }
      if (!sawSpoke && spoke) {
        const logs = await publicClient(spoke.chain)
          .getContractEvents({ address: spoke.address, abi: spokeAbi, eventName: "Inbound", args: { id }, fromBlock })
          .catch(() => []);
        const recalls = logs.length
          ? []
          : await publicClient(spoke.chain)
              .getContractEvents({ address: spoke.address, abi: spokeAbi, eventName: "Recalled", args: { id }, fromBlock })
              .catch(() => []);
        if (logs.length) {
          sawSpoke = true;
          trail.spoke = spoke.name;
          trail.spokeEvent = "inbound";
          trail.spokeTx = logs[0].transactionHash;
          say(`    completed on ${spoke.chain.label}; the spoke counted it and sent its receipt · ${spoke.chain.explorer}/tx/${logs[0].transactionHash}`);
        } else if (recalls.length) {
          sawSpoke = true;
          trail.spoke = spoke.name;
          trail.spokeEvent = "recalled";
          trail.spokeTx = recalls[0].transactionHash;
          say(`    RECALL executed on ${spoke.chain.label}; the spoke burned the money home to the hub · ${spoke.chain.explorer}/tx/${recalls[0].transactionHash}`);
        }
      }
      await sleep(3000);
    }
    say(`✗ flight #${id} did not land in time (is a relayer running?)`);
    return trail;
  } finally {
    relayer?.stop();
  }
}

export { usdcBalance, simulate };
