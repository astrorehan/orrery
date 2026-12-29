// The Pilot's TypeScript laws decide like the contract. The numbers below are
// the ones the Rust world tests assert for the same treasury
// (contracts/hub/src/test/hub_unit.rs, World::demo).

import { test } from "node:test";
import assert from "node:assert/strict";
import { BPS, U, UNBOUNDED, type Band, type HubState, type PocketView, type Route } from "../hub.ts";
import { bestMove, checkMove, owedAndNextDue, plan, wholeUnits, type Due, type Side } from "../laws.ts";

const band = (lo: number, hi: number, floor = 0, weight = 1, sla = 0): Band => ({
  lo: BigInt(lo) * U,
  hi: hi < 0 ? UNBOUNDED : BigInt(hi) * U,
  floor: BigInt(floor) * U,
  weight_bps: BigInt(weight) * BPS,
  lead_secs: 10_800n,
  sla_secs: BigInt(sla),
});
const route = (out: number, home: number): Route => ({ max_fee_out: BigInt(out), max_fee_home: BigInt(home), cap: 1_000_000n * U });
const book = { pushed_min: 0n, recalled: 0n, seq: 0n, bal: 0n, in_min_total: 0n, out_total: 0n, last_report: 0n };

function pocket(index: number, name: string, b: Band, r: Route, e: bigint, w = e): PocketView {
  const dev = (e < b.lo ? b.lo - e : 0n) + (b.hi !== UNBOUNDED && e > b.hi ? e - b.hi : 0n);
  return {
    index,
    name,
    kind: index === 0 ? { tag: "Vault" } : { tag: "Spoke", spoke: { domain: index, address: Buffer.alloc(32) } },
    band: b,
    route: r,
    e,
    w,
    owed: 0n,
    lo_eff: b.lo,
    hi_eff: b.hi,
    dev: dev * b.weight_bps,
    suspense: 0n,
    backlog: 0n,
    quarantined: false,
    impaired: false,
    book,
  };
}

/** World::demo(): vault 400k (band 100k-250k), arc, base 20k short, eth. */
function demo(): HubState {
  const pockets = [
    pocket(0, "vault", band(100_000, 250_000, 25_000), route(0, 0), 400_000n * U),
    pocket(1, "arc", band(0, 50_000, 0, 1, 300), route(0, 0), 0n),
    pocket(2, "base", band(20_000, 100_000, 0, 1, 2400), route(500_000, 300_000), 0n),
    pocket(3, "eth", band(0, 30_000, 0, 2, 2400), route(1_000_000, 500_000), 0n),
  ];
  return {
    now: 1_766_000_000n,
    d: pockets.reduce((s, p) => s + p.dev, 0n),
    pockets,
    flights: [],
    obligations: [],
    params: { min_move: 1000n * U, epsilon: U, kappa: 10n, fee_budget: 100n * U, tip_budget: 50n * U, tip_rate_ppm: 10n, tip_cap: U },
    budget: { day: 0n, fee_left: 100n * U, tip_left: 50n * U },
    frozen: false,
    tips_owed: 0n,
    vault_balance: 400_000n * U,
    owner: "",
    notice: 0n,
    recovery: 0n,
    proposals: [],
  };
}

test("a push is quoted exactly as the contract quotes it", () => {
  const q = plan(demo(), 0, 2, 20_000n * U + 500_000n);
  assert.notEqual(typeof q, "number");
  if (typeof q === "number") return;
  assert.equal(q.credit, 20_000n * U);
  assert.equal(q.fee, 500_000n);
  // 20,000.05 off the vault's excess plus 20,000 off base's deficit, weighted.
  assert.equal(q.gain, (20_000n * U + 500_000n + 20_000n * U) * BPS);
  assert.equal(q.tip, 4_000_005n);
  assert.equal(q.deadline, 1_766_000_000n + 2400n);
});

test("refusals come in the contract's order", () => {
  const st = demo();
  assert.equal(plan(st, 0, 9, U), 101);
  assert.equal(plan(st, 1, 1, U), 102);
  assert.equal(plan({ ...st, frozen: true }, 0, 2, U), 411);
  assert.equal(plan(st, 0, 2, 9n), 405, "below one CCTP unit rounds to zero");
  assert.equal(plan(st, 0, 2, 999n * U), 401);
  assert.equal(plan({ ...st, budget: { ...st.budget, fee_left: 0n } }, 0, 2, 20_000n * U), 403);
  assert.equal(plan(st, 0, 2, 380_000n * U), 402);
  assert.equal(plan(st, 1, 0, 1_000n * U), 402, "arc has nothing to send");
  assert.equal(plan(st, 0, 1, 200_000n * U), 301, "overshooting arc's band and the vault's floor band");
});

