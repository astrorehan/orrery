// Payments into the spokes (web/src/data/payments.ts), as the Treasury page
// and `npm run archive` read them: the log decoded against viem's encoder,
// and references that could mislead shown as hex.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, stringToHex, toEventSelector } from "viem";
import { PAYMENT_TOPIC, archivedTo, mergePayments, paymentOf, refText, type EvmLog, type PaymentArchive } from "../../web/src/data/payments.ts";
import { ref32 } from "../../web/src/data/wallet.ts";
import { spokeAbi } from "../evm.ts";

const payer = "0x0000000000000000000000000000000000C0FFEE";

function log(ref: `0x${string}`, amount: bigint, logIndex = 3): EvmLog {
  const topics = encodeEventTopics({ abi: spokeAbi, eventName: "Payment", args: { payer, ref } }) as string[];
  return { address: "0x19803709a94b27ff9fbd8ebc3f5688d505078de5", topics, data: encodeAbiParameters([{ type: "uint256" }], [amount]), blockNumber: "0x4bfc1a2", transactionHash: "0xAB" + "cd".repeat(31), logIndex: `0x${logIndex.toString(16)}` };
}

test("the topic is the event's keccak", () => {
  assert.equal(PAYMENT_TOPIC, toEventSelector(spokeAbi.find((x) => x.type === "event" && x.name === "Payment")!));
});

test("a Payment log decodes to its payer, reference and amount", () => {
  const p = paymentOf(log(stringToHex("INV-2026-0005", { size: 32 }), 250_000n), "arc", 1_766_336_210);
  assert.deepEqual(p, {
    spoke: "arc",
    block: 0x4bfc1a2,
    tx: "0xab" + "cd".repeat(31),
    log: 3,
    at: 1_766_336_210,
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

test("merging keeps each payment once, oldest first", () => {
  const a = paymentOf(log(ref32("A"), 1n, 1), "arc", 100)!;
  const b = paymentOf(log(ref32("B"), 2n, 2), "arc", 50)!;
  const merged = mergePayments([a, b], [{ ...a }]);
  assert.deepEqual(merged.map((p) => refText(p.ref)), ["B", "A"]);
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
});
