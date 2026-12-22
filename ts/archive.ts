// Stellar RPC keeps contract events for about seven days. `npm run archive`
// keeps them for good: every event of the current hub, of the retired ones
// (deployments.json history) and of the example treasuries, with what the desk
// wrote about each, exactly as RPC returned them (XDR), in
// web/public/archive/<hub>.json. The site loads the archive first and then
// reads newer events from RPC, so it shows a hub's whole life. Anyone can
// check an archived event against the ledger by its transaction hash.
//
// Run it at least once a week (the hosted agents run it every 15 minutes, and
// the Pages workflow every hour before it builds the site, starting from the
// archive its last run left: see seedArchive). A span that had already left
// RPC's window when it ran is recorded in `gaps`.
//
// It also keeps every payment into the current spokes, with its reference (an
// invoice number), in web/public/archive/payments.json: the reference is only
// in the spoke's own log, on its own chain.

import fs from "node:fs";
import path from "node:path";
import { toHex } from "viem";
import { ROOT, deployedSpokes, loadDeployments, stellar, writeAtomic } from "./config.ts";
import { publicClient } from "./evm.ts";
import { tooWide } from "./relayer.ts";
import { cursorLedger, deskAbout, lastPage, transfersInto } from "./stellar.ts";
import { PAYMENT_TOPIC, mergePayments, paymentOf, receiptOf, withReceipts, type EvmLog, type Payment, type PaymentArchive, type ReceiptMark } from "../web/src/data/payments.ts";
import { RECEIPT_TOPIC } from "../web/src/data/wallet.ts";

export const ARCHIVE_DIR = path.join(ROOT, "web/public/archive");

/** One event as `getEvents` returns it, minus the fields the site does not read. */
export interface RawEvent {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  topic: string[];
  value: string;
}

export interface Archive {
  hub: string;
  /** The hub's deploy ledger. */
  from: number;
  /** The last ledger read. */
  to: number;
  /** Ledger spans whose events had expired from RPC before they were archived. */
  gaps: [number, number][];
  /**
   * The first ledger from which USDC transfers into the hub are archived too
   * (they carry no hub event: the first funding, donations, a retired hub's
   * last payout). Absent in archives written before transfers were kept.
   */
  transfersFrom?: number;
  events: RawEvent[];
}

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

/** About 5 s a ledger. */
const LEDGERS_PER_DAY = 17_280;

const keep = (e: RawEvent): RawEvent => ({ id: e.id, ledger: e.ledger, ledgerClosedAt: e.ledgerClosedAt, txHash: e.txHash, topic: e.topic, value: e.value });

