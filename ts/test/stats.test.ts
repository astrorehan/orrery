// The measured numbers (web/src/data/stats.ts), from made-up events whose
// answers are known.

import { test } from "node:test";
import assert from "node:assert/strict";
import { combine, measured, median } from "../../web/src/data/stats.ts";
import type { ChainEvent } from "../../web/src/data/model.ts";

let n = 0;
function ev(t: number, tx: string, name: string, topics: unknown[], data: Record<string, unknown> = {}): ChainEvent {
  n++;
  return { id: String(n).padStart(19, "0"), ledger: n, closedAt: new Date(t * 1000).toISOString(), txHash: tx, name, topics: topics as ChainEvent["topics"], data: data as ChainEvent["data"] };
}
const moved = (t: number, tx: string, id: number, from: string, to: string) => ev(t, tx, "moved", ["G_MOVER"], { id: BigInt(id), from, to, amount: 1n });
const landed = (t: number, tx: string, id: number, onTime: boolean) => ev(t, tx, "landed", [BigInt(id)], { pocket: "x", on_time: onTime, tip: 0n });

const events: ChainEvent[] = [
  // A flight from before these events lands: it counts as late or not, but has no time.
  landed(1, "t0", 99, false),
  moved(0, "a", 1, "vault", "arc"),
  landed(20, "b", 1, true),
  // A venue move lands in the transaction that makes it.
  moved(30, "c", 2, "vault", "yield"),
  landed(30, "c", 2, true),
  moved(40, "d", 3, "arc", "vault"),
  landed(70, "e", 3, true),
  moved(100, "f", 4, "arc", "base"),
  landed(1100, "g", 4, false),
  moved(1200, "h", 5, "vault", "arc"),
  landed(1260, "i", 5, true),
  ev(1300, "j", "rejected", ["G_X", 101]),
  ev(1301, "k", "rejected", ["G_X", 301]),
  ev(1302, "l", "rejected", ["G_X", 402]),
  ev(1303, "m", "rejected", ["G_X", 402]),
  ev(1304, "n", "quarantined", ["base"], { reason: "late", flight: 4n }),
  // An older hub's event has no due time; a newer one says which instalment it paid.
  ev(1305, "o", "paid", [7n], { amount: 1n }),
  ev(1306, "p", "paid", [7n], { amount: 1n, due: 1296n }),
  ev(1306, "p2", "paid", [9n], { amount: 1n, due: 1310n }),
  ev(1307, "q", "vetoed", [8n]),
];

test("measured: flight times per rail and way, venue moves apart, refusals per law", () => {
  const m = measured(events);
  assert.equal(m.moves, 5);
  assert.equal(m.atOnce, 1);
  assert.deepEqual(
    m.rails.map((r) => [r.way, r.rail, r.landed, r.onTime, r.seconds]),
    [
      ["out", "arc", 2, 2, [20, 60]],
      ["home", "arc", 1, 1, [30]],
      ["across", "arc>base", 1, 0, [1000]],
    ],
  );
  assert.deepEqual([...m.refused].sort(), [[1, 1], [3, 1], [4, 2]]);
  assert.deepEqual([m.late, m.quarantines, m.paid, m.vetoed], [2, 1, 3, 1]);
  // Paid 10 s after it fell due. The hub never pays early; a due time after the event would count as 0.
  assert.deepEqual(m.paidAfter, [0, 10]);
  assert.deepEqual([m.from, m.to], [1, 1307]);
});

test("median takes the lower middle; combine merges hubs", () => {
  assert.equal(median([]), undefined);
  assert.equal(median([5]), 5);
  assert.equal(median([1, 2, 3, 4]), 2);
  const m = measured(events);
  const both = combine([m, m]);
  assert.equal(both.moves, 10);
  assert.deepEqual(both.rails[0].seconds, [20, 20, 60, 60]);
  assert.equal(both.refused.get(4), 4);
  assert.deepEqual(both.paidAfter, [0, 0, 10, 10]);
});
