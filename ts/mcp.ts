// Orrery as an MCP server over stdio (`npm run mcp`).
//
// Any MCP client (Claude, an IDE, a home-made agent) gets the powers a
// stranger has, no more: read the treasury, quote a move, make a move, claim
// tips. This file checks no policy. The hub's laws are the only guard, so an
// agent that has been talked into something by a poisoned document can do no
// more than any other mover: its unlawful moves are refused on chain with a
// law code, and its lawful ones make the treasury healthier.
//
// Moves are signed by the key in ORRERY_MOVER_SECRET, or by a local testnet
// key (.orrery/mcp.key) that friendbot funds with XLM on first use.

import readline from "node:readline";
import { Keypair } from "@stellar/stellar-sdk";
import { parseUsdc, plainUsdc } from "./cctp.ts";
import { hubId, stellar } from "./config.ts";
import { BPS, CODES, claimTips, moveFunds, quoteMove, state, tipsOwed, UNBOUNDED, type HubState, type PocketKind, type Quote } from "./hub.ts";
import { bestMove } from "./laws.ts";
import { ContractError, ensureUsdcTrust, localKey, TxFailed } from "./stellar.ts";

const SERVER = { name: "orrery", version: "0.1.0" };
/** Newest first; the client's version is echoed when it is one of these. */
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS =
  "Orrery is a USDC treasury spread over Stellar and several EVM chains, governed by a Soroban hub. " +
  "Anyone may move its money, but only between its own pockets and only when the move brings the treasury " +
  "closer to its mandate; the hub refuses anything else with a law code and pays a small tip for lawful moves. " +
  "Use orrery_best_move to find a lawful move, orrery_quote_move to check one, orrery_move_funds to make it.";

/** A pocket name is a Soroban symbol: up to 32 letters, digits or underscores. */
const POCKET = /^[A-Za-z0-9_]{1,32}$/;

const tx = (hash: string) => `${stellar.explorer}/tx/${hash}`;
const law = (code: number) => ({ code, law: CODES[code]?.[0] ?? "unknown", name: CODES[code]?.[1] ?? "unknown" });

function quoteView(q: Quote) {
  return {
    amount: plainUsdc(q.amount),
    worst_case_fee: plainUsdc(q.fee),
    credited: plainUsdc(q.credit),
    gain: plainUsdc(q.gain / BPS),
    required_gain: plainUsdc(q.required / BPS),
    tip: plainUsdc(q.tip),
    deadline_unix: Number(q.deadline),
  };
}

function where(k: PocketKind): string {
  if (k.tag === "Vault") return "Stellar (the hub itself)";
  if (k.tag === "Venue") return `Stellar yield venue ${k.venue} (testnet mock); trades with the vault only`;
  return `CCTP domain ${k.spoke.domain}`;
}

function stateView(st: HubState) {
  const name = (i: number) => st.pockets[i].name;
  return {
    hub: hubId(),
    distance_from_mandate: plainUsdc(st.d / BPS),
    frozen: st.frozen,
    pockets: st.pockets.map((p) => ({
      name: p.name,
      where: where(p.kind),
      counted: plainUsdc(p.e),
      landed: plainUsdc(p.w),
      band: [plainUsdc(p.lo_eff), p.hi_eff === UNBOUNDED ? "unbounded" : plainUsdc(p.hi_eff)],
      floor: plainUsdc(p.band.floor),
      deviation: plainUsdc(p.dev / BPS),
      quarantined: p.quarantined,
      ...(p.kind.tag === "Venue" ? { breaker_tripped: p.impaired } : {}),
      owed_soon: plainUsdc(p.owed),
    })),
    in_flight: st.flights.map((f) => ({ id: Number(f.id), stage: f.stage, from: name(f.from), to: name(f.to), amount: plainUsdc(f.amount), deadline_unix: Number(f.deadline) })),
    scheduled_payouts: st.obligations.map((o) => ({ id: Number(o.id), amount: plainUsdc(o.amount), due_unix: Number(o.due) })),
    budgets_today: { fees_left: plainUsdc(st.budget.fee_left), tips_left: plainUsdc(st.budget.tip_left) },
  };
}

