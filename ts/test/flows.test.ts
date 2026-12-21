// The Treasury Graph's numbers (web/src/data/flows.ts), from made-up events
// whose answers are known.

import { test } from "node:test";
import assert from "node:assert/strict";
import { CUSTOMERS, MOVERS, PAYEES, balanceSeries, earned, flows, spokeInflows } from "../../web/src/data/flows.ts";
import type { ChainEvent, HubState, Pocket, PocketKind } from "../../web/src/data/model.ts";

const U = 10_000_000n;
let n = 0;

function ev(t: number, name: string, topics: unknown[], data: Record<string, unknown>): ChainEvent {
  n++;
  return {
    id: String(n).padStart(19, "0"),
    ledger: n,
    closedAt: new Date(t * 1000).toISOString(),
    txHash: `tx${n}`,
    name,
    topics: topics as ChainEvent["topics"],
    data: data as ChainEvent["data"],
  };
}

function pocket(index: number, name: string, kind: PocketKind, e: bigint): Pocket {
  const zero = { lo: 0n, hi: 0n, floor: 0n, weight_bps: 0n, lead_secs: 0n, sla_secs: 0n };
  return {
    index, name, kind, band: zero, route: { max_fee_out: 0n, max_fee_home: 0n, cap: 0n },
    e, w: e, owed: 0n, lo_eff: 0n, hi_eff: 0n, dev: 0n, suspense: 0n, backlog: 0n,
    quarantined: false, impaired: false,
    book: { pushed_min: 0n, recalled: 0n, seq: 0n, bal: 0n, in_min_total: 0n, out_total: 0n, last_report: 0n },
  };
}

function hub(now: number, yieldE: bigint): HubState {
  return {
    now: BigInt(now), d: 7n, flights: [], obligations: [], frozen: false, tips_owed: 0n, vault_balance: 0n,
    owner: "G", notice: 0n, recovery: 0n, proposals: [],
    params: { min_move: 0n, epsilon: 0n, kappa: 0n, fee_budget: 0n, tip_budget: 0n, tip_rate_ppm: 0n, tip_cap: 0n },
    budget: { day: 0n, fee_left: 0n, tip_left: 0n },
    pockets: [
      pocket(0, "vault", { tag: "Vault" }, 10n * U),
      pocket(1, "arc", { tag: "Spoke", domain: 26, address: "0x1" }, 2n * U),
      pocket(2, "base", { tag: "Spoke", domain: 6, address: "0x2" }, 3n * U),
      pocket(3, "yield", { tag: "Venue", address: "C" }, yieldE),
    ],
  };
}

const moved = (t: number, id: number, from: string, to: string, usdc: bigint) =>
  ev(t, "moved", ["G_MOVER"], { id: BigInt(id), from, to, amount: usdc, fee: 0n, credit: usdc, gain: 1n, tip: 0n, deadline: 0n });
const receipt = (t: number, pocket: string, seq: number, bal: bigint, inMin: bigint, out: bigint, fresh = true) =>
  ev(t, "receipt", [pocket], { seq: BigInt(seq), id: 0n, bal, in_min_total: inMin, out_total: out, fresh });

const events: ChainEvent[] = [
  ev(0, "pocket", ["yield"], { index: 3, kind: ["Venue", "C"] }),
  moved(10, 1, "vault", "yield", 28n * U),
  moved(20, 2, "vault", "arc", 3n * U),
  moved(30, 3, "arc", "base", 1n * U),
  receipt(40, "base", 1, 1n * U, 1n * U, 0n),
  checkpoint(50, 28n * U + 10_000n),
  moved(60, 4, "yield", "vault", 1n * U),
  // A customer paid 2 USDC on Base; a stale receipt changes nothing.
  receipt(70, "base", 3, 3n * U, 1n * U, 0n),
  receipt(71, "base", 2, 9n * U, 1n * U, 0n, false),
  ev(80, "paid", [5n], { payee: ["Stellar", "G_PAYEE"], amount: U / 4n, max_fee: 0n, due: 0n, left: 39 }),
  ev(90, "paid", [5n], { payee: ["Stellar", "G_PAYEE"], amount: U / 4n, max_fee: 0n, due: 0n, left: 38 }),
  // A supplier on Base: the hub burns the amount and its fee budget.
  ev(92, "paid", [6n], { payee: ["Cctp", { domain: 6, address: new Uint8Array(32).fill(0xab, 12) }], amount: U / 2n, max_fee: U / 10n, due: 0n, left: 7 }),
  ev(95, "tip_claimed", ["G_MOVER"], { amount: U / 20n }),
  ev(96, "inflow", [], { source_domain: 0, sender: new Uint8Array(32), amount: U }),
];

function checkpoint(t: number, yieldE: bigint): ChainEvent {
  return ev(t, "checkpoint", [], {
    d: 5n, vault_balance: 0n, tips_owed: 0n,
    pockets: [
      { pocket: "vault", e: 9n * U, lo: 0n, hi: 0n },
      { pocket: "arc", e: 2n * U, lo: 0n, hi: 0n },
      { pocket: "base", e: 1n * U, lo: 0n, hi: 0n },
      { pocket: "yield", e: yieldE, lo: 0n, hi: 0n },
    ],
  });
}

