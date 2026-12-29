// The MCP server speaks the protocol and checks types only: everything about
// whether a move is allowed is left to the hub. These cases need no network.

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseUsdc, plainUsdc } from "../cctp.ts";
import { handle, TOOLS } from "../mcp.ts";

const call = (id: number, method: string, params?: Record<string, unknown>) => handle({ jsonrpc: "2.0", id, method, params });

test("initialize echoes a supported protocol version and falls back to the newest", async () => {
  const known = (await call(1, "initialize", { protocolVersion: "2025-03-26" })) as { result: { protocolVersion: string; serverInfo: { name: string } } };
  assert.equal(known.result.protocolVersion, "2025-03-26");
  assert.equal(known.result.serverInfo.name, "orrery");
  const unknown = (await call(2, "initialize", { protocolVersion: "1999-01-01" })) as { result: { protocolVersion: string } };
  assert.equal(unknown.result.protocolVersion, "2025-06-18");
});

test("lists the five tools, none of which can name an address", async () => {
  const r = (await call(3, "tools/list")) as { result: { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] } };
  assert.deepEqual(
    r.result.tools.map((t) => t.name),
    ["orrery_state", "orrery_best_move", "orrery_quote_move", "orrery_move_funds", "orrery_claim_tips"],
  );
  for (const t of r.result.tools) assert.ok(!Object.keys(t.inputSchema.properties).some((k) => /address|recipient|payee/i.test(k)));
  assert.equal(TOOLS.length, 5);
});

test("a read-only client can inspect and quote but cannot dispatch either signing tool", async () => {
  const read = (method: string, name?: string) => handle({ jsonrpc: "2.0", id: 1, method, params: { name } }, true);
  const list = await read("tools/list") as { result: { tools: { name: string }[] } };
  assert.deepEqual(list.result.tools.map(t => t.name), ["orrery_state", "orrery_best_move", "orrery_quote_move"]);
  for (const name of ["orrery_move_funds", "orrery_claim_tips"]) {
    const answer = await read("tools/call", name) as { error: { code: number } };
    assert.equal(answer.error.code, -32602);
  }
});

test("an outside address is not a pocket name, so it never reaches the chain", async () => {
  const r = (await call(4, "tools/call", {
    name: "orrery_move_funds",
    arguments: { from: "vault", to: "GDZFPU3AGV2F4BYI7TJSWNY7554WBMSC7OD5OKUUFWFZI7OR66COQIIF", amount: "9" },
  })) as { result: { isError: boolean; content: { text: string }[] } };
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /not a pocket name/);
});

test("notifications get no answer; unknown methods and tools get JSON-RPC errors", async () => {
  assert.equal(await handle({ jsonrpc: "2.0", method: "notifications/initialized" }), undefined);
  assert.deepEqual(((await call(5, "nope")) as { error: { code: number } }).error.code, -32601);
  assert.deepEqual(((await call(6, "tools/call", { name: "orrery_drain" })) as { error: { code: number } }).error.code, -32602);
});

test("USDC amounts parse exactly and print without grouping", () => {
  assert.equal(parseUsdc("12.5"), 125_000_000n);
  assert.equal(parseUsdc("-50"), -500_000_000n);
  assert.equal(parseUsdc("0.0000001"), 1n);
  assert.throws(() => parseUsdc("1e3"));
  assert.throws(() => parseUsdc("0.00000001"));
  assert.throws(() => parseUsdc("all"));
  assert.equal(plainUsdc(99_450_550n), "9.945055");
  assert.equal(plainUsdc(10_000_000n), "1");
  assert.equal(plainUsdc(-5n), "-0.0000005");
});

test("an amount that is not one is the caller's mistake, named as such, and never reaches the chain", async () => {
  for (const amount of ["all", "1e3", "", "1".repeat(40)]) {
    const r = (await call(7, "tools/call", { name: "orrery_quote_move", arguments: { from: "vault", to: "arc", amount } })) as { result: { isError: boolean; content: { text: string }[] } };
    assert.equal(r.result.isError, true);
    assert.match(r.result.content[0].text, /is not a USDC amount|out of range/);
    assert.doesNotMatch(r.result.content[0].text, /^failed/);
  }
});
