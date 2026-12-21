// npm run verify (ts/verify.ts): the build versions read from a wasm, and the
// spoke's code compared around its immutables.

import { test } from "node:test";
import assert from "node:assert/strict";
import { compareRuntime, wasmMeta } from "../verify.ts";

const u32 = (n: number) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const xdrString = (s: string) => {
  const b = Buffer.from(s);
  return Buffer.concat([u32(b.length), b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
};
const leb = (n: number) => {
  const out: number[] = [];
  do {
    out.push((n & 0x7f) | (n >= 0x80 ? 0x80 : 0));
    n >>>= 7;
  } while (n > 0);
  return Buffer.from(out);
};
const custom = (name: string, payload: Buffer) => {
  const body = Buffer.concat([leb(name.length), Buffer.from(name), payload]);
  return Buffer.concat([Buffer.from([0]), leb(body.length), body]);
};
const entry = (key: string, val: string) => Buffer.concat([u32(0), xdrString(key), xdrString(val)]);

test("the build versions are read from the wasm's contractmetav0 sections", () => {
  const wasm = Buffer.concat([
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 1, 0, 0, 0]),
    Buffer.from([1, 1, 0]), // a type section with no types
    custom("padding", Buffer.alloc(300)), // a size that takes two LEB128 bytes
    custom("contractmetav0", Buffer.concat([entry("rsver", "1.100.1"), entry("rssdkver", "30.0.0#414dd7")])),
    custom("contractmetav0", entry("cliver", "30.0.1#f2a7b7")),
  ]);
  assert.deepEqual(wasmMeta(wasm), { rsver: "1.100.1", rssdkver: "30.0.0#414dd7", cliver: "30.0.1#f2a7b7" });
  assert.deepEqual(wasmMeta(wasm.subarray(0, 11)), {}, "no custom section");
  assert.throws(() => wasmMeta(Buffer.from("not wasm")), /not a wasm module/);
});

test("a spoke's code is the compiled code with its immutables filled in", () => {
  // Two immutables: A at bytes 2 and 10, B at byte 7 (one byte each, for the test).
  const refs = { 1: [{ start: 2, length: 1 }, { start: 10, length: 1 }], 2: [{ start: 7, length: 1 }] };
  const compiled = "0x6001" + "00" + "6002" + "6003" + "00" + "6004" + "00" + "f3";
  const onChain = "0x6001" + "aa" + "6002" + "6003" + "bb" + "6004" + "aa" + "f3";
  assert.deepEqual(compareRuntime(compiled, onChain, refs), { same: true, immutables: ["aa", "bb"] });
  assert.equal(compareRuntime(compiled, onChain.replace("6004", "6005"), refs).same, false, "one opcode differs");
  assert.equal(compareRuntime(compiled, onChain.replace(/aaf3$/, "ccf3"), refs).same, false, "one immutable, two values");
  assert.equal(compareRuntime(compiled, onChain + "00", refs).same, false, "longer");
  assert.equal(compareRuntime(compiled, "0x", refs).same, false, "no code at the address");
});