const edge = (f: ReturnType<typeof flows>, from: string, to: string) => f.edges.find((e) => e.from === from && e.to === to);

test("a spoke's receipts give what customers paid it, and stale receipts are ignored", () => {
  assert.deepEqual(spokeInflows(events), [{ pocket: "base", amount: 2n * U, at: 70 }]);
});

test("flows: moves, a spoke-to-spoke move through the vault, payouts, tips and inflows", () => {
  const f = flows(events, hub(100, 27n * U + 30_000n));
  assert.equal(edge(f, "vault", "yield")?.amount, 28n * U);
  assert.equal(edge(f, "yield", "vault")?.amount, 1n * U);
  assert.equal(edge(f, "vault", "arc")?.amount, 3n * U);
  // arc → base passes through the vault.
  assert.equal(edge(f, "arc", "vault")?.amount, 1n * U);
  assert.equal(edge(f, "vault", "base")?.amount, 1n * U);
  assert.equal(edge(f, "arc", "base"), undefined);
  assert.equal(edge(f, CUSTOMERS, "base")?.amount, 2n * U);
  assert.equal(edge(f, CUSTOMERS, "vault")?.amount, 1n * U);
  // 0.25 + 0.25 to a Stellar payee, 0.5 + a 0.1 fee budget to Base.
  assert.deepEqual([edge(f, "vault", PAYEES)?.amount, edge(f, "vault", PAYEES)?.count], [U / 2n + U / 2n + U / 10n, 3]);
  assert.equal(f.payoutFees, U / 10n);
  assert.equal(f.paidOut.get("6:0x" + "ab".repeat(20)), U / 2n);
  assert.equal(edge(f, "vault", MOVERS)?.amount, U / 20n);
  assert.equal(f.moved, 33n * U);
  assert.equal(f.moves, 4);
  assert.equal(f.paidOut.get("G_PAYEE"), U / 2n);
  assert.equal(f.paidIn.get("base"), 2n * U);
  // Largest first.
  assert.equal(f.edges[0].amount, 28n * U);
});

test("flows: a window leaves out what happened before it", () => {
  const f = flows(events, hub(100, 27n * U), 65);
  assert.equal(edge(f, "vault", "yield"), undefined);
  assert.equal(edge(f, CUSTOMERS, "base")?.amount, 2n * U);
  assert.equal(f.moves, 0);
});

test("flows: a redirected spoke-to-spoke move stops in the vault", () => {
  const f = flows([...events, ev(97, "redirected", [3n], { intended: "base", received: U })], hub(100, 0n));
  assert.equal(edge(f, "arc", "vault")?.amount, 1n * U);
  assert.equal(edge(f, "vault", "base"), undefined);
});

test("venue interest: from registration, from the last checkpoint, or unknown", () => {
  // Now 27.003: 28 in, 1 out, so 0.003 earned since registration.
  const now = hub(100, 27n * U + 30_000n);
  assert.equal(earned(events, now).get("yield"), 30_000n);
  // From the checkpoint at t=50 (28.001): 27.003 − 28.001 + 1 = 0.002.
  assert.equal(earned(events, now, 55).get("yield"), 20_000n);
  // A window that starts after registration but before any checkpoint has no known start.
  assert.equal(earned(events, now, 5).has("yield"), false);
  // A window that starts before registration starts from zero.
  assert.equal(earned(events.slice(1), now, -5).has("yield"), false);
  assert.equal(earned(events, now, -5).get("yield"), 30_000n);
});

test("balances: one point per checkpoint, grouped, then the live state", () => {
  const points = balanceSeries(events, hub(100, 27n * U));
  assert.equal(points.length, 2);
  assert.deepEqual([points[0].t, points[0].vault, points[0].spoke, points[0].venue, points[0].d], [50, 9n * U, 3n * U, 28n * U + 10_000n, 5n]);
  assert.equal(points[1].live, true);
  assert.deepEqual([points[1].t, points[1].vault, points[1].spoke, points[1].venue], [100, 10n * U, 5n * U, 27n * U]);
});

// USDC sent straight to the hub: transfer events (topics: from, to, asset).
const transfer = (t: number, from: string, data: Record<string, unknown>) => ev(t, "transfer", [from, "C_HUB", "USDC:G_ISSUER"], data);

test("flows: USDC sent straight to the vault counts as paid in; a venue's payback does not", () => {
  const more = [
    ...events,
    transfer(97, "G_FUNDER", { value: 40n * U }),
    // A payee with a muxed id: the amount sits in a map.
    transfer(98, "C_OLD_HUB", { amount: 4n * U, to_muxed_id: 7n }),
    // The venue paying back the 1 USDC withdrawal, already counted as a move.
    transfer(99, "C", { value: 1n * U }),
  ];
  const f = flows(more, hub(100, 27n * U));
  assert.equal(f.direct, 44n * U);
  assert.equal(f.paidIn.get("vault"), 1n * U + 44n * U);
  assert.deepEqual([edge(f, CUSTOMERS, "vault")?.amount, edge(f, CUSTOMERS, "vault")?.count], [45n * U, 3]);
  assert.equal(edge(f, "yield", "vault")?.amount, 1n * U);
  // A window after them leaves them out.
  assert.equal(flows(more, hub(100, 27n * U), 99.5).direct, 0n);
});
