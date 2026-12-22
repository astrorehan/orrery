// The transactions a visitor's EVM wallet signs (web/src/data/wallet.ts),
// encoded by hand, against viem's encoder and the spoke's ABI; and what the
// site reads in the messages Circle signs (web/src/data/cctp.ts), against the
// codec the agents use.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, erc20Abi, parseAbi, stringToHex, toEventSelector, toFunctionSelector, toHex } from "viem";
import { arrivalOf, burnFor, feeCap } from "../../web/src/data/cctp.ts";
import { RECEIPT_TOPIC, SELECTOR, allowanceData, approveData, balanceOfData, burnData, parseUsdc6, payData, receiptSeq, ref32, send } from "../../web/src/data/wallet.ts";
import { STELLAR_DOMAIN, parseBurn, parseHeader } from "../cctp.ts";
import { spokeAbi } from "../evm.ts";
import { contract32 } from "../stellar.ts";

const spoke = "0x19803709a94b27ff9fbd8ebc3f5688d505078de5";
const payer = "0x0000000000000000000000000000000000c0ffee";
const usdc = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const treasury = "CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK";
const burnAbi = parseAbi(["function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)"]);

test("selectors are the signatures' keccak", () => {
  assert.equal(SELECTOR.approve, toFunctionSelector("approve(address,uint256)"));
  assert.equal(SELECTOR.allowance, toFunctionSelector("allowance(address,address)"));
  assert.equal(SELECTOR.balanceOf, toFunctionSelector("balanceOf(address)"));
  assert.equal(SELECTOR.pay, toFunctionSelector("pay(uint256,bytes32)"));
  assert.equal(SELECTOR.seq, toFunctionSelector("seq()"));
  assert.equal(SELECTOR.burn, toFunctionSelector(burnAbi[0]));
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

test("a burn for a treasury matches viem, and only that treasury can collect it", () => {
  for (const name of ["", "Kirana", "Zoë from the 32-byte club, plus some"]) {
    const burn = burnFor(treasury, STELLAR_DOMAIN, usdc, 10_000_000n, name, { finality: 1000, bps: 1.3 });
    const to = contract32(treasury);
    assert.equal(burnData(burn), encodeFunctionData({ abi: burnAbi, args: [10_000_000n, STELLAR_DOMAIN, to, usdc, to, feeCap(10_000_000n, 1.3), 1000, toHex(`name${name}`)] }), name);
  }
  assert.throws(() => burnData({ ...burnFor(treasury, STELLAR_DOMAIN, usdc, 1n, "", { finality: 1000, bps: 0 }), to: new Uint8Array(20) }));
});

test("the fee a burn allows covers what Circle asks", () => {
  for (const bps of [0, 1, 1.3, 14])
    for (const amount of [10_000n, 1_000_000n, 123_456_789n, 10n ** 13n]) {
      const asked = Math.ceil(Number(amount) * bps / 10_000);
      assert.ok(feeCap(amount, bps) >= BigInt(asked), `${amount} at ${bps}`);
      assert.ok(feeCap(amount, bps) < amount, "and is always less than the amount");
    }
});

test("what a signed message brings to a treasury", () => {
  // Base Sepolia 0xc4578b78…, 1 USDC from "Kirana" to Comet Cup, collected on Stellar in b1461457…
  const message = "0x00000001000000060000001bfb1efbb308d2a025918b30c1ad09d9a0b41eaec1181c53535639f58b89bd1fe60000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b88c9c34d74ab9b21bfa5e14739dec54a018eb862bef5abb704d0e01c5acabfd48000003e8000003e800000001000000000000000000000000036cbd53842c5426634e7929541ec2318f3dcf7e8c9c34d74ab9b21bfa5e14739dec54a018eb862bef5abb704d0e01c5acabfd4800000000000000000000000000000000000000000000000000000000000f4240000000000000000000000000ec75bf2d548ed1b7e3e2442984dac51dea851fb000000000000000000000000000000000000000000000000000000000000001040000000000000000000000000000000000000000000000000000000000000082000000000000000000000000000000000000000000000000000000000061aa426e616d654b6972616e61";
  const bytes = Uint8Array.from(Buffer.from(message.slice(2), "hex"));
  const burn = parseBurn(message)!;
  const arrival = arrivalOf(bytes, treasury)!;
  assert.equal(burn.mintRecipient, contract32(treasury));
  assert.equal(toHex(arrival.nonce), parseHeader(message).nonce);
  assert.equal(arrival.amount6, burn.amount6 - burn.feeExecuted6);
  assert.equal(arrival.amount6, 999_870n);
  assert.equal(arrival.until, 6_400_578, "Circle's signature is good for a day");
  assert.equal(arrivalOf(bytes, "CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP"), undefined, "another treasury's money");
  assert.equal(arrivalOf(bytes.slice(0, 200), treasury), undefined, "not a burn");
});

test("a wallet that was switched meanwhile is switched back before it is asked to send", async () => {
  const asked: { method: string; params?: unknown[] }[] = [];
  let on = "0xaa36a7";
  const wallet = {
    async request(call: { method: string; params?: unknown[] }) {
      asked.push(call);
      if (call.method === "wallet_switchEthereumChain") on = (call.params as { chainId: string }[])[0].chainId;
      return call.method === "eth_chainId" ? on : "0xhash";
    },
  };
  const base = { chainId: 84532, label: "Base Sepolia", explorer: "https://sepolia.basescan.org" };
  assert.equal(await send(wallet, base, payer, spoke, "0x"), "0xhash");
  assert.deepEqual(asked.map((a) => a.method), ["eth_chainId", "wallet_switchEthereumChain", "eth_sendTransaction"]);
  assert.deepEqual(asked[2].params, [{ chainId: "0x14a34", from: payer, to: spoke, data: "0x" }]);
});

test("amounts parse to 6 decimals, however they are written", () => {
  assert.equal(parseUsdc6("2"), 2_000_000n);
  assert.equal(parseUsdc6("2.5"), 2_500_000n);
  assert.equal(parseUsdc6("0.000001"), 1n);
  assert.equal(parseUsdc6(" 10.25 "), 10_250_000n);
  assert.equal(parseUsdc6("2,5"), 2_500_000n);
  assert.equal(parseUsdc6(".5"), 500_000n);
  assert.equal(parseUsdc6("$1,000.50"), 1_000_500_000n);
  assert.equal(parseUsdc6("1.000,50"), 1_000_500_000n);
  assert.equal(parseUsdc6("0,125"), 125_000n);
  assert.equal(parseUsdc6("1,00,000"), undefined);
  assert.equal(parseUsdc6("."), undefined);
  assert.equal(parseUsdc6("0"), undefined);
  assert.equal(parseUsdc6("0.0000001"), undefined);
  assert.equal(parseUsdc6("-1"), undefined);
  assert.equal(parseUsdc6("1e3"), undefined);
});
