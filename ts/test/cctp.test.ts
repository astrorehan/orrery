// The TypeScript codec reads Circle's real messages the way the hub does
// (same vectors as contracts/hub/src/test/codec.rs).

import { test } from "node:test";
import assert from "node:assert/strict";
import { FORWARD_HOOK, evmFrom32, evmTo32, isForwarded, parseBurn, parseCommand, parseHeader, parseReceipt } from "../cctp.ts";

/** Arc -> Stellar burn of 0.25 USDC from a spoke, hook = flight id 2. */
const ARC_TO_STELLAR = "000000010000001a0000001bbbe1fdfe91317ac663549bde1861db57468e8242bb54697283184e7fd37992320000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b85767bce19e40997470c18d04437523650e0ddcf802b2c07ee6ac0faf83eb81fd000007d0000007d00000000100000000000000000000000036000000000000000000000000000000000000005767bce19e40997470c18d04437523650e0ddcf802b2c07ee6ac0faf83eb81fd000000000000000000000000000000000000000000000000000000000003d0900000000000000000000000006a6ddf9c464596e272e577bb13152844fca847170000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000002";

/** Stellar -> Arc burn of 0.3 USDC from a Soroban contract to a spoke, hook = flight id 1. */
const STELLAR_TO_ARC = "000000010000001b0000001af7fb7ae56306747b012825e959bd3065fd3aa05481020371b23ef4696ee785e9da6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b80000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daa0000000000000000000000006a6ddf9c464596e272e577bb13152844fca84717000007d0000007d0000000015045cd5ec0729a768fd5ad02505852df4f028dce830e5ac52209ba48483b2f010000000000000000000000006a6ddf9c464596e272e577bb13152844fca8471700000000000000000000000000000000000000000000000000000000000493e05767bce19e40997470c18d04437523650e0ddcf802b2c07ee6ac0faf83eb81fd0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001";

const ARC_SPOKE = "0x6a6ddf9c464596e272e577bb13152844fca84717";
const STELLAR_PROBE = "0x5767bce19e40997470c18d04437523650e0ddcf802b2c07ee6ac0faf83eb81fd";

test("reads a real burn from Arc", () => {
  const h = parseHeader(ARC_TO_STELLAR);
  assert.equal(h.sourceDomain, 26);
  assert.equal(h.destinationDomain, 27);
  assert.equal(h.destinationCaller, STELLAR_PROBE);
  assert.equal(h.minFinality, 2000);
  const b = parseBurn(ARC_TO_STELLAR)!;
  assert.equal(b.amount6, 250_000n);
  assert.equal(b.mintRecipient, STELLAR_PROBE);
  assert.equal(evmFrom32(b.messageSender), ARC_SPOKE);
  assert.equal(b.hookId, 2n);
  assert.equal(isForwarded(b), false);
});

test("reads a real burn from Stellar", () => {
  const h = parseHeader(STELLAR_TO_ARC);
  assert.equal(h.sourceDomain, 27);
  assert.equal(h.destinationDomain, 26);
  assert.equal(h.destinationCaller, evmTo32(ARC_SPOKE));
  const b = parseBurn(STELLAR_TO_ARC)!;
  assert.equal(b.amount6, 300_000n);
  assert.equal(b.mintRecipient, evmTo32(ARC_SPOKE));
  assert.equal(b.messageSender, STELLAR_PROBE);
  assert.equal(b.hookId, 1n);
});

test("reads commands and receipts in the spoke's layout", () => {
  const cmd = Buffer.concat([Buffer.from([1, 1]), Buffer.from("0000000000000007", "hex"), Buffer.alloc(31), Buffer.from([9]), Buffer.alloc(32)]);
  assert.deepEqual(parseCommand(cmd), { kind: 1, id: 7n, amount6: 9n, maxFee6: 0n });
  const word = (n: number) => Buffer.from(n.toString(16).padStart(64, "0"), "hex");
  const receipt = Buffer.concat([Buffer.from([1, 3]), Buffer.from("0000000000000002", "hex"), Buffer.from("0000000000000005", "hex"), word(500), word(400), word(100)]);
  assert.deepEqual(parseReceipt(receipt), { seq: 2n, id: 5n, bal6: 500n, inMin6: 400n, out6: 100n });
  assert.equal(parseReceipt(receipt.subarray(1)), undefined);
  assert.equal(parseCommand(Buffer.alloc(73)), undefined);
});

test("the forwarding hook is cctp-forward padded to 32 bytes", () => {
  assert.equal(FORWARD_HOOK.length, 32);
  assert.equal(FORWARD_HOOK.subarray(0, 12).toString(), "cctp-forward");
});
