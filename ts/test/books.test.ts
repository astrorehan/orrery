// The books against the chains (web/src/data/books.ts), as the Treasury page
// and `npm run books` read them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { books, type BookPocket } from "../../web/src/data/books.ts";

const pockets: BookPocket[] = [
  { name: "vault", e: 122_400_006n, kind: { tag: "Vault" } },
  { name: "arc", e: 52_586_900n, kind: { tag: "Spoke" } },
  { name: "base", e: 30_000_000n, kind: { tag: "Spoke" } },
  { name: "yield", e: 210_230_937n, kind: { tag: "Venue" } },
];
const tips = 300_017n;

test("at rest, each pocket matches its own contract; the vault also holds the tips it owes", () => {
  const chain: Record<string, bigint> = { vault: 122_700_023n, arc: 52_586_900n, base: 30_000_000n, yield: 210_230_937n };
  const lines = books(pockets, [], tips, (p) => chain[p.name]);
  assert.deepEqual(lines.map((l) => l.state), ["match", "match", "match", "match"]);
  assert.equal(lines[0].counted, 122_700_023n, "the vault's count includes the tips owed");
});

test("money paid into a spoke since its last receipt, a flight and an unknown balance are named", () => {
  const chain: Record<string, bigint | undefined> = { vault: 122_700_023n, arc: 72_586_900n, base: 20_000_000n, yield: undefined };
  const lines = books(pockets, [{ from: 0, to: 2 }], tips, (p) => chain[p.name]);
  assert.deepEqual(lines.map((l) => l.state), ["flight", "paid-in", "flight", "unknown"]);
  assert.equal(lines[1].diff, 20_000_000n);
});

test("anything else is a difference: a spoke short of its count, a vault off by one stroop", () => {
  const chain: Record<string, bigint> = { vault: 122_700_022n, arc: 52_586_890n, base: 30_000_000n, yield: 210_230_937n };
  const lines = books(pockets, [], tips, (p) => chain[p.name]);
  assert.deepEqual(lines.map((l) => [l.state, l.diff]), [["differs", -1n], ["differs", -10n], ["match", 0n], ["match", 0n]]);
});