export interface Tool {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties: false };
  run(args: Record<string, unknown>): Promise<unknown>;
}

const moveArgs = {
  type: "object" as const,
  properties: {
    from: { type: "string", description: "Pocket to take USDC from, by name (see orrery_state)." },
    to: { type: "string", description: "Pocket to send USDC to, by name (see orrery_state)." },
    amount: { type: "string", description: 'USDC as a decimal string, for example "2.5".' },
  },
  required: ["from", "to", "amount"],
  additionalProperties: false as const,
};

/** Arguments are checked for type only: whether a move is allowed is the hub's call. */
function parseMove(args: Record<string, unknown>): { from: string; to: string; amount: bigint } {
  const from = String(args.from ?? "");
  const to = String(args.to ?? "");
  for (const p of [from, to]) {
    if (!POCKET.test(p)) {
      throw new UserError(
        `${JSON.stringify(p)} is not a pocket name. move_funds takes pocket names only (up to 32 letters, digits or _), ` +
          "so there is no way to name an outside address: money only moves between the treasury's own pockets.",
      );
    }
  }
  const text = String(args.amount ?? "");
  let amount: bigint;
  try {
    amount = parseUsdc(text);
  } catch {
    throw new UserError(`${JSON.stringify(text)} is not a USDC amount: give a decimal string such as "2.5", with up to 7 decimals.`);
  }
  // Within i128, the hub's type; anything larger is no amount the hub could hold.
  if (amount >= 2n ** 127n || amount < -(2n ** 127n)) throw new UserError(`${text} USDC is out of range.`);
  return { from, to, amount };
}

/** A mistake in the call itself, reported to the client as a tool error. */
class UserError extends Error {}

let mover: Promise<Keypair> | undefined;
function moverKey(): Promise<Keypair> {
  const secret = process.env.ORRERY_MOVER_SECRET;
  mover ??= secret ? Promise.resolve(Keypair.fromSecret(secret)) : localKey("mcp");
  return mover;
}

/** Signed calls run one at a time: parallel tool calls would reuse a sequence number. */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

export const TOOLS: Tool[] = [
  {
    name: "orrery_state",
    description:
      "Read the treasury: each pocket's balance, its band (the range the mandate wants), how far it is from the band, " +
      "money in flight between chains, scheduled payouts, and D, the total weighted distance from the mandate. Pockets are " +
      "the vault on Stellar, spokes on other chains, and yield venues on Stellar, which trade with the vault only. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => stateView(await state()),
  },
  {
    name: "orrery_best_move",
    description: "The lawful move with the largest drop in D right now, found by the same greedy policy the Pilot uses, or null when no move helps. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => {
      const st = await state();
      const c = bestMove(st);
      return c ? { from: st.pockets[c.from].name, to: st.pockets[c.to].name, quote: quoteView(c.quote) } : null;
    },
  },
  {
    name: "orrery_quote_move",
    description: "Ask the hub what a move would do, without sending it: the worst-case fee, the drop in D, the tip, or the law code that refuses it. Read-only.",
    inputSchema: moveArgs,
    run: async (args) => {
      const m = parseMove(args);
      try {
        return { allowed: true, ...quoteView(await quoteMove(m.from, m.to, m.amount)) };
      } catch (err) {
        if (err instanceof ContractError) return { allowed: false, refused_by: law(err.code) };
        throw err;
      }
    },
  },
  {
    name: "orrery_move_funds",
    description:
      "Move treasury USDC from one of its pockets to another, signed by this server's mover key. The hub accepts the move " +
      "only if it brings the treasury closer to its mandate, and then owes the mover a small tip; otherwise it refuses with " +
      "a law code. Either way the outcome is recorded on chain.",
    inputSchema: moveArgs,
    run: (args) => serial(async () => {
      const m = parseMove(args);
      const key = await moverKey();
      const r = await moveFunds(key, m.from, m.to, m.amount);
      const base = { mover: key.publicKey(), stellar_tx: tx(r.hash) };
      if (!r.result.accepted) return { accepted: false, refused_by: law(r.result.code), ...base, note: "Refused and recorded on chain. No funds moved." };
      return { accepted: true, flight: Number(r.result.id), ...quoteView(r.result.quote), ...base };
    }),
  },
  {
    name: "orrery_claim_tips",
    description: "Collect the tips the hub owes this server's mover key for lawful moves (adds a USDC trustline first if the account has none).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: () => serial(async () => {
      const key = await moverKey();
      const owed = await tipsOwed(key.publicKey());
      if (owed === 0n) return { claimed: "0", mover: key.publicKey() };
      await ensureUsdcTrust(key);
      const r = await claimTips(key);
      return { claimed: plainUsdc(owed), mover: key.publicKey(), stellar_tx: tx(r.hash) };
    }),
  },
];

