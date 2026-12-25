// `npm run stats`: what the testnet treasury did, measured from the chain.
// Every hub in deployments.json, from its archived events (web/public/archive)
// and then RPC for anything newer. It reads; it writes nothing.
//
//   npm run stats            the table
//   npm run stats -- --json  the same numbers as JSON
//   npm run stats -- --bill  trace the example bill from contributions to the USDC mint
//   npm run stats -- --bill --offline  check the saved records alone

import fs from "node:fs";
import path from "node:path";
import { deployedSpokes, stellar } from "./config.ts";
import { ARCHIVE_DIR, PAYMENTS_FILE, hubs } from "./archive.ts";
import { event, lastPage, type RawEvent } from "../web/src/data/events.ts";
import { countedBy, currentPayments, type PaymentArchive } from "../web/src/data/payments.ts";
import { combine, measured, median, type Measured } from "../web/src/data/stats.ts";
import type { ChainEvent } from "../web/src/data/model.ts";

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
    type Page = { events: RawEvent[]; cursor?: string; latestLedger: number };
    // At most 200 events and 10,000 ledgers a call: follow the cursor to the latest ledger.
    let page = await rpc<Page>("getEvents", { startLedger: start, filters, pagination: { limit: 200 } });
    let asked: string | undefined;
    for (;;) {
      for (const e of page.events) if (!known.has(e.id)) out.push(e);
      if (lastPage(page, 200, asked)) break;
      asked = page.cursor;
      page = await rpc<Page>("getEvents", { filters, pagination: { limit: 200, cursor: asked } });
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
  const after = m.paidAfter;
  const timed = after.length ? ` (${after.length} timed: paid a median ${secs(median(after))} after they fell due, at most ${secs(after.at(-1))})` : "";
  lines.push(`  late flights ${m.late} · breaker trips ${m.quarantines} · payouts paid ${m.paid}${timed} · vetoed ${m.vetoed}`);
  return lines;
}

/**
 * Payments into the current spokes (web/public/archive/payments.json, kept
 * by `npm run archive`) and how long after its block the hub counted each.
 */
function paymentsIn(current: ChainEvent[]): { spoke: string; paid: number; counted: number[] }[] {
  if (!fs.existsSync(PAYMENTS_FILE)) return [];
  const archive = JSON.parse(fs.readFileSync(PAYMENTS_FILE, "utf8")) as PaymentArchive;
  const by = new Map<string, { spoke: string; paid: number; counted: number[] }>();
  for (const p of currentPayments(archive, deployedSpokes())) {
    const row = by.get(p.spoke) ?? { spoke: p.spoke, paid: 0, counted: [] };
    by.set(p.spoke, row);
    row.paid++;
    const e = countedBy(p, current);
    if (e) row.counted.push(Math.max(0, Math.round(Date.parse(e.closedAt) / 1000 - p.at)));
  }
  for (const row of by.values()) row.counted.sort((a, b) => a - b);
  return [...by.values()];
}

export async function stats(args: string[]): Promise<void> {
  if (args.includes("--bill")) {
    const { checkBill } = await import("./bill.ts");
    return checkBill(args.includes("--offline"));
  }
  const all: { hub: string; m: Measured }[] = [];
  let current: ChainEvent[] = [];
  for (const h of hubs()) {
    current = (await hubEvents(h.contractId, h.ledger)).map(event);
    all.push({ hub: h.contractId, m: measured(current) });
  }
  const total = combine(all.map((x) => x.m));
  const payments = paymentsIn(current);
  if (args.includes("--json")) {
    const plain = (m: Measured) => ({ ...m, refused: Object.fromEntries(m.refused) });
    console.log(JSON.stringify({ hubs: all.map((x) => ({ hub: x.hub, ...plain(x.m) })), total: plain(total), payments }, null, 2));
    return;
  }
  console.log(`Orrery on Stellar testnet, measured from the chain: ${all.length} hubs, ${day(total.from)} to ${day(total.to)} UTC\n`);
  for (const line of table(total)) console.log(line);
  if (payments.length) {
    // The slowest too: a payment made within a minute of a report waits for the spoke's next receipt.
    const part = payments.map((p) => {
      const n = p.counted.length;
      if (!n) return `${p.spoke} ${p.paid} (none counted yet)`;
      const spread = n === 1 ? `in ${secs(p.counted[0])}` : `in a median ${secs(median(p.counted))}, at most ${secs(p.counted[n - 1])},`;
      return `${p.spoke} ${p.paid} (counted ${spread} after the block${p.paid > n ? `; ${p.paid - n} not yet` : ""})`;
    });
    console.log(`  payments into the spokes, by reference: ${part.join(", ")}`);
  }
  console.log("");
  for (const [i, x] of all.entries()) {
    const landed = x.m.rails.reduce((a, r) => a + r.landed, 0);
    const onTime = x.m.rails.reduce((a, r) => a + r.onTime, 0);
    console.log(`  hub v${i + 1} ${x.hub.slice(0, 8)}…  ${x.m.moves} moves, ${landed} flights landed (${onTime} on time), ${x.m.atOnce} venue moves, ${[...x.m.refused.values()].reduce((a, b) => a + b, 0)} refused, ${x.m.paid} payouts`);
  }
}
