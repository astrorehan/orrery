// Payments into the spokes (web/src/data/payments.ts), as the Treasury page
// and `npm run archive` read them: the log decoded against viem's encoder,
// and references that could mislead shown as hex.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, stringToHex, toEventSelector } from "viem";
import { CATCH_UP_BLOCKS, LOG_CHUNK, PAYMENT_TOPIC, ROUND_BLOCKS, archivedTo, countedBy, currentPayments, readFrom, readTo, spans, countedRefs, countsText, mergePayments, ordinal, paymentKey, paymentOf, paymentRows, receiptOf, refProblem, refText, repeats, withReceipts, type EvmLog, type Payment, type PaymentArchive } from "../../web/src/data/payments.ts";
import { csv } from "../../web/src/data/csv.ts";
import { RECEIPT_TOPIC, ref32 } from "../../web/src/data/wallet.ts";
import { spokeAbi } from "../evm.ts";

const payer = "0x0000000000000000000000000000000000C0FFEE";

function log(ref: `0x${string}`, amount: bigint, logIndex = 3, block = 0x4bfc1a2): EvmLog {
  const topics = encodeEventTopics({ abi: spokeAbi, eventName: "Payment", args: { payer, ref } }) as string[];
  return { address: "0x19803709a94b27ff9fbd8ebc3f5688d505078de5", topics, data: encodeAbiParameters([{ type: "uint256" }], [amount]), blockNumber: `0x${block.toString(16)}`, transactionHash: "0xAB" + "cd".repeat(31), logIndex: `0x${logIndex.toString(16)}` };
}

function receiptLog(seq: bigint, block: number, logIndex: number): EvmLog {
  const topics = encodeEventTopics({ abi: spokeAbi, eventName: "Receipt", args: { seq, id: 0n } }) as string[];
  const data = encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }, { type: "uint256" }], [52_686_900n, 0n, 0n]);
  return { address: "0x19803709a94b27ff9fbd8ebc3f5688d505078de5", topics, data, blockNumber: `0x${block.toString(16)}`, transactionHash: "0x" + "ef".repeat(32), logIndex: `0x${logIndex.toString(16)}` };
}

test("the topic is the event's keccak", () => {
  assert.equal(PAYMENT_TOPIC, toEventSelector(spokeAbi.find((x) => x.type === "event" && x.name === "Payment")!));
});

test("a Payment log decodes to its payer, reference and amount", () => {
  const p = paymentOf(log(stringToHex("INV-2026-0005", { size: 32 }), 250_000n), "arc", 1_797_872_210);
  assert.deepEqual(p, {
    spoke: "arc",
    block: 0x4bfc1a2,
    tx: "0xab" + "cd".repeat(31),
    log: 3,
    at: 1_797_872_210,
    payer: payer.toLowerCase(),
    ref: ref32("INV-2026-0005"),
    amount6: "250000",
  });
  assert.equal(refText(p!.ref), "INV-2026-0005");
  // Another event of the spoke is not a payment.
  const receipt = { ...log(ref32("x"), 1n), topics: [toEventSelector(spokeAbi.find((x) => x.type === "event" && x.name === "Receipt")!), "0x" + "00".repeat(32), "0x" + "00".repeat(32)] };
  assert.equal(paymentOf(receipt, "arc", 0), undefined);
});

test("references read as text only when they cannot mislead", () => {
  assert.equal(refText(ref32("Facture n° 12 – déc.")), "Facture n° 12 – déc.");
  assert.equal(refText(ref32("請求書 7")), "請求書 7");
  assert.equal(refText(ref32("x".repeat(32))), "x".repeat(32));
  assert.equal(refText("0x" + "00".repeat(32)), "");
  // Not UTF-8: a lone continuation byte, a truncated sequence.
  assert.equal(refText("0x80" + "00".repeat(31)), undefined);
  assert.equal(refText("0x41e282" + "00".repeat(29)), undefined);
  // A right-to-left override would show "INV-0001" reversed in part; a zero-width space hides a difference.
  assert.equal(refText(ref32("INV-\u202E1000")), undefined);
  assert.equal(refText(ref32("INV\u200B-0001")), undefined);
  // A zero byte inside, a tab, a no-break space, spaces at either end.
  assert.equal(refText("0x41004200" + "00".repeat(28)), undefined);
  assert.equal(refText(ref32("INV\t1")), undefined);
  assert.equal(refText(ref32("INV\u00a01")), undefined);
  assert.equal(refText(ref32("INV-1 ")), undefined);
  assert.equal(refText(ref32(" INV-1")), undefined);
  assert.equal(refText(ref32("INV 1")), "INV 1");
});