test("time rules: 407 for a payout ahead, 406 for money still in flight", () => {
  const st = demo();
  // base counts 150k, but only 20k of it has landed; the vault is 50k short.
  st.pockets[2] = pocket(2, "base", band(20_000, 100_000, 0, 1, 2400), route(500_000, 300_000), 150_000n * U, 20_000n * U);
  st.pockets[0] = pocket(0, "vault", band(100_000, 250_000, 25_000), route(0, 0), 50_000n * U);
  // A good move out of base that needs more than its landed 20k.
  assert.equal(plan(st, 2, 0, 30_000n * U), 406);
  // A payout due in 10 minutes: base's 40-minute rail cannot cover it.
  st.obligations = [{ id: 1n, payee: { tag: "Stellar", address: "" }, amount: U, max_fee: 0n, due: st.now + 600n, every: 0n, left: 1 }];
  assert.equal(plan(st, 2, 0, 10_000n * U), 407);
  // A payroll whose current instalment is overdue: the next one, an hour on, is what the rail must beat.
  st.obligations = [{ id: 2n, payee: { tag: "Stellar", address: "" }, amount: U, max_fee: 0n, due: st.now - 3_000n, every: 3_600n, left: 3 }];
  assert.equal(plan(st, 2, 0, 10_000n * U), 407);
  // Its last instalment, overdue: nothing is ahead, so the same move is quoted.
  st.obligations = [{ id: 2n, payee: { tag: "Stellar", address: "" }, amount: U, max_fee: 0n, due: st.now - 3_000n, every: 3_600n, left: 1 }];
  assert.equal(typeof plan(st, 2, 0, 10_000n * U), "object");
});

test("each move law at its exact edge, with the numbers of laws_props.rs", () => {
  const params = { min_move: 10n * U, epsilon: U, kappa: 10n, fee_budget: U, tip_budget: 0n, tip_rate_ppm: 0n, tip_cap: 0n };
  const b = (lo: bigint, hi: bigint): Band => ({ lo, hi, floor: 50n * U, weight_bps: BPS, lead_secs: 0n, sla_secs: 600n });
  const NOW = 1_000_000n;
  const ok = (p: Side, q: Side, credit: bigint, fee: bigint) => checkMove(params, params.fee_budget, NOW, p, q, credit, fee);
  const calm: Side = { band: b(0n, 100n * U), e: 100n * U, w: 100n * U, owed: 0n, backlog: 0n };
  const shortBy = (gap: bigint): Side => ({ band: b(500n * U, UNBOUNDED), e: 500n * U - gap, w: 500n * U - gap, owed: 0n, backlog: 0n });
  assert.deepEqual(ok(calm, shortBy(U), 10n * U, 0n), { gain: U * BPS, required: U * BPS }, "a gain of exactly epsilon is enough");
  assert.equal(ok(calm, shortBy(U - 1n), 10n * U, 0n), 301);
  const p: Side = { band: b(0n, 100n * U), e: 1_000n * U, w: 1_000n * U, owed: 0n, backlog: 0n };
  const dueIn = (secs: bigint): Side => ({ ...shortBy(500n * U), nextDue: NOW + secs });
  assert.equal(typeof ok(p, dueIn(1_200n), 400n * U, 0n), "object", "arriving exactly when due is in time");
  assert.equal(ok(p, dueIn(1_199n), 400n * U, 0n), 407);
  assert.equal(typeof ok({ ...p, w: 451n * U }, shortBy(500n * U), 400n * U, U), "object", "landed money down to the floor");
  assert.equal(ok({ ...p, w: 451n * U - 1n }, shortBy(500n * U), 400n * U, U), 406);
  assert.equal(typeof ok(p, shortBy(500n * U), 400n * U, U), "object", "the fee budget to its last stroop");
  assert.equal(ok(p, shortBy(500n * U), 400n * U, U + 1n), 403);
});

