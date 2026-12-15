// The Pilot's TypeScript laws decide like the contract. The numbers below are
// the ones the Rust world tests assert for the same treasury
// (contracts/hub/src/test/hub_unit.rs, World::demo).

import { test } from "node:test";
import assert from "node:assert/strict";
import { BPS, U, UNBOUNDED, type Band, type HubState, type PocketView, type Route } from "../hub.ts";
import { bestMove, checkMove, plan, wholeUnits } from "../laws.ts";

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
  st.obligations = [{ id: 1n, payee: { tag: "Stellar", address: "" }, amount: U, max_fee: 0n, due: st.now + 600n }];
  assert.equal(plan(st, 2, 0, 10_000n * U), 407);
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

test("amounts round down to whole CCTP units", () => {
  assert.equal(wholeUnits(123_456_789n), 123_456_780n);
  assert.equal(wholeUnits(-5n), -10n);
});
