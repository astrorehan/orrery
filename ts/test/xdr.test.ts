// The site's own XDR writer (web/src/data/xdr.ts) against the Stellar SDK:
// the event filters it sends must match the topics the RPC stores.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Address, FeeBumpTransaction, Keypair, StrKey, type Transaction, TransactionBuilder, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { argBase64, deskAbout as webDeskAbout, envelope, feeBump, merge, signaturePayload, transaction, transfersInto as webTransfersInto } from "../../web/src/data/xdr.ts";
import { deskAbout, transfersInto } from "../stellar.ts";
import { stellar } from "../config.ts";

const account = Keypair.random().publicKey();
const contract = StrKey.encodeContract(Buffer.alloc(32, 7));

test("arguments encode as the SDK encodes them", () => {
  assert.equal(argBase64({ symbol: "transfer" }), xdr.ScVal.scvSymbol("transfer").toXDR("base64"));
  assert.equal(argBase64({ address: account }), Address.fromString(account).toScVal().toXDR("base64"));
  assert.equal(argBase64({ address: contract }), Address.fromString(contract).toScVal().toXDR("base64"));
  assert.equal(argBase64({ u32: 7 }), nativeToScVal(7, { type: "u32" }).toXDR("base64"));
  assert.equal(argBase64({ u64: 1n << 40n }), nativeToScVal(1n << 40n, { type: "u64" }).toXDR("base64"));
  assert.equal(argBase64({ i128: -(10n ** 20n) }), nativeToScVal(-(10n ** 20n), { type: "i128" }).toXDR("base64"));
});

test("the site asks for the same USDC transfers and desk events as the console and the archive", () => {
  assert.deepEqual(webTransfersInto(stellar.usdc, contract), transfersInto(contract));
  const desk = StrKey.encodeContract(Buffer.alloc(32, 9));
  assert.deepEqual(webDeskAbout(desk, contract), deskAbout(desk, contract));
});

test("the SDK reads the site's transactions the same: a call too dear for its own fee field, in a fee bump, and an account that hands over its XLM", () => {
  const key = Keypair.random();
  const network = hash(Buffer.from(stellar.networkPassphrase!));
  const sign = (payload: Uint8Array) => ({ hint: key.signatureHint(), signature: key.sign(hash(Buffer.from(payload))) });
  const signed = (tx: Transaction | FeeBumpTransaction) => assert.ok(key.verify(tx.hash(), Buffer.from(tx.signatures[0].signature.value)), "signed over the hash the SDK computes");
  const inner = transaction({ source: key.publicKey(), contract, fn: "open", args: [{ u32: 7 }], fee: 0, seq: 5n, maxTime: 2_000_000_000n });
  const fee = 13_026_000_000n; // 1,302.6 XLM: more than the 429 a transaction's own field holds
  const bump = feeBump(key.publicKey(), fee, inner, [sign(signaturePayload(network, inner))]);
  const read = TransactionBuilder.fromXDR(envelope(bump, [sign(signaturePayload(network, bump, true))], true), stellar.networkPassphrase!);
  assert.ok(read instanceof FeeBumpTransaction);
  assert.equal(read.fee, fee.toString());
  assert.equal(read.feeSource, key.publicKey());
  assert.equal(read.innerTransaction.fee, "0");
  assert.equal(read.innerTransaction.sequence, "5");
  signed(read);
  signed(read.innerTransaction);

  const given = merge({ source: key.publicKey(), to: account, fee: 10_000, seq: 6n, maxTime: 2_000_000_000n });
  const merged = TransactionBuilder.fromXDR(envelope(given, [sign(signaturePayload(network, given))]), stellar.networkPassphrase!) as Transaction;
  assert.deepEqual(merged.operations, [{ type: "accountMerge", destination: account }]);
  assert.deepEqual([merged.source, merged.fee, merged.sequence, merged.timeBounds?.maxTime], [key.publicKey(), "10000", "6", "2000000000"]);
  signed(merged);
});
