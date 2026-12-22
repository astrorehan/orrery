// How the site writes amounts (web/src/data/format.ts): a value that is not
// zero never reads as zero.

import { test } from "node:test";
import assert from "node:assert/strict";
import { duration, usdc, usdc6Exact, usdcExact, weighted } from "../../web/src/data/format.ts";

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

test("an invoice's amount reads exactly as invoiced", () => {
  assert.equal(usdc6Exact(10_000n), "0.01", "not 0.0100");
  assert.equal(usdc6Exact(1_234_567n), "1.234567", "not rounded to 1.23");
  assert.equal(usdc6Exact(2_000_000n), "2.00");
  assert.equal(usdc6Exact(1n), "0.000001");
  assert.equal(usdc6Exact(12_345_678_900_000n), "12,345,678.90");
  // Past 2^53 units a float would round: the page must show what it charges.
  assert.equal(usdc6Exact(99_999_999_999_999_999n), "99,999,999,999.999999");
  assert.equal(usdc6Exact(123_456_789_012_123_457n), "123,456,789,012.123457");
  assert.equal(usdcExact(-1_234_567_890_123_456_789n), "-123,456,789,012.3456789");
  assert.equal(usdcExact(10_098_500n), "1.00985");
});

test("a duration never reads 60 min", () => {
  const d = (seconds: number) => duration(seconds).replace(/\u00a0/g, " ");
  assert.equal(d(12), "12 s");
  assert.equal(d(59.6), "1 min");
  assert.equal(d(90), "2 min");
  assert.equal(d(3_570), "1 h", "59.5 min");
  assert.equal(d(5 * 3600 + 59 * 60 + 40), "6 h");
  assert.equal(d(3600 + 30 * 60), "1 h 30 min");
  assert.equal(d(86_370), "1 d", "23 h 59.5 min");
  assert.equal(d(3 * 86_400), "3 d");
});