test("merging keeps each payment once, oldest first, and what is known of its receipt", () => {
  const a = paymentOf(log(ref32("A"), 1n, 1), "arc", 100)!;
  const b = paymentOf(log(ref32("B"), 2n, 2), "arc", 50)!;
  const merged = mergePayments([a, b], [{ ...a }]);
  assert.deepEqual(merged.map((p) => refText(p.ref)), ["B", "A"]);
  // The same log seen on another chain's spoke is another payment.
  assert.equal(mergePayments([a], [{ ...a, spoke: "base" }]).length, 2);
  // A copy whose receipt is known wins over one still waiting or not known, in either order.
  assert.equal(mergePayments([{ ...a, seq: null }], [{ ...a, seq: 7 }])[0].seq, 7);
  assert.equal(mergePayments([{ ...a, seq: 7 }], [{ ...a, seq: null }])[0].seq, 7);
  assert.equal(mergePayments([a], [{ ...a, seq: 7 }])[0].seq, 7);
  assert.equal(mergePayments([{ ...a, seq: null }], [a])[0].seq, null);
});

test("a Receipt log decodes to its place and sequence number", () => {
  assert.equal(RECEIPT_TOPIC, toEventSelector(spokeAbi.find((x) => x.type === "event" && x.name === "Receipt")!));
  assert.deepEqual(receiptOf(receiptLog(6n, 79_700_000, 9)), { block: 79_700_000, log: 9, seq: 6 });
  assert.equal(receiptOf(log(ref32("INV-1"), 1n)), undefined);
  assert.equal(paymentOf(receiptLog(6n, 79_700_000, 9), "arc", 0), undefined);
});

test("a payment's receipt is the spoke's first after it: its own, or the next one", () => {
  const at = (ref: string, block: number, index: number) => ({ ...paymentOf(log(ref32(ref), 1n, index, block), "arc", block)!, seq: null });
  const own = at("OWN", 100, 2); // pay() sent a receipt right after its Payment log
  const quiet = at("QUIET", 101, 0); // a report had just gone out: no receipt of its own
  const later = at("LATER", 104, 5); // nothing has followed yet
  const receipts = [receiptOf(receiptLog(4n, 100, 1))!, receiptOf(receiptLog(5n, 100, 3))!, receiptOf(receiptLog(6n, 103, 0))!];
  const [a, b, c] = withReceipts([own, quiet, later], "arc", [...receipts].reverse());
  assert.equal(a.seq, 5, "the receipt in its own transaction, not the one before it in the block");
  assert.equal(b.seq, 6, "the spoke's next receipt");
  assert.equal(c.seq, null, "still waiting");
  // Only payments into this spoke that are waiting: a known or unknown receipt stays as it is.
  const base = { ...quiet, spoke: "base" };
  const [x, y, z] = withReceipts([base, { ...quiet, seq: 3 }, { ...quiet, seq: undefined }], "arc", receipts);
  assert.equal(x.seq, null);
  assert.equal(y.seq, 3);
  assert.equal(z.seq, undefined);
});

test("a payment is counted by the first hub receipt at or after its own", () => {
  const p = { ...paymentOf(log(ref32("INV-1"), 10_000n), "arc", 1_000)!, seq: 5 };
  const hub = (name: string, pocket: string, seq: number, closedAt: string) => ({ name, topics: [pocket], data: { seq }, closedAt });
  const events = [hub("receipt", "arc", 4, "a"), hub("receipt", "base", 9, "b"), hub("moved", "arc", 9, "c"), hub("receipt", "arc", 6, "d"), hub("receipt", "arc", 5, "e")];
  assert.equal(countedBy(p, events)?.closedAt, "d", "the first event in the hub's order that covers seq 5");
  assert.equal(countedBy({ ...p, seq: 7 }, events), undefined, "not counted yet");
  assert.equal(countedBy({ ...p, seq: null }, events), undefined, "no receipt has followed it yet");
  assert.equal(countedBy({ ...p, seq: undefined }, events), undefined);
});

