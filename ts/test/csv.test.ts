// The site's CSV export (web/src/data/csv.ts): quoting, and no formulas.

import { test } from "node:test";
import assert from "node:assert/strict";
import { csv, csvCell } from "../../web/src/data/csv.ts";
import { usdcPlain } from "../../web/src/data/format.ts";

test("cells are quoted only when they must be", () => {
  assert.equal(csvCell("Moved 1.01 USDC"), "Moved 1.01 USDC");
  assert.equal(csvCell("Moved 1.01 USDC, Stellar → Arc"), '"Moved 1.01 USDC, Stellar → Arc"');
  assert.equal(csvCell('a "quote"'), '"a ""quote"""');
  assert.equal(csvCell("two\nlines"), '"two\nlines"');
  assert.equal(csv([["a", "b"], ["1", "2"]]), "a,b\r\n1,2\r\n");
  assert.equal(csvCell("landed in 2\u00a0min"), "landed in 2 min", "no-break spaces become plain");
});

test("a cell never reads as a formula, but a negative amount stays a number", () => {
  assert.equal(csvCell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
  assert.equal(csvCell("+1"), "'+1");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("-cmd"), "'-cmd");
  assert.equal(csvCell("-50.00"), "-50.00");
  assert.equal(csvCell("-50"), "-50");
});

test("amounts in files are plain decimals", () => {
  assert.equal(usdcPlain(0n), "0.00");
  assert.equal(usdcPlain(20_500_000n), "2.05");
  assert.equal(usdcPlain(12_345_678_912_345n), "1234567.8912345", "no grouping");
  assert.equal(usdcPlain(6n), "0.0000006");
  assert.equal(usdcPlain(-500_000_000n), "-50.00");
});
