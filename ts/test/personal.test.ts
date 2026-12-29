import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { Keypair } from "@stellar/stellar-sdk";
import { commandOf, policyOf, proofFor, type AgentPolicy } from "../../web/src/data/agentProtocol.ts";
import { loadDeployments } from "../config.ts";
import { U, type HubState, type PocketView } from "../hub.ts";
import { keeperPermission } from "../desk.ts";
import { readAssignments } from "../personal/assignments.ts";
import { transferCall } from "../personal/chain.ts";
import { OwnerAccess, type Verifier } from "../personal/auth.ts";
import { AgentStore, MUSE_PER_DAY } from "../personal/database.ts";
import { agentServer } from "../personal/http.ts";
import { decide } from "../personal/muse.ts";
import { describeOperation, inspect } from "../personal/policy.ts";
import { AgentWorker, type WorkerIO } from "../personal/worker.ts";

const treasury = loadDeployments().hub!.contractId;
const owner = Keypair.random().publicKey();
const stranger = Keypair.random().publicKey();
const base = 1_800_000_000_000;
const hash = "a".repeat(64);
const policy: AgentPolicy = {
  name: "Rent", minimum: "1", maximum: "5", mode: "auto", payouts: true, transfers: false,
  networks: [27], reviewAbove: "", instructions: "Rent first",
};
const save = (p = policy) => ({ action: "save" as const, policy: p, revision: "" });
function memory(t: TestContext, capacity = 10) {
  const store = new AgentStore(":memory:", capacity);
  t.after(() => store.close());
  return store;
}

function reading(): HubState {
  return {
    owner, now: BigInt(base / 1000), vault_balance: 10n * U, tips_owed: 0n, pockets: [{ e: 10n * U } as PocketView],
    d: 0n, frozen: false, notice: 0n, recovery: 0n, proposals: [],
    params: { min_move: U, epsilon: U, kappa: 0n, fee_budget: 0n, tip_budget: 0n, tip_rate_ppm: 0n, tip_cap: 0n },
    budget: { day: 0n, fee_left: 0n, tip_left: 0n },
    flights: [], obligations: [{
      id: 1n, due: BigInt(base / 1_000), amount: 4n * U, max_fee: U, payee: { tag: "Stellar", address: stranger }, every: 60n, left: 2,
    }],
  };
}

function fixture(t: TestContext, options: Partial<AgentPolicy> = {}, file?: AgentStore) {
  const store = file ?? memory(t);
  const clock = { now: base };
  const st = reading();
  const view = store.apply(treasury, owner, save({ ...policy, ...options }), base)!;
  const stats = { sends: 0, calls: 0, confirms: 0 };
  const io: WorkerIO = {
    async read() { return st; },
    async decide(_, r) { stats.calls++; return { operation: r.options[0], reason: "Ready." }; },
    async send(_id, _state, _operation, mark) { mark(hash); stats.sends++; return "sent"; },
    async confirm() { stats.confirms++; return "sent"; },
  };
  const step = (seconds: number) => { clock.now += seconds * 1000; st.now += BigInt(seconds); };
  const current = () => store.get(treasury)!.view;
  const worker = new AgentWorker(store, io, () => clock.now);
  return { store, view, st, stats, io, worker, current, step, clock };
}

test("agent policies reject malformed amounts, controls, empty scopes and unknown commands", () => {
  for (const fields of [
    { name: "" }, { name: "a\nb" }, { minimum: "-4" }, { maximum: "1,000.00" }, { maximum: "0" },
    { reviewAbove: "9" }, { networks: [27, 27] }, { networks: [] }, { payouts: false }, { instructions: "x".repeat(401) },
    { transfers: true }, { mode: "pay" }, { mode: "review", reviewAbove: "2" }, { transfers: 1 },
  ]) assert.equal(policyOf({ ...policy, ...fields }), undefined);
  assert.equal(commandOf({ action: "sign", revision: "abc" }), undefined);
  assert.deepEqual(commandOf(save()), save());
});

test("a signature binds the origin, treasury, owner, exact policy, revision and one-time challenge", async () => {
  const guard = loadDeployments().agentGuard!.contractId;
  const challenge = { id: "a".repeat(64), until: 100, expires: base };
  const proof = await proofFor(guard, treasury, owner, save(), challenge);
  assert.equal(proof.call.fn, "agent_auth");
  for (const next of [
    await proofFor(guard, treasury, owner, save({ ...policy, maximum: "9" }), challenge),
    await proofFor(guard, treasury, owner, { ...save(), revision: "1".repeat(32) }, challenge),
    await proofFor(guard, treasury, stranger, save(), challenge),
    await proofFor(guard, treasury, owner, save(), { ...challenge, id: "b".repeat(64) }),
    await proofFor(guard, guard, owner, save(), challenge),
  ]) assert.notDeepEqual(next.digest, proof.digest);
});