/** Bring one hub's archive up to the latest ledger. */
export async function archiveHub(hub: string, deployLedger: number, dir = ARCHIVE_DIR): Promise<{ added: number; total: number; gap?: [number, number] }> {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${hub}.json`);
  const archive: Archive = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { hub, from: deployLedger, to: deployLedger - 1, gaps: [], events: [] };
  const health = await rpc<{ oldestLedger: number; latestLedger: number }>("getHealth");
  let start = Math.max(archive.to + 1, deployLedger);
  if (start > health.latestLedger) return { added: 0, total: archive.events.length };
  let gap: [number, number] | undefined;
  if (start < health.oldestLedger) {
    gap = [start, health.oldestLedger - 1];
    archive.gaps.push(gap);
    start = health.oldestLedger;
  }
  const known = new Set(archive.events.map((e) => e.id));
  let added = 0;
  type Page = { events: RawEvent[]; cursor?: string; latestLedger: number };
  // One call returns at most 200 events and scans at most 10,000 ledgers:
  // follow the cursor until it reaches the latest ledger.
  const read = async (startLedger: number, filters: unknown[]): Promise<Page> => {
    let page = await rpc<Page>("getEvents", { startLedger, filters, pagination: { limit: 200 } });
    let asked: string | undefined;
    for (;;) {
      for (const e of page.events) {
        if (known.has(e.id)) continue;
        known.add(e.id);
        archive.events.push(keep(e));
        added++;
      }
      if (lastPage(page, 200, asked)) return page;
      asked = page.cursor;
      page = await rpc<Page>("getEvents", { filters, pagination: { limit: 200, cursor: asked } });
    }
  };
  // An archive from before transfers were kept: add the ones RPC still has.
  const backfill = archive.transfersFrom === undefined;
  if (backfill) {
    archive.transfersFrom = Math.max(archive.from, health.oldestLedger);
    if (archive.transfersFrom < start) await read(archive.transfersFrom, [transfersInto(hub)]);
  }
  const desk = loadDeployments().desk?.contractId;
  const page = await read(start, [{ type: "contract", contractIds: [hub] }, transfersInto(hub), ...(desk ? [deskAbout(desk, hub)] : [])]);
  archive.events.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // A quiet hub (a retired one) is rewritten about once a day, often enough
  // for `to` to stay inside RPC's window, so a quiet week is not a gap.
  const quiet = !backfill && !added && !gap && page.latestLedger - archive.to < LEDGERS_PER_DAY;
  archive.to = page.cursor ? Math.min(page.latestLedger, cursorLedger(page.cursor)) : page.latestLedger;
  if (!quiet) writeAtomic(file, JSON.stringify(archive) + "\n");
  return { added, total: archive.events.length, gap };
}

/** Every hub in deployments.json: the current one and the retired ones. */
export function hubs(): { contractId: string; ledger: number }[] {
  const d = loadDeployments();
  const retired = ((d.history ?? []) as { hub: { contractId: string; ledger: number } }[]).map((h) => h.hub);
  return [...retired, ...(d.hub ? [d.hub] : [])];
}

/** The example treasuries the site shows besides the live hub, all opened after the desk. */
function examples(): { contractId: string; ledger: number }[] {
  const { desk } = loadDeployments();
  if (!desk) return [];
  const ids = [...(desk.examples ?? []), ...(desk.bill ? [desk.bill] : [])];
  return ids.map((contractId) => ({ contractId, ledger: desk.ledger }));
}

export const PAYMENTS_FILE = path.join(ARCHIVE_DIR, "payments.json");

/** How far behind each chain's head the archive stops (Base: about 2 minutes); the site reads the newest blocks itself. */
const BEHIND = 64;

/**
 * Bring the payments into every current spoke up to BEHIND blocks before its
 * chain's head (public RPCs balance requests over nodes that may lag, and a
 * lagging node returns no logs for blocks it has not seen; the archive never
 * reads a block twice). The first run reads from each spoke's deploy block.
 */
export async function archivePayments(log: (line: string) => void = console.log): Promise<{ added: number; total: number }> {
  const d = loadDeployments();
  const archive: PaymentArchive = fs.existsSync(PAYMENTS_FILE) ? JSON.parse(fs.readFileSync(PAYMENTS_FILE, "utf8")) : { spokes: {}, payments: [] };
  const before = archive.payments.length;
  const save = () => {
    fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
    writeAtomic(PAYMENTS_FILE, JSON.stringify(archive) + "\n");
  };
  for (const s of deployedSpokes()) {
    const address = s.address.toLowerCase();
    const deployed = Number(d.spokes[s.name].block);
    let span = archive.spokes[s.name];
    if (!span || span.address !== address) span = archive.spokes[s.name] = { address, from: deployed, to: deployed - 1 };
    const client = publicClient(s.chain);
    try {
      const latest = Number(await client.getBlockNumber()) - BEHIND;
      const times = new Map<number, number>();
      // Ranges start wide and halve when an RPC refuses them (Arc takes 2,000 blocks, Base 50,000).
      let step = 10_000;
      let fine = 0;
      while (span.to < latest) {
        const from = span.to + 1;
        const to = Math.min(from + step - 1, latest);
        let logs: EvmLog[];
        try {
          logs = (await client.request({ method: "eth_getLogs", params: [{ address: s.address, topics: [[PAYMENT_TOPIC, RECEIPT_TOPIC]], fromBlock: toHex(from), toBlock: toHex(to) }] })) as EvmLog[];
        } catch (err) {
          if (!tooWide(err) || step <= 50) throw err;
          step = Math.max(50, Math.floor(step / 2));
          fine = 0;
          continue;
        }
        const found: Payment[] = [];
        const receipts: ReceiptMark[] = [];
        for (const l of logs) {
          const receipt = receiptOf(l);
          if (receipt) {
            receipts.push(receipt);
            continue;
          }
          const block = Number(BigInt(l.blockNumber));
          const at = times.get(block) ?? Number((await client.getBlock({ blockNumber: BigInt(block) })).timestamp);
          times.set(block, at);
          const p = paymentOf(l, s.name, at);
          if (p) found.push({ ...p, seq: null });
        }
        // The blocks are read in order with no gap, so the spoke's first receipt
        // after a payment is the one that told the hub.
        archive.payments = withReceipts(mergePayments(archive.payments, found), s.name, receipts);
        span.to = to;
        if (++fine >= 10 && step < 50_000) {
          step = Math.min(50_000, step * 2);
          fine = 0;
        }
      }
    } catch (err) {
      log(`archive: payments into ${s.name} read up to block ${span.to}; ${(err as Error).message.split("\n")[0]}`);
    }
    save();
  }
  return { added: archive.payments.length - before, total: archive.payments.length };
}

/**
 * Take from an earlier copy of the archive whatever it read further. The
 * Pages workflow keeps each run's archive for the next run, so a week with no
 * commit leaves no gap even though RPC forgets events after about seven days.
 * A hub's file read to a later ledger replaces this one (both are append-only
 * from the hub's deploy ledger); payments are merged, and each spoke counts
 * as read up to the later block of the two, if both name the same address.
 */
export function seedArchive(dir: string, into = ARCHIVE_DIR, log: (line: string) => void = console.log): void {
  if (!fs.existsSync(dir)) return;
  fs.mkdirSync(into, { recursive: true });
  for (const name of fs.readdirSync(dir)) {
    const seedFile = path.join(dir, name);
    const ownFile = path.join(into, name);
    let seed: unknown;
    try {
      seed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
    } catch {
      continue; // not an archive file
    }
    const own = fs.existsSync(ownFile) ? JSON.parse(fs.readFileSync(ownFile, "utf8")) : undefined;
    if (name === "payments.json") {
      const from = seed as PaymentArchive;
      const mine: PaymentArchive = own ?? { spokes: {}, payments: [] };
      const same = new Set<string>();
      for (const [spoke, span] of Object.entries(from.spokes)) {
        const had = mine.spokes[spoke];
        if (had && had.address !== span.address) continue;
        same.add(spoke);
        if (!had || span.to > had.to) mine.spokes[spoke] = span;
      }
      mine.payments = mergePayments(mine.payments, from.payments.filter((p) => same.has(p.spoke)));
      writeAtomic(ownFile, JSON.stringify(mine) + "\n");
      continue;
    }
    const hub = seed as Archive;
    if (!/^C[A-Z2-7]{55}\.json$/.test(name) || hub.hub !== name.slice(0, -5) || !Array.isArray(hub.events)) continue;
    if (own && (own as Archive).to >= hub.to) continue;
    writeAtomic(ownFile, fs.readFileSync(seedFile, "utf8"));
    log(`archive: ${name.slice(0, 6)}… taken from the earlier copy, read to ledger ${hub.to}`);
  }
}

export async function archive(log: (line: string) => void = console.log, seed?: string): Promise<void> {
  if (seed) seedArchive(seed, ARCHIVE_DIR, log);
  for (const h of [...hubs(), ...examples()]) {
    const r = await archiveHub(h.contractId, h.ledger);
    const gap = r.gap ? ` (ledgers ${r.gap[0]}–${r.gap[1]} had already left RPC)` : "";
    log(`archive: ${h.contractId.slice(0, 6)}… ${r.added} new, ${r.total} in all${gap}`);
  }
  const p = await archivePayments(log);
  log(`archive: payments into the spokes, ${p.added} new, ${p.total} in all`);
}
