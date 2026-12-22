// Public testnet evidence, checked offline against the actual signed calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import sample from "../../demo/bill.json" with { type: "json" };
import { deliveryOf } from "../../web/src/data/cctp.ts";
import { event } from "../../web/src/data/events.ts";
import { billTrail } from "../bill.ts";
import recorded from "../../demo/bill-delivery.json" with { type: "json" };
import type { Archive } from "../archive.ts";

const book: Archive = JSON.parse(fs.readFileSync(new URL(`../../web/public/archive/${sample.treasury}.json`, import.meta.url), "utf8"));
const events = book.events.map(event);

test("the public bill balances and the signed calls distinguish the owner from the guest", () => {
  assert.equal(book.hub, sample.treasury);
  const { gifts, owner, sender, amount, total, fee, payee, paid } = billTrail(sample.desk, events);
  assert.notEqual(owner, sender);
  assert.deepEqual(gifts.map(g => g.data.who), [["Stellar", owner], ["Stellar", sender]]);
  assert.deepEqual(gifts.map(g => g.data.amount), [5_600_000n, 5_500_000n]);
  assert.deepEqual([amount, total, fee, payee.domain], [10_100_000n, 11_100_000n, 1_000_000n, 6]);
  assert.equal(recorded.payment, paid.txHash);
  const received = deliveryOf(recorded.messages, payee, total / 10n);
  assert.equal(received?.amount6, 1_010_000n);
  assert.match(received!.tx!, /^0x[0-9a-f]{64}$/);
});

test("the bill check catches missing, duplicated and misreported contributions", () => {
  const gift = events.find(e => e.name === "put_in")!;
  const transfer = events.find(e => e.name === "transfer" && e.txHash === gift.txHash)!;
  assert.throws(() => billTrail(sample.desk, events.filter(e => e !== transfer)), /Missing USDC transfer/);
  assert.throws(() => billTrail(sample.desk, events.filter(e => e !== gift)), /Missing contribution/);
  assert.throws(() => billTrail(sample.desk, [gift, ...events]), /Repeated contribution/);
  assert.throws(() => billTrail(sample.desk, events.map(e => e !== gift ? e : { ...e, data: { ...e.data, amount: 1n } })), /differs from the transfer/);
  const renamed = events.map(e => e !== gift ? e : { ...e, data: { ...e.data, name: "Another name" } });
  assert.throws(() => billTrail(sample.desk, renamed), /Different call arguments/);
});

test("a payment different from the approval or an archive different from the signed plan fails", () => {
  const wrong = (name: string) => events.map(e => e.name !== name ? e : { ...e, data: { ...e.data, amount: 1n } });
  assert.throws(() => billTrail(sample.desk, wrong("paid")), /Payment changed/);
  assert.throws(() => billTrail(sample.desk, wrong("obligation")), /Payment changed/);
  assert.throws(() => billTrail(sample.desk, events.map(e => e.name !== "obligation" ? e : { ...e, txHash: "0".repeat(64) })), /Different transaction ID/);
  const altered = events.map(e => e.name === "paid" || e.name === "obligation" ? { ...e, data: { ...e.data, payee: ["Cctp", { domain: 6, address: new Uint8Array(32) }] } } : e);
  assert.throws(() => billTrail(sample.desk, altered), /Different call arguments/);
});