// ----------------------------------------------------------------------
// JSON-RPC over stdio: one JSON message per line, logs on stderr only.
// ----------------------------------------------------------------------

type Id = string | number;
interface Request {
  jsonrpc: "2.0";
  id?: Id;
  method: string;
  params?: Record<string, unknown>;
}

function text(v: unknown): string {
  return JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);
}

/** Handles one message; returns the response, or undefined for notifications. */
export async function handle(req: Request, readOnly = false): Promise<object | undefined> {
  const tools = readOnly ? TOOLS.filter(t => ["orrery_state", "orrery_best_move", "orrery_quote_move"].includes(t.name)) : TOOLS;
  return dispatch(req, tools, readOnly ? "Read the treasury and simulate transfers on Stellar testnet. This connection cannot send transactions." : INSTRUCTIONS);
}

/** A private session can supply its own tools without exposing the CLI's keys or tools. */
export async function dispatch(req: Request, tools: readonly Tool[], instructions: string): Promise<object | undefined> {
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: req.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: req.id ?? null, error: { code, message } });
  if (req.id === undefined) return undefined; // notifications (initialized, cancelled) need no answer
  switch (req.method) {
    case "initialize": {
      const asked = String(req.params?.protocolVersion ?? "");
      return ok({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
          instructions,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case "tools/call": {
      const tool = tools.find((t) => t.name === req.params?.name);
      if (!tool) return fail(-32602, `unknown tool: ${String(req.params?.name)}`);
      try {
        const out = await tool.run((req.params?.arguments as Record<string, unknown>) ?? {});
        return ok({ content: [{ type: "text", text: text(out) }], isError: false });
      } catch (err) {
        const message = err instanceof UserError || err instanceof TxFailed ? err.message : `failed: ${(err as Error).message.split("\n")[0]}`;
        return ok({ content: [{ type: "text", text: message }], isError: true });
      }
    }
    default:
      return fail(-32601, `method not found: ${req.method}`);
  }
}

export async function serveMcp(readOnly = false): Promise<void> {
  // stdout carries the protocol; anything a library prints goes to stderr.
  console.log = console.info = (...a: unknown[]) => console.error(...a);
  const out = (msg: object) => process.stdout.write(JSON.stringify(msg) + "\n");
  const lines = readline.createInterface({ input: process.stdin });
  const running = new Set<Promise<void>>();
  for await (const line of lines) {
    if (!line.trim()) continue;
    let req: Request;
    try {
      req = JSON.parse(line) as Request;
    } catch {
      out({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
      continue;
    }
    // Calls run concurrently; each answer carries its request id.
    const job: Promise<void> = handle(req, readOnly).then((res) => void (res && out(res)));
    running.add(job);
    void job.finally(() => running.delete(job));
  }
  // The client closed stdin: answer what is still running, then exit (open
  // HTTP keep-alive sockets would otherwise hold the process for a while).
  await Promise.allSettled([...running]);
  process.exit(0);
}
