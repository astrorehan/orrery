// The desk and its keeper, without a key or a network.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { StrKey, contract, xdr } from "@stellar/stellar-sdk";
import { hubId, loadDeployments } from "../config.ts";
import { Keeper, batches, decodePage, enc, parsePlan, type Payout } from "../desk.ts";

const owner = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 3));
const treasury = StrKey.encodeContract(Buffer.alloc(32, 8));

test("the desk's Rust tests run the deployed hub", () => {
  const wasm = fs.readFileSync(new URL("../../contracts/desk/testdata/orrery_hub.wasm", import.meta.url));
  assert.equal(createHash("sha256").update(wasm).digest("hex"), loadDeployments().hub?.wasmHash);
});

// XDR from the desk's spec, also for CI where the TypeScript job builds no wasm.
const cardXdr =
  "AAAAEQAAAAEAAAAEAAAADwAAAAVhYm91dAAAAAAAAA4AAAACz4AAAAAAAA8AAAAEZ29hbAAAAAoAAAAAAAAABWvHXi1jEAAAAAAADwAAAARraW5kAAAADwAA" +
  "AARwb29sAAAADwAAAARuYW1lAAAADgAAAAFBAAAA";
const payoutsXdr =
  "AAAAEAAAAAEAAAACAAAAEQAAAAEAAAAHAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAQAAAAAAAAAAAAAAADwAAAAVjb3VudAAAAAAAAAMAAAABAAAADwAA" +
  "AANkdWUAAAAABQAAAAAAAAAAAAAADwAAAAVldmVyeQAAAAAAAAUAAAAAAAAAAAAAAA8AAAAFbGFiZWwAAAAAAAAOAAAAA2ZlZQAAAAAPAAAAB21heF9mZWUA" +
  "AAAACgAAAAAAAAAAAAAAAAAAAAAAAAAPAAAABXBheWVlAAAAAAAAEAAAAAEAAAACAAAADwAAAAdTdGVsbGFyAAAAABIAAAAAAAAAAAMDAwMDAwMDAwMDAwMD" +
  "AwMDAwMDAwMDAwMDAwMDAwMDAAAAEQAAAAEAAAAHAAAADwAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAAAAAAAAAeIIAAAADwAAAAVjb3VudAAAAAAAAAMAAAAC" +
  "AAAADwAAAANkdWUAAAAABQAAAAgAAAAAAAAADwAAAAVldmVyeQAAAAAAAAUAAAAAAAFRgAAAAA8AAAAFbGFiZWwAAAAAAAAOAAAAA3RpcAAAAAAPAAAAB21h" +
  "eF9mZWUAAAAACgAAAAAAAAAAAAAAAAAPQkAAAAAPAAAABXBheWVlAAAAAAAAEAAAAAEAAAACAAAADwAAAARDY3RwAAAAEQAAAAEAAAACAAAADwAAAAdhZGRy" +
  "ZXNzAAAAAA0AAAAgBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUAAAAPAAAABmRvbWFpbgAAAAAAAwAAAAY=";

test("Card and Payout encode as the desk's spec says, for both kinds of Party", () => {
  const card = { name: "A", about: "π", kind: "pool", goal: 10n ** 20n };
  const to = { domain: 6, address: Buffer.alloc(32, 5) };
  const payouts: Payout[] = [
    { label: "fee", payee: { tag: "Stellar", address: owner }, amount: 1n << 70n, max_fee: 0n, due: 0n, every: 0n, count: 1 },
    { label: "tip", payee: { tag: "Cctp", to }, amount: 123400n, max_fee: 1000000n, due: 1n << 35n, every: 86400n, count: 2 },
  ];
  const a = enc.card(card).toXDR("base64");
  const b = xdr.ScVal.scvVec(payouts.map(enc.payout)).toXDR("base64");
  assert.equal(a, cardXdr);
  assert.equal(b, payoutsXdr);
  const file = new URL("../../target/wasm32v1-none/release/orrery_desk.wasm", import.meta.url);
  if (fs.existsSync(file)) {
    const spec = contract.Spec.fromWasm(fs.readFileSync(file));
    const lines = payouts.map((p) => ({ ...p, payee: { tag: p.payee.tag, values: [p.payee.tag === "Stellar" ? owner : to] } }));
    assert.equal(a, spec.funcArgsToScVals("describe", { treasury, card })[1].toXDR("base64"));
    assert.equal(b, spec.funcArgsToScVals("plan", { treasury, payouts: lines })[1].toXDR("base64"));
  }
});