test("only the current owner gets access, challenges expire, fail closed and cannot race or replay", async t => {
  const store = memory(t);
  let now = base;
  let active = owner;
  const verifier: Verifier = {
    async owner() { return active; }, async ledger() { return 99; },
    async verify(_, sig) { return sig.toString() === "valid"; },
  };
  const access = new OwnerAccess(store, "Muse", verifier, () => now);
  const ask = (who = owner) => access.challenge({ owner: who, treasury, command: save() });
  const commit = (id: string, sig = "valid") => access.commit({ id, signature: Buffer.from(sig).toString("base64") });
  await assert.rejects(ask(stranger), { status: 403 });
  const bad = await ask();
  await assert.rejects(commit(bad.id, "invalid"), { status: 403 });
  await assert.rejects(commit(bad.id), { status: 401 });
  const old = await ask();
  now += 120_001;
  await assert.rejects(commit(old.id), { status: 401 });
  const good = await ask();
  const [a, b] = await Promise.allSettled([commit(good.id), commit(good.id)]);
  assert.equal(a.status, "fulfilled");
  assert.equal(b.status, "rejected");
  assert.ok(a.value.token);
  assert.equal((await access.status(a.value.token)).agent?.policy.name, "Rent");
  await assert.rejects(commit((await ask()).id), { status: 409 });
  active = stranger;
  await assert.rejects(access.status(a.value.token), { status: 403 });
  assert.equal(store.get(treasury), undefined);
});

test("the API rejects cross-origin calls, unsigned reads, wrong methods and oversized bodies", async t => {
  const service = agentServer(new OwnerAccess(memory(t), null), { origins: ["https://useorrery.xyz"], healthy: () => true });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  t.after(() => { service.close(); service.closeAllConnections(); });
  const address = service.address();
  assert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port + "/v1/";
  const req = (origin: string, body = "{}") => fetch(url + "status", { method: "POST", headers: { origin, "Content-Type": "application/json" }, body });
  assert.equal((await req("https://example.org")).status, 403);
  assert.equal((await req("https://useorrery.xyz")).status, 401);
  assert.equal((await req("https://useorrery.xyz", "x".repeat(13000))).status, 413);
  assert.equal((await fetch(url + "commit")).status, 404);
  const health = await fetch(url + "health");
  assert.equal(health.status, 200);
  assert.match(health.headers.get("cache-control")!, /no-store/);
});

test("agent capacity is transactional and stale edits cannot overwrite a pause or deletion", t => {
  const store = memory(t, 1);
  const first = store.apply(treasury, owner, save(), base)!;
  assert.throws(() => store.apply("other", owner, save(), base), { status: 409 });
  const paused = store.apply(treasury, owner, { action: "pause", revision: first.revision }, base)!;
  assert.throws(() => store.apply(treasury, owner, { ...save(), revision: first.revision }, base), { status: 409 });
  store.apply("other", owner, save(), base);
  assert.throws(() => store.apply(treasury, owner, { action: "resume", revision: paused.revision }, base), { status: 409 });
  store.apply(treasury, owner, { action: "remove", revision: paused.revision }, base);
  assert.equal(store.get(treasury), undefined);
});

test("the daily Muse budget survives deleting a setup and resets only on the next UTC day", t => {
  const store = memory(t);
  const at = 40 * 86_400_000;
  for (let i = 0; i < MUSE_PER_DAY; i++) assert.equal(store.reserveMuse(treasury, at + i * 60_000), 0);
  const view = store.apply(treasury, owner, save(), at)!;
  store.apply(treasury, owner, { action: "remove", revision: view.revision }, at);
  assert.equal(store.reserveMuse(treasury, at + 3_600_000), at + 86_400_000);
  assert.equal(store.reserveMuse(treasury, at + 86_400_000), 0);
});

test("switching treasuries cannot bypass the global daily provider limit", t => {
  const store = memory(t, 1);
  const at = 40 * 86_400_000;
  for (let i = 0; i < MUSE_PER_DAY; i++) assert.equal(store.reserveMuse(String(i), at), 0);
  assert.equal(store.reserveMuse("next", at), at + 86_400_000);
});