test("the archive's progress is per spoke, not per address", () => {
  // The OP and Arbitrum spokes share an address (same deployer, same nonce).
  const shared = "0x98fcf83ea6e046fba1362dbd7383d9785fdfc742";
  const archive: PaymentArchive = { spokes: { op: { address: shared, from: 53_026_028, to: 53_043_942 } }, payments: [] };
  assert.equal(archivedTo(archive, "op", shared.toUpperCase().replace("0X", "0x")), 53_043_942);
  assert.equal(archivedTo(archive, "arb", shared), 0);
  // A spoke deployed again under the same name starts over.
  assert.equal(archivedTo(archive, "op", "0x0000000000000000000000000000000000000001"), 0);
  assert.equal(archivedTo(undefined, "op", shared), 0);
  // The payments of the spoke before it belong to a retired hub.
  const at = (spoke: string, block: number): Payment => ({ spoke, block, tx: "0x1", log: 0, at: 1, payer: shared, ref: "0x", amount6: "1", seq: 1 });
  const kept = currentPayments({ ...archive, payments: [at("op", 53_026_027), at("op", 53_026_028), at("arb", 9)] });
  assert.deepEqual(kept.map((p) => p.block), [53_026_028]);
  // An archive left over from a retired hub carries none of its payments onto the new spoke.
  const sameSpoke = currentPayments({ ...archive, payments: [at("op", 53_026_028)] }, [{ name: "op", address: shared.toUpperCase().replace("0X", "0x") }]);
  assert.deepEqual(sameSpoke.map((p) => p.block), [53_026_028]);
  const newSpoke = currentPayments({ ...archive, payments: [at("op", 53_026_028)] }, [{ name: "op", address: "0x0000000000000000000000000000000000000001" }]);
  assert.deepEqual(newSpoke, []);
});

