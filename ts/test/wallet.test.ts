// The payment page's transactions (web/src/data/wallet.ts), encoded by hand,
// against viem's encoder and the spoke's ABI.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, erc20Abi, stringToHex, toEventSelector, toFunctionSelector } from "viem";
import { RECEIPT_TOPIC, SELECTOR, allowanceData, approveData, balanceOfData, parseUsdc6, payData, receiptSeq, ref32 } from "../../web/src/data/wallet.ts";
import { spokeAbi } from "../evm.ts";

const spoke = "0x19803709a94b27ff9fbd8ebc3f5688d505078de5";
const payer = "0x0000000000000000000000000000000000c0ffee";

test("selectors are the signatures' keccak", () => {
  assert.equal(SELECTOR.approve, toFunctionSelector("approve(address,uint256)"));
  assert.equal(SELECTOR.allowance, toFunctionSelector("allowance(address,address)"));
  assert.equal(SELECTOR.balanceOf, toFunctionSelector("balanceOf(address)"));
  assert.equal(SELECTOR.pay, toFunctionSelector("pay(uint256,bytes32)"));
  assert.equal(SELECTOR.seq, toFunctionSelector("seq()"));
  assert.equal(RECEIPT_TOPIC, toEventSelector(spokeAbi.find((x) => x.type === "event" && x.name === "Receipt")!));
});

test("a payment is counted by the receipt that carries it", async () => {
  const seq = (n: bigint) => "0x" + n.toString(16).padStart(64, "0");
  const sent = { status: "0x1", logs: [{ address: spoke.toUpperCase().replace("0X", "0x"), topics: [RECEIPT_TOPIC, seq(5n), seq(0n)] }] };
  assert.equal(await receiptSeq(sent, spoke, async () => 99n), 5n, "the payment sent receipt 5");
  const quiet = { status: "0x1", blockNumber: "0x2a", logs: [{ address: "0x036cbd53842c5426634e7929541ec2318f3dcf7e", topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"] }] };
  const asked: string[] = [];
  assert.equal(await receiptSeq(quiet, spoke, async (block) => (asked.push(block), 4n)), 5n, "rate limited: the next receipt counts it");
  assert.deepEqual(asked, ["0x2a"], "the spoke's count is read at the payment's block, not at a node's latest");
});

test("calldata matches viem", () => {
  assert.equal(approveData(spoke, 2_000_000n), encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spoke, 2_000_000n] }));
  assert.equal(allowanceData(payer, spoke), encodeFunctionData({ abi: erc20Abi, functionName: "allowance", args: [payer, spoke] }));
  assert.equal(balanceOfData(payer), encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [payer] }));
  assert.equal(payData(2_000_000n, "INV-2026-0003"), encodeFunctionData({ abi: spokeAbi, functionName: "pay", args: [2_000_000n, stringToHex("INV-2026-0003", { size: 32 })] }));
  assert.equal(ref32("INV-2026-0003"), stringToHex("INV-2026-0003", { size: 32 }), "the reference as npm run invoice writes it");
  assert.throws(() => ref32("x".repeat(33)));
  assert.throws(() => approveData("0x1234", 1n));
});

test("amounts parse to 6 decimals", () => {
  assert.equal(parseUsdc6("2"), 2_000_000n);
  assert.equal(parseUsdc6("2.5"), 2_500_000n);
  assert.equal(parseUsdc6("0.000001"), 1n);
  assert.equal(parseUsdc6(" 10.25 "), 10_250_000n);
  assert.equal(parseUsdc6("0"), undefined);
  assert.equal(parseUsdc6("0.0000001"), undefined);
  assert.equal(parseUsdc6("-1"), undefined);
  assert.equal(parseUsdc6("1e3"), undefined);
});