test("a transfer authorizes only the worker's exact move nested under the guard", () => {
  const worker = Keypair.random().publicKey();
  const call = transferCall(treasury, owner, worker, "vault", "base", 25n * U);
  assert.match(describeOperation({ kind: "transfer", from: "vault", to: "arc", total: "1000000", fee: "0" }), /from Stellar to Arc testnet/);
  assert.ok("invokeHostFunctionOp" in call.body);
  const payload = JSON.parse(JSON.stringify(call.body.invokeHostFunctionOp));
  assert.deepEqual(payload.auth, [{
    credentials: "source_account",
    root_invocation: {
      function: { contract_fn: { contract_address: treasury, function_name: "move_funds",
        args: [{ address: worker }, { symbol: "vault" }, { symbol: "base" }, { i128: String(25n * U) }] } },
      sub_invocations: [],
    },
  }]);
});

test("a low balance stays current while identical watch alerts call Muse only once", async t => {
  const { worker, st, io, stats, step, current } = fixture(t, { minimum: "20", mode: "watch" });
  st.obligations = [];
  io.decide = async () => { stats.calls++; return { reason: "Watch only." }; };
  await worker.tick(treasury);
  st.pockets[0].e = 3n * U;
  step(3600);
  await worker.tick(treasury);
  assert.match(current().message, /has 3 USDC/);
  assert.equal(stats.calls, 1);
  assert.equal(stats.sends, 0);
});

test("shared helpers yield only the tasks an owner assigned, including a pause and a last-second change", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orrery-ownership-"));
  const file = join(dir, "agents.db");
  const store = new AgentStore(file);
  const helpers = readAssignments(file);
  try {
    const { assigned } = helpers;
    const early = await keeperPermission(treasury, assigned);
    assert.ok(early);
    const first = store.apply(treasury, owner, save({ ...policy, mode: "review" }), base)!;
    assert.throws(early, /assigned payouts/);
    assert.equal(assigned(treasury, "payouts"), owner);
    assert.equal(assigned(treasury, "transfers"), undefined);
    assert.equal(assigned("different", "payouts"), undefined);
    assert.equal(await keeperPermission(treasury, assigned, async () => reading()), undefined);
    assert.ok(await keeperPermission(treasury, assigned, async () => ({ ...reading(), owner: stranger })));
    const paused = store.apply(treasury, owner, { action: "pause", revision: first.revision }, base)!;
    assert.equal(assigned(treasury, "payouts"), owner);
    const changed = store.apply(treasury, owner, { ...save({ ...policy, transfers: true, payouts: false, networks: [27, 6] }), revision: paused.revision }, base)!;
    assert.equal(assigned(treasury, "transfers"), owner);
    assert.equal(assigned(treasury, "payouts"), undefined);
    const watch = store.apply(treasury, owner, { ...save({ ...policy, mode: "watch" }), revision: changed.revision }, base)!;
    assert.equal(assigned(treasury, "transfers"), undefined);
    assert.equal(assigned(treasury, "payouts"), undefined);
    store.apply(treasury, owner, { action: "remove", revision: watch.revision }, base);
    assert.equal(assigned(treasury, "payouts"), undefined);
  } finally {
    helpers.close();
    store.close();
    rmSync(dir, { recursive: true });
  }
});

test("the server checks due time, funding, fees, networks and outstanding rewards", () => {
  const st = reading();
  const available = (p = policy) => inspect(treasury, st, p).options.length;
  assert.equal(available(), 1);
  assert.equal(available({ ...policy, maximum: "4.999999" }), 0);
  assert.equal(available({ ...policy, networks: [6] }), 0);
  st.obligations[0].due++;
  assert.equal(available(), 0);
  st.obligations[0].due--;
  st.tips_owed = 5n * U + 1n;
  assert.equal(available(), 0);
});

test("no action on an empty plan, a stale ledger or a watch-only policy, even with a bad model", async t => {
  const { worker, stats, st, current } = fixture(t, { mode: "watch" });
  const open = st.obligations;
  st.obligations = [];
  await worker.tick(treasury);
  assert.equal(stats.calls, 0);
  st.obligations = open;
  st.now -= 90n;
  await worker.tick(treasury);
  assert.match(current().issue!, /fresh/);
  st.now += 90n;
  await worker.tick(treasury);
  assert.equal(stats.sends, 0);
  assert.match(current().issue!, /outside/);
});

test("auto mode serializes checks, re-reads before sending and records a confirmed transaction", async t => {
  const { worker, stats, current } = fixture(t);
  await Promise.all([worker.tick(treasury), worker.tick(treasury)]);
  await worker.tick(treasury);
  assert.deepEqual(stats, { sends: 1, calls: 1, confirms: 0 });
  assert.equal(current().history[0].kind, "sent");
  assert.equal(current().history[0].hash, hash);
});

