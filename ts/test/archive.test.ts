// seedArchive (ts/archive.ts): what the Pages workflow keeps from one run to
// the next, so a week with no commit leaves no gap in the public archive.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { seedArchive, type Archive } from "../archive.ts";
import { writeAtomic } from "../config.ts";
import type { Payment, PaymentArchive } from "../../web/src/data/payments.ts";

const HUB_A = "C" + "A".repeat(55);
const HUB_B = "C" + "B".repeat(55);
const ARC = "0x" + "c3".repeat(20);

function dirs(): { seed: string; own: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orrery-seed-"));
  const seed = path.join(root, "seed");
  const own = path.join(root, "own");
  fs.mkdirSync(seed);
  fs.mkdirSync(own);
  return { seed, own };
}
const write = (dir: string, name: string, v: unknown) => fs.writeFileSync(path.join(dir, name), JSON.stringify(v));
const read = <T>(dir: string, name: string): T => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
const hub = (id: string, to: number, events: number): Archive => ({
  hub: id,
  from: 10,
  to,
  gaps: [],
  events: Array.from({ length: events }, (_, i) => ({ id: String(i).padStart(19, "0"), ledger: 10 + i, ledgerClosedAt: "", txHash: "", topic: [], value: "" })),
});
const pay = (block: number, seq: number | null, spoke = "arc"): Payment => ({ spoke, block, tx: `0x${block}`, log: 0, at: block, payer: "0x1", ref: "0x00", amount6: "1", seq });

test("a hub's archive read further replaces this one; one read less far does not", () => {
  const { seed, own } = dirs();
  write(seed, `${HUB_A}.json`, hub(HUB_A, 200, 5));
  write(own, `${HUB_A}.json`, hub(HUB_A, 100, 3));
  write(seed, `${HUB_B}.json`, hub(HUB_B, 200, 5));
  write(own, `${HUB_B}.json`, hub(HUB_B, 300, 6));
  const lines: string[] = [];
  seedArchive(seed, own, (l) => lines.push(l));
  assert.deepEqual([read<Archive>(own, `${HUB_A}.json`).to, read<Archive>(own, `${HUB_A}.json`).events.length], [200, 5]);
  assert.deepEqual([read<Archive>(own, `${HUB_B}.json`).to, read<Archive>(own, `${HUB_B}.json`).events.length], [300, 6]);
  assert.equal(lines.length, 1);
});

test("a hub's archive the commit lacks is taken; files that are not archives are not", () => {
  const { seed, own } = dirs();
  write(seed, `${HUB_A}.json`, hub(HUB_A, 200, 2));
  write(seed, `${HUB_B}.json`, hub(HUB_A, 900, 2)); // names another hub inside
  write(seed, "notes.json", { to: 1e9 });
  fs.writeFileSync(path.join(seed, "broken.json"), "{");
  seedArchive(seed, own, () => {});
  assert.deepEqual(fs.readdirSync(own).sort(), [`${HUB_A}.json`]);
});

test("payments are merged, and each spoke counts as read to the later block of the two", () => {
  const { seed, own } = dirs();
  const mine: PaymentArchive = {
    spokes: { arc: { address: ARC, from: 1, to: 1000 }, base: { address: "0xba5e", from: 1, to: 5000 } },
    payments: [pay(990, null), pay(4000, 2, "base")],
  };
  const earlier: PaymentArchive = {
    // Arc read further, and the payment at 990 has since been counted; Base read less far.
    spokes: { arc: { address: ARC, from: 1, to: 2000 }, base: { address: "0xba5e", from: 1, to: 3000 }, op: { address: "0x0p", from: 1, to: 50 } },
    payments: [pay(990, 7), pay(1500, null), pay(40, 1, "op")],
  };
  write(own, "payments.json", mine);
  write(seed, "payments.json", earlier);
  seedArchive(seed, own, () => {});
  const out = read<PaymentArchive>(own, "payments.json");
  assert.deepEqual(Object.fromEntries(Object.entries(out.spokes).map(([k, v]) => [k, v.to])), { arc: 2000, base: 5000, op: 50 });
  assert.deepEqual(out.payments.map((p) => [p.spoke, p.block, p.seq]), [["op", 40, 1], ["arc", 990, 7], ["arc", 1500, null], ["base", 4000, 2]]);
});

test("a spoke at another address keeps its own blocks and payments", () => {
  const { seed, own } = dirs();
  write(own, "payments.json", { spokes: { arc: { address: ARC, from: 1, to: 100 } }, payments: [pay(50, 1)] });
  write(seed, "payments.json", { spokes: { arc: { address: "0xold", from: 1, to: 900 } }, payments: [pay(800, 3)] });
  seedArchive(seed, own, () => {});
  const out = read<PaymentArchive>(own, "payments.json");
  assert.deepEqual([out.spokes.arc.address, out.spokes.arc.to, out.payments.length], [ARC, 100, 1]);
});

test("no earlier copy: nothing changes", () => {
  const { own } = dirs();
  seedArchive(path.join(own, "missing"), own, () => {});
  assert.deepEqual(fs.readdirSync(own), []);
});

test("a state file is written whole or not at all", () => {
  const { own } = dirs();
  const file = path.join(own, "state.json");
  writeAtomic(file, "old", 0o600);
  writeAtomic(file, "new", 0o600);
  assert.equal(fs.readFileSync(file, "utf8"), "new");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // A write that cannot finish (the name is taken by a directory) leaves what was there, and no temporary file.
  const blocked = path.join(own, "blocked");
  fs.mkdirSync(blocked);
  fs.writeFileSync(path.join(blocked, "inside"), "x");
  assert.throws(() => writeAtomic(blocked, "new"));
  assert.ok(fs.statSync(blocked).isDirectory());
  assert.deepEqual(fs.readdirSync(own).sort(), ["blocked", "state.json"]);
});