test("the books get every payment, newest first, with references that cannot run as formulas", () => {
  const a = paymentOf(log(ref32("INV-2026-0005"), 250_000n, 1), "arc", 1_797_872_210)!;
  const b = paymentOf(log(ref32("=HYPERLINK(1)"), 2_000_000n, 2), "base", 1_797_872_300)!;
  const c = paymentOf(log(ref32("INV-\u202E1"), 10_000n, 3), "arc", 1_797_872_400)!;
  const rows = paymentRows([a, b, c], (s) => ({ arc: "Arc testnet", base: "Base Sepolia" })[s]!, (p) => (p === a ? { at: 1_797_872_225, tx: "97f0" } : undefined));
  assert.deepEqual(rows[0], ["Time (UTC)", "Chain", "Reference", "USDC", "Payer", "Transaction", "Counted by the hub (UTC)", "Hub transaction"]);
  assert.deepEqual(rows[3].slice(6), ["2026-12-21 16:57:05", "97f0"]);
  assert.deepEqual(rows[1].slice(6), ["", ""]);
  assert.deepEqual(rows.slice(1).map((r) => [r[0], r[1], r[2], r[3]]), [
    ["2026-12-21 17:00:00", "Arc testnet", ref32("INV-\u202E1"), "0.01"],
    ["2026-12-21 16:58:20", "Base Sepolia", "=HYPERLINK(1)", "2"],
    ["2026-12-21 16:56:50", "Arc testnet", "INV-2026-0005", "0.25"],
  ]);
  assert.equal(rows[1][4], payer.toLowerCase());
  assert.match(csv(rows), /,'=HYPERLINK\(1\),/);
});

test("a payment link takes only references the treasury page shows as typed", () => {
  assert.equal(refProblem("INV-2026-0042"), undefined);
  assert.equal(refProblem("Facture n° 7 — été"), undefined);
  assert.equal(refProblem("x".repeat(32)), undefined);
  assert.equal(refProblem("INV  1"), undefined, "two plain spaces are still plain");
  assert.equal(refProblem("x".repeat(33)), "At most 32 bytes; this is 33");
  assert.equal(refProblem("é".repeat(17)), "At most 32 bytes; this is 34", "bytes, not characters");
  for (const bad of ["INV\u202e1", "INV\u200b1", "INV\t1", "INV\u00a01", " INV-1", "INV-1\u0000"]) {
    assert.equal(refProblem(bad), "Visible characters and plain spaces only", JSON.stringify(bad));
  }
});

test("a hub receipt names the payments it counted", () => {
  const pay = (ref: string, seq: number | null, index: number) => ({ ...paymentOf(log(ref32(ref), 1n, index), "arc", 1_000)!, seq });
  const receipt = (id: string, pocket: string, seq: number) => ({ id, name: "receipt", topics: [pocket], data: { seq } });
  const events = [receipt("r6", "arc", 6), receipt("b7", "base", 7), receipt("r7", "arc", 7)];
  const payments = [pay("INV-7", 6, 1), pay("INV-8", 7, 2), { ...pay("", 7, 3) }, pay("INV-9", null, 4)];
  const counts = countedRefs(payments, events);
  assert.deepEqual(counts.get("r6"), ["INV-7"]);
  assert.deepEqual(counts.get("r7"), ["INV-8", "a payment with no reference"]);
  assert.equal(counts.get("b7"), undefined, "another spoke's receipt counts none of them");
  assert.equal(countsText(["INV-7"]), "counts INV-7");
  assert.equal(countsText(["INV-8", "a payment with no reference"]), "counts INV-8 and a payment with no reference");
  assert.equal(countsText(["a", "b", "c"]), "counts 3 payments");
});

test("a payment that repeats an earlier reference is marked, on any chain", () => {
  const pay = (ref: string, at: number, spoke = "arc", index = at) => ({ ...paymentOf(log(ref === "" ? `0x${"00".repeat(32)}` : ref32(ref), 1n, index), spoke, at)! });
  const first = pay("INV-42", 10);
  const retry = pay("INV-42", 20);
  const elsewhere = pay("INV-42", 30, "base");
  const other = pay("INV-43", 15);
  const blank1 = pay("", 11);
  const blank2 = pay("", 12);
  const marks = repeats([elsewhere, other, retry, first, blank1, blank2]);
  assert.equal(marks.get(paymentKey(first)), undefined, "the first is not a repeat");
  assert.equal(marks.get(paymentKey(retry)), 2);
  assert.equal(marks.get(paymentKey(elsewhere)), 3, "a retry on another chain counts too");
  assert.equal(marks.get(paymentKey(other)), undefined);
  assert.equal(marks.get(paymentKey(blank2)), undefined, "no reference, no repeat");
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st", "111th"]);
});


test("a page reads every block after the last one it read, and re-reads the newest", () => {
  // First look, the archive an hour old on Base (18,000 blocks): every block after it.
  assert.equal(readFrom(100_000, 100_000, 118_000), 100_001);
  assert.equal(readTo(100_001, 118_000), 118_000, "in one round");
  // The next look, 150 blocks on: the newest chunk again, for a node that lagged.
  assert.equal(readFrom(100_000, 118_000, 118_150), 118_150 - LOG_CHUNK + 1);
  // A tab hidden for 10 minutes (3,000 blocks): back to where it stopped, not just the newest chunk.
  assert.equal(readFrom(100_000, 118_150, 121_150), 118_151);
  // Nothing read yet and no archive: the newest CATCH_UP_BLOCKS.
  assert.equal(readFrom(0, 0, 1_000_000), 1_000_000 - CATCH_UP_BLOCKS + 1);
  assert.equal(readFrom(0, 0, 50), 1);
  // Nothing new.
  assert.ok(readFrom(500, 500, 500) > 500);
});

test("an archive hours old is read to the head in rounds, with no block left out", () => {
  // A failed Pages run: the archive 6 hours behind on Base Sepolia (108,000 blocks).
  const archived = 1_000_000, head = 1_108_000;
  let last = archived, rounds = 0, read = 0;
  while (last < head) {
    const from = readFrom(archived, last, head);
    assert.ok(from <= last + 1, `round ${rounds}: nothing skipped after block ${last}`);
    const to = readTo(from, head);
    assert.ok(to - from + 1 <= ROUND_BLOCKS);
    read += to - Math.max(from, last + 1) + 1;
    last = to;
    rounds++;
  }
  assert.equal(read, head - archived, "every block once");
  assert.equal(rounds, Math.ceil((head - archived) / ROUND_BLOCKS));
});

test("a range is cut into spans one request can ask for", () => {
  assert.deepEqual(spans(1, 4500), [[1, 2000], [2001, 4000], [4001, 4500]]);
  assert.deepEqual(spans(10, 10), [[10, 10]]);
  assert.deepEqual(spans(11, 10), []);
  assert.equal(spans(1, ROUND_BLOCKS).length, ROUND_BLOCKS / LOG_CHUNK, "a round is ten requests");
});
