// How the site writes amounts (web/src/data/format.ts): a value that is not
// zero never reads as zero.

import { test } from "node:test";
import assert from "node:assert/strict";
import { usdc, weighted } from "../../web/src/data/format.ts";

test("usdc keeps the decimals a value needs", () => {
  assert.equal(usdc(0n), "0.00");
  assert.equal(usdc(99_450_550n), "9.95");
  assert.equal(usdc(1_000_000n), "0.10");
  assert.equal(usdc(100_000n), "0.0100");
  assert.equal(usdc(1_000n), "0.0001");
  assert.equal(usdc(6n), "0.0000006", "dust shows every decimal");
  assert.equal(usdc(-6n), "-0.0000006");
  assert.equal(usdc(6n, 2), "0.00", "an explicit precision is kept");
});

test("weighted values below one stroop are not zero", () => {
  assert.equal(weighted(0n), "0.00");
  assert.equal(weighted(6n * 10_000n), "0.0000006");
  assert.equal(weighted(5_000n), "< 0.0000001");
});
