// Which treasuries the relayer and the Pilot serve, and how much they spend on others'.

import { test } from "node:test";
import assert from "node:assert/strict";
import { evmChain, hubId } from "../config.ts";
import { Allowance, Fleet, NOBODY, VAULT_CODE, VAULT_CODE_V1, vaultAt, vaultsOf, type FleetClient, type Registered } from "../fleet.ts";
import { contract32 } from "../stellar.ts";

const A = "CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK";
const B = "CAM4O6LBMEU47LE2XQGS2TRJ5F3XMMLQ2H6NXBQWL7FIMYO6DTKMQKHV";
const on = (hub: string, name: string): Registered => ({ name, domain: evmChain(name).domain, address: vaultAt(evmChain(name), hub) });

test("only a vault of this code, for this treasury, on a known network is served", () => {
  const arc = on(A, "arc");
  assert.deepEqual(vaultsOf(A, [arc]).map((v) => [v.hub, v.name, v.address]), [[A, "arc", arc.address]]);
  assert.deepEqual(vaultsOf(B, [arc]), [], "another treasury's vault");
  assert.deepEqual(vaultsOf(A, [{ ...arc, address: "0x00000000000000000000000000000000deadbeef" }]), [], "a contract the owner wrote");
  assert.deepEqual(vaultsOf(A, [{ ...arc, domain: evmChain("base").domain }]), [], "its address on another network");
  assert.deepEqual(vaultsOf(A, [{ ...arc, domain: 99 }]), [], "a network the agents do not know");
});

test("a vault put up from the first code is still served, as what it is", () => {
  const chain = evmChain("arc");
  const old: Registered = { name: "arc", domain: chain.domain, address: vaultAt(chain, A, VAULT_CODE_V1) };
  assert.notEqual(old.address, vaultAt(chain, A));
  assert.deepEqual(vaultsOf(A, [old]).map((v) => [v.address, v.code === VAULT_CODE_V1]), [[old.address, true]]);
  assert.deepEqual(vaultsOf(A, [on(A, "arc")]).map((v) => v.code === VAULT_CODE), [true]);
  assert.deepEqual(vaultsOf(B, [old]), [], "another treasury's");
});

test("a treasury is served from its first network on, and each vault is new once", async () => {
  const desk = Array.from({ length: 40 }, (_, i) => (i === 3 ? hubId() : i === 5 ? A : i === 35 ? B : `other ${i}`));
  const spokes = new Map<string, Registered[]>(desk.map((hub) => [hub, []]));
  let asked = 0;
  const client: FleetClient = {
    treasuries: async (from, limit) => (asked++, desk.slice(from, from + limit)),
    registered: async (hubs) => new Map(hubs.map((hub) => [hub, spokes.get(hub)!])),
  };
  const fleet = new Fleet(hubId(), client);
  const own = fleet.vaults.length;
  assert.deepEqual(await fleet.refresh(), []);
  assert.equal(asked, 2, "reads the desk's list to its end");
  spokes.set(B, [on(B, "arc")]);
  assert.deepEqual((await fleet.refresh()).map((v) => v.hub), [B]);
  spokes.set(B, [on(B, "arc"), on(B, "base")]);
  spokes.set(A, [on(A, "op")]);
  assert.deepEqual((await fleet.refresh()).map((v) => `${v.hub === A ? "A" : "B"} ${v.name}`), ["A op", "B base"]);
  assert.deepEqual(await fleet.refresh(), []);
  assert.deepEqual(fleet.hubs, [hubId(), B, A], "its own treasury first");
  assert.equal(fleet.vaults.length, own + 3);
  assert.equal(fleet.byHub32(contract32(A)), A);
  assert.equal(fleet.byHub32(contract32(desk[5]).replace(/.$/, "0")), undefined);
});

test("a demo that carries one treasury's messages serves no other", async () => {
  const fleet = new Fleet(hubId(), NOBODY);
  assert.deepEqual(await fleet.refresh(), []);
  assert.deepEqual(fleet.hubs, [hubId()]);
});

test("what is spent on others' treasuries has a limit that starts again each day", () => {
  const day = 86_400_000;
  const spent = { day: 0 };
  const allowance = new Allowance(spent);
  for (let i = 0; i < 3; i++) {
    assert.ok(allowance.left("arc", 3, day));
    allowance.count("arc");
  }
  assert.ok(!allowance.left("arc", 3, day + 1));
  assert.ok(allowance.left("base", 3, day + 1), "each on its own");
  assert.ok(!new Allowance(JSON.parse(JSON.stringify(spent))).left("arc", 3, day + 2), "a restart does not reset it");
  assert.ok(allowance.left("arc", 3, 2 * day));
});
