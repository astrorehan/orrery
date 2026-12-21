// `npm run stats`: what the testnet treasury did, measured from the chain.
// Every hub in deployments.json, from its archived events (web/public/archive)
// and then RPC for anything newer. It reads; it writes nothing.
//
//   npm run stats            the table
//   npm run stats -- --json  the same numbers as JSON

import fs from "node:fs";
import path from "node:path";
import { stellar } from "./config.ts";
import { ARCHIVE_DIR, hubs } from "./archive.ts";
import { event, type RawEvent } from "../web/src/data/events.ts";
import { combine, measured, median, type Measured } from "../web/src/data/stats.ts";

async function rpc<T>(method: string, params?: unknown): Promise<T> {
  const res = await fetch(stellar.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: T; error?: { message: string } };
  if (body.error || !body.result) throw new Error(`${method}: ${body.error?.message ?? res.status}`);
  return body.result;
}

/** One hub's events: the archive, then what RPC has after it. */
async function hubEvents(hub: string, deployLedger: number): Promise<RawEvent[]> {
  const file = path.join(ARCHIVE_DIR, `${hub}.json`);
  const saved = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as { to: number; events: RawEvent[] }) : undefined;
  const out = [...(saved?.events ?? [])];
  const known = new Set(out.map((e) => e.id));
  const health = await rpc<{ oldestLedger: number; latestLedger: number }>("getHealth");
  const start = Math.max(saved ? saved.to + 1 : deployLedger, health.oldestLedger);
  if (start <= health.latestLedger) {
    const filters = [{ type: "contract", contractIds: [hub] }];
    type Page = { events: RawEvent[]; cursor?: string };
    let page = await rpc<Page>("getEvents", { startLedger: start, filters, pagination: { limit: 200 } });
    for (;;) {
      for (const e of page.events) if (!known.has(e.id)) out.push(e);
      if (page.events.length < 200 || !page.cursor) break;
      page = await rpc<Page>("getEvents", { filters, pagination: { limit: 200, cursor: page.cursor } });
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

const secs = (s: number | undefined) => (s === undefined ? "–" : s < 120 ? `${s} s` : s < 7200 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);
const day = (t?: number) => (t === undefined ? "?" : new Date(t * 1000).toISOString().slice(0, 16).replace("T", " "));
const LAWS: Record<number, string> = { 1: "Perimeter", 2: "Conservation", 3: "Convergence", 4: "Capacity", 5: "Mandate" };

function table(m: Measured): string[] {
  const lines = [`  ${"flights".padEnd(18)}${"landed".padStart(7)}${"on time".padStart(9)}${"median".padStart(9)}${"slowest".padStart(9)}`];
  for (const r of m.rails) {
    const label = r.way === "across" ? r.rail.replace(">", " → ") : `${r.way === "out" ? "to" : "from"} ${r.rail}`;
    lines.push(`  ${label.padEnd(18)}${String(r.landed).padStart(7)}${String(r.onTime).padStart(9)}${secs(median(r.seconds)).padStart(9)}${secs(r.seconds.at(-1)).padStart(9)}`);
  }
  const refused = [...m.refused].sort(([a], [b]) => a - b).map(([law, n]) => `${n} ${LAWS[law] ?? `${law}xx`}`).join(", ");
  lines.push("");
  lines.push(`  moves accepted ${m.moves} (${m.atOnce} settled at once in a venue) · refused on chain ${[...m.refused.values()].reduce((a, b) => a + b, 0)}${refused ? ` (${refused})` : ""}`);
  lines.push(`  late flights ${m.late} · breaker trips ${m.quarantines} · payouts paid ${m.paid} · vetoed ${m.vetoed}`);
  return lines;
}

export async function stats(args: string[]): Promise<void> {
  const all: { hub: string; m: Measured }[] = [];
  for (const h of hubs()) {
    const raw = await hubEvents(h.contractId, h.ledger);
    all.push({ hub: h.contractId, m: measured(raw.map(event)) });
  }
  const total = combine(all.map((x) => x.m));
  if (args.includes("--json")) {
    const plain = (m: Measured) => ({ ...m, refused: Object.fromEntries(m.refused) });
    console.log(JSON.stringify({ hubs: all.map((x) => ({ hub: x.hub, ...plain(x.m) })), total: plain(total) }, null, 2));
    return;
  }
  console.log(`Orrery on Stellar testnet, measured from the chain: ${all.length} hubs, ${day(total.from)} to ${day(total.to)} UTC\n`);
  for (const line of table(total)) console.log(line);
  console.log("");
  for (const [i, x] of all.entries()) {
    const landed = x.m.rails.reduce((a, r) => a + r.landed, 0);
    const onTime = x.m.rails.reduce((a, r) => a + r.onTime, 0);
    console.log(`  hub v${i + 1} ${x.hub.slice(0, 8)}…  ${x.m.moves} moves, ${landed} flights landed (${onTime} on time), ${x.m.atOnce} venue moves, ${[...x.m.refused.values()].reduce((a, b) => a + b, 0)} refused, ${x.m.paid} payouts`);
  }
}
