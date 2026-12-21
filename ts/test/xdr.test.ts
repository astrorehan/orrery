// The site's own XDR writer (web/src/data/xdr.ts) against the Stellar SDK:
// the event filters it sends must match the topics the RPC stores.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Address, Keypair, StrKey, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { argBase64, transfersInto as webTransfersInto } from "../../web/src/data/xdr.ts";
import { transfersInto } from "../stellar.ts";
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

test("the site asks for the same USDC transfers as the console and the archive", () => {
  assert.deepEqual(webTransfersInto(stellar.usdc, contract), transfersInto(contract));
});
