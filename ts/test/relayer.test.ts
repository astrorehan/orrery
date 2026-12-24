// The relayer watches only the hub transactions that sent a CCTP message.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, parseAbi, toEventSelector, type Hex } from "viem";
import { FORWARD_GRACE_MS, Quiet, byHand, dropJob, forwardAction, isGift, sendingTxs, sendsMessage, tooWide, type Job } from "../relayer.ts";
import { cursorLedger, type ChainEvent } from "../stellar.ts";

const ev = (txHash: string, name: string, topics: unknown[], data: Record<string, unknown>): ChainEvent => ({
  id: `${txHash}-${name}`,
  ledger: 1,
  closedAt: "",
  txHash,
  contractId: "",
  name,
  topics,
  data,
});

test("venue moves and venue evacuations send no CCTP message", () => {
  const txs = sendingTxs([
    ev("push", "moved", ["G..."], { id: 5n }),
    ev("venue", "moved", ["G..."], { id: 6n }),
    ev("venue", "landed", [6n], { pocket: "yield" }),
    ev("settle", "landed", [7n], { pocket: "vault" }),
    ev("evac", "evacuated", ["yield"], { id: 0n }),
    ev("evac", "evacuated", ["arc"], { id: 8n }),
    ev("venue-evac-only", "evacuated", ["yield"], { id: 0n }),
  ]);
  assert.deepEqual([...txs.keys()], ["push", "evac"]);
});

test("only spoke logs that come with a CCTP message become jobs", () => {
  const log = (sig: string) => ({ topics: [toEventSelector(sig)] });
  assert.ok(sendsMessage(log("Receipt(uint64,uint64,uint256,uint256,uint256)")));
  assert.ok(sendsMessage(log("Recalled(uint64,uint256,uint256)")));
  // A payment inside the report interval, and an inbound's own log (its receipt is logged too), need no job.
  assert.ok(!sendsMessage(log("Payment(address,bytes32,uint256)")));
  assert.ok(!sendsMessage(log("Inbound(uint64,bool,uint256,uint256,uint256)")));
  assert.ok(!sendsMessage({ topics: [] }));
});

test("a burn that puts money in a treasury becomes a job; no other burn does", () => {
  const abi = parseAbi(["event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)"]);
  const spoke: Hex = "0x9fc3a12c9fb2fd4618f1571f1eb2e0cdba4c5fd8", giver: Hex = "0x0000000000000000000000000000000000c0ffee";
  const treasury: Hex = `0x${"8c".repeat(32)}`, other: Hex = `0x${"00".repeat(32)}`;
  const burn = ({ amount = 1_000_000n, depositor = giver, domain = 27, caller = treasury }) => ({
    topics: encodeEventTopics({ abi, args: { burnToken: "0x036cbd53842c5426634e7929541ec2318f3dcf7e", depositor, minFinalityThreshold: 1000 } }) as Hex[],
    data: encodeAbiParameters(abi[0].inputs.filter((i) => !("indexed" in i && i.indexed)), [amount, treasury, domain, other, caller, 0n, "0x6e616d65"]),
  });
  assert.ok(isGift(burn({}), [spoke]));
  assert.ok(!isGift(burn({ domain: 6 }), [spoke]), "to another network");
  assert.ok(!isGift(burn({ caller: other }), [spoke]), "anyone may mint it: not addressed to a treasury");
  assert.ok(!isGift(burn({ depositor: spoke }), [spoke]), "a recall, which the spoke's own log names");
  assert.ok(!isGift(burn({ amount: 9_999n }), [spoke]), "dust");
  assert.ok(!isGift({ topics: [toEventSelector("Receipt(uint64,uint64,uint256,uint256,uint256)")], data: "0x" }, [spoke]));
});

test("an RPC that refuses a wide log query is recognized", () => {
  for (const m of [
    "Request exceeds defined limit.",
    "eth_getLogs block range is too large",
    "query returned more than 10000 results",
    "exceed maximum block range: 1000",
    "Request Entity Too Large",
  ])
    assert.ok(tooWide(new Error(m)), m);
  // viem's error for an HTTP 413 answer (seen from OP Sepolia's public RPC).
  assert.ok(tooWide(Object.assign(new Error("HTTP request failed.\n\nStatus: 413"), { status: 413, details: '"Request Entity Too Large"' })));
  assert.ok(!tooWide(Object.assign(new Error("HTTP request failed.\n\nStatus: 429"), { status: 429 })), "rate limited is not too wide");
  assert.ok(!tooWide(new Error("fetch failed")));
  assert.ok(!tooWide(new Error("Invalid parameters")));
});