test("a name cut short in a burn's hook still leaves the page readable", () => {
  const who = { address: Buffer.alloc(32, 7), domain: 6 };
  const id = 1n << 63n;
  const p = decodePage({
    state: {
      now: 1n, d: 0n, pockets: [], flights: [], obligations: [], owner, tips_owed: 0n, vault_balance: 2n,
      params: { min_move: 0n, epsilon: 0n, kappa: 0n, fee_budget: 0n, tip_budget: 0n, tip_rate_ppm: 0n, tip_cap: 0n },
      budget: { day: 0n, fee_left: 0n, tip_left: 0n },
    },
    card: { name: Buffer.from("Club"), about: "", kind: "cash", goal: 0n },
    givers: { list: [{ name: Buffer.from([65, 0xe2, 0x82]), who: ["Cctp", who], total: 2n, at: 1n }], others: 0n },
    labels: { [String(id)]: Buffer.from("Prize") },
  });
  assert.equal(p.state.owner, owner);
  assert.equal(p.card.name, "Club");
  assert.deepEqual(p.givers.list, [{ who: { tag: "Cctp", to: who }, name: "A�", total: 2n, at: 1n }]);
  assert.equal(p.labels.get(id), "Prize");
});

const line = { to: owner, amount: "12.5", label: "Prize" };
const evm = `0x${"ab".repeat(20)}@base`;

test("a plan keeps exact stroops and dates, including the desk's zero for now", () => {
  const now = 1_750_000_000n;
  const dates = [undefined, "now", "+2m", "+2h", "+3d", "2026-01-01", "2026-01-01T01:00:00+01:00"];
  const payouts = parsePlan(dates.map((due) => ({ ...line, due })), now);
  assert.deepEqual(payouts.map((p) => p.due), [0n, 0n, now + 120n, now + 7200n, now + 259200n, 1767225600n, 1767225600n]);
  assert.deepEqual(payouts[0], { label: "Prize", payee: { tag: "Stellar", address: owner }, amount: 125_000_000n, max_fee: 0n, due: 0n, every: 0n, count: 1 });
  const [tiny] = parsePlan([{ ...line, to: treasury, amount: "0.0000001" }]);
  assert.equal(tiny.amount, 1n);
  assert.deepEqual(tiny.payee, { tag: "Stellar", address: treasury });
});

test("a standing order to Base includes the forwarding fee on every instalment", () => {
  const [p] = parsePlan([{ ...line, to: evm, amount: "12.345678", every: "30d", count: 3 }]);
  assert.deepEqual(p.payee, { tag: "Cctp", to: { domain: 6, address: Buffer.from("00".repeat(12) + "ab".repeat(20), "hex") } });
  assert.equal(p.amount, 123456780n);
  assert.equal(p.max_fee, 1_000_000n);
  assert.equal(p.every, 30n * 86400n);
  assert.equal(p.count, 3);
});

test("a malformed plan names the line and the mistake before anyone signs", () => {
  for (const value of [null, {}, [], Array(17).fill(line)]) assert.throws(() => parsePlan(value), /JSON array of 1 to 16/);
  const bad = (fields: object, why: RegExp) => assert.throws(() => parsePlan([line, { ...line, ...fields }]), why);
  bad({ du: "+2h" }, /payout 2: unknown field "du"/);
  bad({ label: "π".repeat(25) }, /payout 2: label.*48 bytes/);
  for (const to of ["G" + "A".repeat(55), "C…", "0x123@base", "base:0x" + "ff".repeat(20)]) bad({ to }, /payout 2: to must be/);
  bad({ to: evm.replace("base", "missing") }, /payout 2: no chain config chains\/missing.json/);
  bad({ to: evm, amount: "0.0000001" }, /payout 2: .*6 decimals/);
  bad({ amount: 1.5 }, /payout 2: amount.*decimal/);
  for (const amount of ["0", "-1", "1".repeat(40)]) bad({ amount }, /payout 2: amount must be positive/);
  for (const amount of ["1e3", "0.00000001"]) bad({ amount }, /payout 2: not a USDC amount/);
  for (const due of ["+0m", "+1", "2", "2027-02-30", "maybe", 0, null]) bad({ due }, /payout 2: due must be/);
  for (const count of ["2", 0, 1.5, 10001]) bad({ count }, /payout 2: count/);
  bad({ count: 3 }, /payout 2: .*both every and a count/);
  bad({ every: "3d" }, /payout 2: .*both every and a count/);
  bad({ every: "31d", count: 2 }, /payout 2: every must be/);
});

const [local, abroad] = parsePlan([line, { ...line, to: evm }]);

test("payouts keep their order and leave room for burn events and return values", () => {
  const later = { ...abroad, due: 1n };
  const sizes = (lines: Payout[]) => batches(lines, 0n).map((group) => group.length);
  assert.deepEqual(sizes(Array(16).fill(later)), [16]);
  assert.deepEqual(sizes(Array(16).fill(local)), [8, 8]);
  assert.deepEqual(sizes(Array(16).fill(abroad)), [4, 4, 4, 4]);
  const mixed = [local, abroad, later, later, local, abroad, abroad, local];
  assert.deepEqual(sizes(mixed), [6, 2]);
  assert.deepEqual(batches(mixed, 0n).flat(), mixed);
});