test("the backlog is absorbed before a credit counts", () => {
  const p = { band: band(0, -1), e: 100n * U, w: 100n * U, owed: 0n, backlog: 0n };
  const q = { band: band(50, 100), e: 0n, w: 0n, owed: 0n, backlog: 10n * U };
  const v = checkMove({ ...demo().params, min_move: U }, 100n * U, 0n, p, q, 30n * U, 0n);
  assert.deepEqual(v, { gain: 20n * U * BPS, required: U * BPS });
});

test("the greedy policy finds the move with the largest gain", () => {
  const st = demo();
  const c = bestMove(st)!;
  assert.ok(c);
  // Brute force over whole-USDC amounts for every pair.
  let best = 0n;
  for (let from = 0; from < 4; from++)
    for (let to = 0; to < 4; to++)
      for (let a = 0n; a <= 400_000n; a += 1_000n) {
        const q = plan(st, from, to, a * U);
        if (typeof q !== "number" && q.gain > best) best = q.gain;
      }
  assert.ok(c.quote.gain >= best, `greedy ${c.quote.gain} < brute force ${best}`);
});

test("a personal transfer stays inside both the approved route and the action limit", () => {
  const st = demo();
  const route = (from: number, to: number) => from === 0 && to === 2;
  assert.equal(bestMove(st, route, U), undefined);
  const choice = bestMove(st, route, 2000n * U)!;
  assert.deepEqual([choice.from, choice.to, choice.quote.amount], [0, 2, 2000n * U]);
  assert.equal(bestMove(st, () => false, 2000n * U), undefined);
});

test("amounts round down to whole CCTP units", () => {
  assert.equal(wholeUnits(123_456_789n), 123_456_780n);
  assert.equal(wholeUnits(-5n), -10n);
});

/** venue_unit.rs: World::demo() plus a venue `yield` banded 0..150k, capped at 120k per move. */
function withVenue(cap = 120_000n * U): HubState {
  const st = demo();
  const v = pocket(4, "yield", band(0, 150_000, 0, 1, 5), { max_fee_out: 0n, max_fee_home: 0n, cap }, 0n);
  st.pockets.push({ ...v, kind: { tag: "Venue", venue: "CVENUE" } });
  return st;
}

test("a venue trades only with the vault, free and capped", () => {
  const st = withVenue();
  const q = plan(st, 0, 4, 100_000n * U);
  assert.notEqual(typeof q, "number");
  if (typeof q === "number") return;
  assert.deepEqual([q.fee, q.credit, q.tip, q.deadline], [0n, 100_000n * U, U, st.now + 5n]);
  for (const [from, to] of [[4, 1], [1, 4], [2, 4], [4, 3]]) assert.equal(plan(st, from, to, 10_000n * U), 108);
  assert.equal(plan(st, 0, 4, 130_000n * U), 409);
  st.pockets[4] = { ...st.pockets[4], impaired: true };
  assert.equal(plan(st, 0, 4, 10_000n * U), 414, "the breaker refuses deposits");
});

test("the greedy policy fills a venue up to its route cap", () => {
  // Parking 140k (the cap) beats closing base's gap (a gain of 120,000.05).
  const c = bestMove(withVenue(140_000n * U))!;
  assert.deepEqual([c.from, c.to, c.quote.amount, c.quote.gain], [0, 4, 140_000n * U, 140_000n * U * BPS]);
});

test("a standing order counts every instalment it owes and points at the next one", () => {
  // laws_props.rs standing_order_numbers: 100 every hour from t = 1,000 (5 instalments), a one-off 7 at t = 20,000.
  const dues: Due[] = [[1_000n, 100n, 3_600n, 5], [20_000n, 7n, 0n, 1]];
  const at = (lead: bigint, now: bigint) => owedAndNextDue(dues, lead, now);
  assert.deepEqual(at(0n, 500n), [0n, 1_000n]);
  assert.deepEqual(at(3_600n, 500n), [100n, 1_000n]);
  assert.deepEqual(at(20_000n, 500n), [507n, 1_000n]);
  assert.deepEqual(at(0n, 5_000n), [200n, 8_200n]);
  assert.deepEqual(at(0n, 16_000n), [500n, 20_000n]);
  assert.deepEqual(at(0n, 25_000n), [507n, undefined]);
});