test("a job survives an outage of Circle's attestation service, not an unknown transaction", () => {
  const H = 3_600_000;
  const job = (fields: Partial<Job>): Job => ({ domain: 27, tx: "ab", seen: 0, next: 0, tries: 0, why: "moved", ...fields });
  assert.equal(dropJob(job({ answered: true }), 5 * H), false, "too early to tell");
  assert.equal(dropJob(job({ answered: true }), 6 * H + 1), true, "Circle answers and knows no message: the transaction sent none");
  assert.equal(dropJob(job({ answered: false }), 6 * H + 1), false, "Circle does not answer: keep waiting");
  assert.equal(dropJob(job({}), 6 * H + 1), false, "never answered (a saved job from before the outage)");
  assert.equal(dropJob(job({ answered: true, known: true }), 6 * H + 1), false, "a pending message is waited for");
  assert.equal(dropJob(job({ answered: true, known: true }), 7 * 24 * H + 1), true, "but not forever");
  assert.equal(dropJob(job({ answered: false }), 7 * 24 * H + 1), true);
});

test("a payout to another chain is watched; one to a Stellar payee sends nothing", () => {
  const txs = sendingTxs([
    ev("to-base", "paid", [7n], { payee: ["Cctp", { domain: 6, address: Buffer.alloc(32) }] }),
    ev("to-stellar", "paid", [6n], { payee: ["Stellar", "GCGG..."] }),
  ]);
  assert.deepEqual([...txs.keys()], ["to-base"]);
});

test("a payout Circle does not forward is minted at the payee after the grace period", () => {
  const anyone = `0x${"0".repeat(64)}`;
  assert.equal(forwardAction(true, 0, anyone), "done", "Circle forwarded it");
  assert.equal(forwardAction(false, FORWARD_GRACE_MS - 1, anyone), "wait", "Circle may still forward it");
  assert.equal(forwardAction(false, FORWARD_GRACE_MS, anyone), "mint");
  assert.equal(forwardAction(true, FORWARD_GRACE_MS * 10, anyone), "done", "minted late, by anyone");
  assert.equal(forwardAction(false, FORWARD_GRACE_MS, `0x${"0".repeat(24)}${"ab".repeat(20)}`), "done", "a burn that names its caller is not ours to complete");
});

test("a failure that repeats is logged once per window, and again when it changes", () => {
  const quiet = new Quiet(600_000);
  const t = 1_000_000;
  assert.equal(quiet.ok("tick", "preflight queue full; retry later", t), true);
  assert.equal(quiet.ok("tick", "preflight queue full; retry later", t + 15_000), false, "the next tick says the same");
  assert.equal(quiet.ok("arc logs", "preflight queue full; retry later", t + 15_000), true, "another source");
  assert.equal(quiet.ok("tick", "fetch failed", t + 30_000), true, "a different failure");
  assert.equal(quiet.ok("tick", "fetch failed", t + 629_999), false);
  assert.equal(quiet.ok("tick", "fetch failed", t + 630_000), true, "ten minutes later");
});

test("a transaction named by hand: a Stellar hash, or <spoke>:0x<hash>", () => {
  const spokes = [{ name: "arc", chain: { domain: 26 } }, { name: "base", chain: { domain: 6 } }];
  const h = "ab".repeat(32);
  assert.deepEqual(byHand(h.toUpperCase(), spokes), { domain: 27, tx: h }, "as the hub's events spell it");
  assert.deepEqual(byHand(`stellar:${h}`, spokes), { domain: 27, tx: h });
  assert.deepEqual(byHand(`base:0x${h}`, spokes), { domain: 6, tx: `0x${h}` });
  assert.throws(() => byHand(`0x${h}`, spokes), /not a transaction/, "an EVM hash needs its spoke");
  assert.throws(() => byHand(`arc:${h}`, spokes), /not a transaction/, "an EVM hash starts with 0x");
  assert.throws(() => byHand(`stellar:0x${h}`, spokes), /not a transaction/);
  assert.throws(() => byHand(`eth:0x${h}`, spokes), /no spoke named eth; the spokes are arc, base/);
  assert.throws(() => byHand(h.slice(2), spokes), /not a transaction/, "63 digits");
});

test("an event cursor names its ledger", () => {
  // A cursor from the testnet RPC, saved by the relayer at ledger 6,375,006.
  assert.equal(cursorLedger("0027380446576771071-4294967295"), 6_375_006);
  assert.equal(cursorLedger(`${(1000n << 32n).toString().padStart(19, "0")}-0000000000`), 1000);
});