test("an above-threshold proposal requires a fresh matching owner decision", async t => {
  const { worker, stats, current, store, clock } = fixture(t, { reviewAbove: "4" });
  await worker.tick(treasury);
  const { pending, revision } = current();
  assert.ok(pending);
  assert.equal(stats.sends, 0);
  assert.throws(() => store.apply(treasury, owner, { action: "allow", revision, proposal: "wrong" }, clock.now), { status: 409 });
  store.apply(treasury, owner, { action: "allow", revision, proposal: pending.id }, clock.now);
  await worker.tick(treasury);
  assert.equal(stats.sends, 1);
  assert.equal(current().pending, null);
  assert.throws(() => store.apply(treasury, owner, { action: "allow", revision, proposal: pending.id }, clock.now), { status: 409 });
});

test("a declined or expired action cannot be used later", async t => {
  const { worker, store, current, stats, clock, step, st } = fixture(t, { mode: "review" });
  await worker.tick(treasury);
  const first = current();
  store.apply(treasury, owner, { action: "decline", revision: first.revision, proposal: first.pending!.id }, clock.now);
  step(61);
  await worker.tick(treasury);
  assert.equal(current().pending, null);
  st.obligations[0].due++;
  await worker.tick(treasury);
  const next = current();
  assert.ok(next.pending);
  step(901);
  assert.throws(() => store.apply(treasury, owner, { action: "allow", revision: next.revision, proposal: next.pending!.id }, clock.now), { status: 409 });
  await worker.tick(treasury);
  assert.equal(stats.sends, 0);
});

test("a pause while waiting for Muse or just before broadcast prevents submission", async t => {
  for (const at of ["muse", "broadcast"]) {
    const { store, view, worker, io, stats, current } = fixture(t);
    const stop = () => store.apply(treasury, owner, { action: "pause", revision: view.revision }, base);
    if (at === "muse") io.decide = async (_, r) => { stop(); return { operation: r.options[0], reason: "Late." }; };
    else io.send = async (_id, _st, _op, record) => { stop(); record(hash); stats.sends++; return "sent"; };
    await worker.tick(treasury);
    assert.equal(stats.sends, 0);
    assert.equal(current().active, false);
  }
});

test("a different owner, payment already sent or failed model blocks the pending operation", async t => {
  for (const outcome of ["owner", "paid", "error", "injected"]) {
    const { store, worker, io, st, stats } = fixture(t);
    io.decide = async (_, r) => {
      if (outcome === "owner") st.owner = stranger;
      if (outcome === "paid") st.obligations[0].due++;
      if (outcome === "error") throw new Error("provider down");
      const op = r.options[0];
      return { operation: outcome === "injected" ? { ...op, total: "99999999999" } : op, reason: "Changed." };
    };
    await worker.tick(treasury);
    assert.equal(stats.sends, 0);
    if (outcome === "owner") assert.equal(store.get(treasury), undefined);
  }
});

test("a restart reconciles the recorded hash without another submission", async t => {
  const dir = mkdtempSync(join(tmpdir(), "orrery-agent-"));
  const file = join(dir, "agents.db");
  const first = new AgentStore(file);
  const { worker, io, stats } = fixture(t, {}, first);
  io.send = async (_id, _st, _op, record) => { record(hash); stats.sends++; throw new Error("No reply."); };
  await worker.tick(treasury);
  assert.equal(first.get(treasury)?.sending?.hash, hash);
  first.close();
  const second = new AgentStore(file);
  try {
    await new AgentWorker(second, io, () => base + 10_000).tick(treasury);
    assert.equal(second.get(treasury)?.view.history[0].kind, "sent");
    assert.equal(stats.sends, 1);
    assert.equal(stats.confirms, 1);
  } finally {
    second.close();
    rmSync(dir, { recursive: true });
  }
});

test("the private MCP session hides recipients and rejects arbitrary tools and extra arguments", async () => {
  const cfg = { key: "unused", model: "unit", url: "https://example.org" };
  const readingNow = inspect(treasury, reading(), policy);
  function pick(name: string, args: object) {
    return decide(cfg, policy, readingNow, async (_config, body) => {
      assert.ok(!JSON.stringify(body).includes(stranger));
      return { role: "assistant", content: null, tool_calls: [{ id: "x", type: "function", function: { name, arguments: JSON.stringify(args) } }] };
    });
  }
  const answer = { choice: "1", reason: "A due payout." };
  assert.equal((await pick("choose_action", answer)).operation?.kind, "payout");
  await assert.rejects(pick("orrery_move_funds", answer));
  await assert.rejects(pick("choose_action", { ...answer, recipient: stranger }));
  await assert.rejects(pick("choose_action", { ...answer, choice: "2" }));
});