// A desk's clock in seconds, advanced by hand. The ledger is five seconds behind.
function setup(names: string[]) {
  let second = 0;
  const lines: string[] = [];
  const reads: [string, number][] = [];
  const sends: [string, bigint[], number][] = [];
  const due = new Map<string, bigint[]>();
  const batches: number[] = [];
  const failures = new Set<number>();
  const stuck = new Set<bigint>();
  const listed: number[] = [];
  const keeper = new Keeper({
    async treasuries(from, limit) {
      listed.push(from);
      return names.slice(from, from + limit);
    },
    async obligations(batch) {
      batches.push(second);
      for (const t of batch) reads.push([t, second]);
      if (failures.has(second)) throw new Error("read failed");
      return new Map(batch.map((t) => {
        const { payee } = t === "abroad" ? abroad : local;
        return [t, (due.get(t) ?? []).map((at, i) => ({ id: BigInt(i + 1), due: at, payee }))];
      }));
    },
    async pay(t, ids) {
      sends.push([t, ids, second]);
      if (t === "fails") throw new Error("payment failed");
      return { hash: "tx", result: ids.filter((id) => !stuck.has(id)) };
    },
  }, (l) => lines.push(l), () => (second + 5) * 1000);
  const until = async (end: number) => {
    while (second <= end) {
      await keeper.tick();
      await keeper.tick(); // even a faster loop has the same budget
      second++;
    }
  };
  return { until, lines, reads, sends, due, batches, failures, stuck, listed };
}

test("the keeper skips the Pilot's hub, sleeps until a due date and finds new treasuries", async () => {
  const names = [hubId(), "idle", "far", "soon"];
  const k = setup(names);
  k.due.set("far", [86400n]);
  k.due.set("soon", [95n, 95n, 96n]);
  await k.until(5);
  names.push("new");
  k.due.set("idle", [10n]); // approved after the keeper's first look
  await k.until(96);
  assert.deepEqual(k.listed, [0, 4]);
  assert.deepEqual(k.reads, [["idle", 1], ["far", 1], ["soon", 1], ["new", 61], ["soon", 95]]);
  assert.deepEqual(k.sends, [["soon", [1n, 2n], 96]]);
  k.due.delete("soon");
  await k.until(300);
  assert.deepEqual(k.sends[1], ["idle", [1n], 242]);
  assert.equal(k.reads.filter(([t]) => t === "far").length, 2);
  assert.ok(!k.reads.some(([t]) => t === hubId()));
});

test("failed reads, failed transactions and stuck payees leave the others their turns", async () => {
  const k = setup(["fails", "works"]);
  k.failures.add(61);
  k.due.set("fails", [0n]);
  k.due.set("works", [0n, 0n]);
  k.stuck.add(1n);
  await k.until(55);
  assert.deepEqual(k.sends, [["fails", [1n], 2], ["works", [1n, 2n], 7]]);
  assert.ok(k.lines.some((l) => l.includes("paid #2")));
  k.due.set("works", [0n]);
  await k.until(180);
  for (const msg of ["read failed", "payment failed", "could not be paid"]) assert.equal(k.lines.filter((l) => l.includes(msg)).length, 1, msg);
  for (const t of ["fails", "works"]) {
    const times = k.reads.filter(([name]) => name === t).map(([, at]) => at);
    assert.ok(times.length >= 2);
    assert.ok(times.slice(1).every((at, i) => at - times[i] >= 60));
  }
  k.stuck.clear();
  await k.until(220);
  assert.ok(k.lines.some((l) => l.includes("works paid #1")), "a refusal is still retried");
});

test("the keeper sends every batch and remembers refusals across batches", async () => {
  const k = setup(["local", "abroad"]);
  k.due.set("local", Array(9).fill(0n));
  k.due.set("abroad", Array(9).fill(0n));
  k.stuck.add(1n);
  k.stuck.add(9n);
  await k.until(59);
  assert.deepEqual(k.sends.map(([t, ids]) => [t, ids.length]), [["local", 8], ["local", 1], ["abroad", 4], ["abroad", 4], ["abroad", 1]]);
  await k.until(119);
  assert.equal(k.lines.filter((l) => l.includes("could not be paid")).length, 4);
});

test("a long list is paged and shares one RPC budget, including payment attempts", async () => {
  const names = Array.from({ length: 400 }, (_, i) => String(i));
  const k = setup(names);
  for (const t of names.slice(0, 3)) k.due.set(t, [0n]);
  await k.until(59);
  assert.ok(k.listed.length > 1);
  assert.ok(k.batches.length + k.listed.length + k.sends.length * 5 <= 60);
  assert.equal(k.sends.length, 3);
  await k.until(110);
  assert.equal(new Set(k.reads.map(([t]) => t)).size, names.length);
  k.due.clear();
  k.due.set("399", [120n]);
  await k.until(420);
  assert.ok(k.sends.some(([t]) => t === "399"), "a payout planned after the first look is paid within five minutes");
});
