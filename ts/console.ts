// A minimal console: pockets, D, money in flight, obligations, and every hub
// event, with rejections shown by law code. Plain black and white, no build
// step. `npm run console -- --agents` also runs the relayer, the Pilot and
// the desk's keeper in the same process and shows their logs.

import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CODES, state } from "./hub.ts";
import { deployedSpokes, hubId, loadDeployments, STATE_DIR, stellar, writeAtomic } from "./config.ts";
import { usdcBalance6 } from "./evm.ts";
import { events, latestLedger, localKey, transfersInto, type ChainEvent } from "./stellar.ts";

const feed: ChainEvent[] = [];
const agentLog: string[] = [];
let cursor: string | undefined;

/** The agents' lines, kept across restarts, so the panel shows more than "started". */
const AGENT_LOG = join(STATE_DIR, "agent-lines.log");
const KEEP_LINES = 400;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const stamp = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.toISOString().slice(11, 19)}`;

function loadAgentLog(): void {
  let lines: string[];
  try {
    lines = readFileSync(AGENT_LOG, "utf8").split("\n").filter(Boolean);
  } catch {
    return; // none yet
  }
  agentLog.push(...lines.slice(-KEEP_LINES));
  // Cut the file back once it is well past what is shown.
  if (lines.length > KEEP_LINES * 4) writeAtomic(AGENT_LOG, agentLog.join("\n") + "\n");
}

function agentLine(l: string): void {
  const line = `${stamp(new Date())} ${l.replace(/\s*\n\s*/g, " ")}`;
  agentLog.push(line);
  if (agentLog.length > KEEP_LINES) agentLog.splice(0, agentLog.length - KEEP_LINES);
  try {
    appendFileSync(AGENT_LOG, line + "\n");
  } catch {} // a full disk must not stop the agents
  console.log(l);
}

// Bigints become decimal strings and bytes become 0x-hex. The replacer reads
// the holder's raw value because JSON.stringify applies Buffer#toJSON first.
function json(v: unknown): string {
  return JSON.stringify(v, function (this: Record<string, unknown>, k: string, x: unknown) {
    const raw = this[k];
    if (raw instanceof Uint8Array) return "0x" + Buffer.from(raw).toString("hex");
    return typeof x === "bigint" ? x.toString() : x;
  });
}

async function pollEvents(): Promise<void> {
  const hub = hubId();
  for (;;) {
    try {
      const from = cursor ? { cursor } : { startLedger: Math.max(1, (await latestLedger()) - 2000) };
      const page = await events([hub], from, 200, [transfersInto(hub)]);
      feed.push(...page.events);
      if (feed.length > 400) feed.splice(0, feed.length - 400);
      cursor = page.cursor;
      if (page.events.length === 200) continue;
    } catch {}
    await new Promise((r) => setTimeout(r, 3000));
  }
}

// One snapshot serves every request for a few seconds, so open dashboards do
// not multiply the RPC calls (one simulation plus one balance per spoke).
let cached: { at: number; body: Promise<string> } | undefined;
function snapshotCached(): Promise<string> {
  if (!cached || Date.now() - cached.at > 2500) {
    const body = snapshot();
    cached = { at: Date.now(), body };
    body.catch(() => { if (cached?.body === body) cached = undefined; });
  }
  return cached.body;
}

/** The public addresses of the relayer and Pilot this process runs, if any. */
let hostedAgents: { relayer?: string; pilot?: string } = {};
const agentReads: { relayer?: number; pilot?: number } = {};

async function snapshot(): Promise<string> {
  const stateHub = hubId();
  const st = await state(stateHub);
  const spokes = await Promise.all(
    deployedSpokes().map(async (s) => ({
      name: s.name,
      label: s.chain.label,
      domain: s.chain.domain,
      address: s.address,
      explorer: `${s.chain.explorer}/address/${s.address}`,
      onChain6: await usdcBalance6(s.chain, s.address).catch(() => null),
    })),
  );
  const d = loadDeployments();
  const agentAccounts = { ...d.agents, ...hostedAgents };
  return json({ hub: d.hub, hubExplorer: `${stellar.explorer}/contract/${stateHub}`, contractExplorer: `${stellar.explorer}/contract/`, txExplorer: `${stellar.explorer}/tx/`, stateHub, state: st, spokes, codes: CODES, events: feed.slice(-200), agents: agentLog.slice(-100), agentAccounts, agentReads });
}

// The web app, when built (`web/dist`), is served at `/`; the plain console
// stays at `/plain` and is the page when there is no build.
const WEB = fileURLToPath(new URL("../web/dist/", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** The archive the agents rewrite every 15 minutes, served fresh rather than as of the last build. */
const ARCHIVE = fileURLToPath(new URL("../web/public/archive/", import.meta.url));

function webFile(url: string): string | undefined {
  if (!existsSync(join(WEB, "index.html"))) return undefined;
  let path: string;
  try { path = decodeURIComponent(url.split("?")[0]); } catch { return undefined; }
  if (path.startsWith("/archive/")) {
    const saved = normalize(join(ARCHIVE, path.slice("/archive/".length)));
    if (saved.startsWith(ARCHIVE) && existsSync(saved) && statSync(saved).isFile()) return saved;
  }
  const file = normalize(join(WEB, path));
  if (!file.startsWith(WEB) && file + sep !== WEB) return undefined;
  if (existsSync(file) && statSync(file).isFile()) return file;
  return extname(path) ? undefined : join(WEB, "index.html");
}

export async function serve(port: number, agents: boolean, graceSecs = 0): Promise<void> {
  void pollEvents();
  if (agents) {
    const { Relayer } = await import("./relayer.ts");
    const { tendAll } = await import("./pilot.ts");
    const { keepDesk } = await import("./desk.ts");
    const assigned = process.env.ORRERY_PERSONAL_DB
      ? (await import("./personal/assignments.ts")).readAssignments(process.env.ORRERY_PERSONAL_DB).assigned
      : undefined;
    loadAgentLog();
    const log = agentLine;
    const relayer = await localKey("relayer");
    const pilot = await localKey("pilot");
    hostedAgents = { relayer: relayer.publicKey(), pilot: pilot.publicKey() };
    void new Relayer({ stellarKey: relayer, log, onRead: () => { agentReads.relayer = Date.now(); } }).start();
    void tendAll(pilot, { log, graceSecs, assigned, onRead: () => { agentReads.pilot = Date.now(); } }, 15_000);
    void keepDesk(log, assigned);
    log(`relayer and Pilot started (Pilot every 15 s, grace ${graceSecs} s)`);
    // RPC forgets events after about 7 days: keep every hub's events in web/public/archive.
    const { archive } = await import("./archive.ts");
    const keep = async () => {
      await archive(() => {}).catch((err) => log(`archive: ${(err as Error).message.split("\n")[0]}`));
      // Loading a key tops up the XLM it pays fees with.
      for (const name of ["relayer", "pilot", "desk-keeper"]) await localKey(name).catch((err) => log(`${name}: ${(err as Error).message.split("\n")[0]}`));
    };
    void keep();
    // Often enough that a page has little to catch up on (an hour is 18,000 blocks on Base Sepolia).
    setInterval(keep, 900_000);
  }
  http
    .createServer(async (req, res) => {
      const url = req.url ?? "/";
      try {
        if (url === "/api" || url === "/api/deployments") {
          // The body first: a failed read must still be able to answer 500.
          const body = url === "/api" ? await snapshotCached() : json(loadDeployments());
          // Read-only public data, so any origin may read it.
          res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" });
          res.end(body);
          return;
        }
        const file = url === "/plain" ? undefined : webFile(url);
        if (file) {
          const type = TYPES[extname(file)] ?? "application/octet-stream";
          const immutable = file.includes(`${sep}assets${sep}`);
          res.writeHead(200, { "content-type": type, "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" });
          res.end(readFileSync(file));
        } else if (url === "/plain" || url === "/" || !existsSync(join(WEB, "index.html"))) {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(PAGE);
        } else {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("not found");
        }
      } catch (err) {
        // This process also runs the relayer and the Pilot: a request must never take it down.
        if (res.headersSent) return void res.destroy();
        res.writeHead(500, { "content-type": "text/plain", "access-control-allow-origin": "*", "cache-control": "no-store" });
        res.end((err as Error).message.split("\n")[0]);
      }
    })
    // Local only by default; HOST=0.0.0.0 to serve it to others (it is read-only).
    .listen(port, process.env.HOST ?? "127.0.0.1", () => console.log(`console on http://localhost:${port}`));
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orrery console</title>
<style>
  body { font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #000; background: #fff; margin: 24px; }
  h1 { font-size: 15px; margin: 0 0 4px; }
  h2 { font-size: 13px; margin: 22px 0 6px; text-transform: uppercase; letter-spacing: .06em; }
  table { border-collapse: collapse; }
  td, th { padding: 2px 14px 2px 0; text-align: right; white-space: nowrap; }
  td:first-child, th:first-child { text-align: left; }
  th { font-weight: normal; border-bottom: 1px solid #000; }
  .muted { color: #666; }
  .bad { font-weight: bold; }
  .log div { white-space: pre-wrap; }
  a { color: #000; }
  .bar { display: inline-block; height: 9px; border: 1px solid #000; vertical-align: middle; }
</style>
</head>
<body>
<h1>Orrery · treasury on Stellar testnet</h1>
<div id="head" class="muted">loading…</div>
<h2>Pockets</h2><table id="pockets"></table>
<h2>In flight</h2><div id="flights"></div>
<h2>Obligations</h2><div id="obligations"></div>
<h2>Rejections (by law)</h2><div id="rejections" class="log"></div>
<h2>Events</h2><div id="events" class="log"></div>
<h2>Agents</h2><div id="agents" class="log muted"></div>
<script>
const U = 1e7;
const usd = (v, d = 2) => (Number(v) / U).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: 7 });
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
function law(codes, c) { const x = codes[c]; return x ? c + " " + x[0] + " · " + x[1] : String(c); }
function line(e, s, codes) {
  const d = e.data, t = e.topics, tx = '<a href="' + s.txExplorer + e.txHash + '" target="_blank">' + e.txHash.slice(0, 8) + '</a>';
  const at = e.closedAt.slice(11, 19);
  switch (e.name) {
    case "moved": return at + " moved   #" + d.id + " " + d.from + " → " + d.to + " " + usd(d.amount) + " USDC, gain " + usd(BigInt(d.gain) / 10000n) + ", tip " + usd(d.tip, 4) + " · " + tx;
    case "rejected": return at + " REFUSED " + law(codes, t[1]) + " · " + d.from + " → " + d.to + " " + usd(d.amount) + " by " + String(t[0]).slice(0, 6) + "… · " + tx;
    case "landed": return at + " landed  #" + t[0] + " in " + d.pocket + (d.on_time ? " on time, tip " + usd(d.tip, 4) : " LATE, no tip") + " · " + tx;
    case "forwarded": return at + " hop 2   #" + t[0] + " → " + d.to + " " + usd(d.amount) + " · " + tx;
    case "receipt": return at + " receipt " + t[0] + " seq " + d.seq + (d.id && d.id !== "0" ? " for #" + d.id : "") + ", balance " + usd(d.bal) + (d.fresh ? "" : " (stale, ignored)") + " · " + tx;
    case "quarantined": return at + " BREAKER " + t[0] + " opened (" + d.reason + ", flight #" + d.flight + ") · " + tx;
    case "inflow": return at + " inflow  " + usd(d.amount) + " USDC from domain " + d.source_domain + " · " + tx;
    case "paid": return at + " paid    obligation #" + t[0] + " " + usd(d.amount) + " USDC · " + tx;
    default: return at + " " + e.name + " " + esc(JSON.stringify(Object.assign({}, t, d))) + " · " + tx;
  }
}
async function tick() {
  let s;
  try { s = await (await fetch("/api")).json(); } catch { return; }
  const st = s.state;
  const now = Number(st.now);
  document.getElementById("head").innerHTML =
    'hub <a href="' + s.hubExplorer + '" target="_blank">' + s.hub.contractId + '</a> · D = <b>' + usd(BigInt(st.d) / 10000n) + '</b> weighted USDC' +
    (st.frozen ? ' · <span class="bad">FROZEN</span>' : '') + ' · ledger ' + new Date(now * 1000).toISOString().slice(11, 19) + ' UTC' +
    ' · fees left ' + usd(st.budget.fee_left) + ' · tips left ' + usd(st.budget.tip_left);
  const spoke = Object.fromEntries(s.spokes.map((x) => [x.name, x]));
  let rows = '<tr><th>pocket</th><th>chain</th><th>e (counts for D)</th><th>w (landed)</th><th>band</th><th>dev</th><th>on chain</th><th></th></tr>';
  for (const p of st.pockets) {
    const name = p.name, sp = spoke[name];
    const hi = BigInt(p.hi_eff) < 0n ? "∞" : usd(p.hi_eff);
    const venue = p.kind.tag === 'Venue' ? p.kind.venue : '';
    const where = sp ? '<a href="' + sp.explorer + '" target="_blank">' + sp.label + '</a>' : venue ? '<a href="' + s.contractExplorer + venue + '" target="_blank">Stellar venue (mock)</a>' : 'Stellar';
    const flags = [p.quarantined ? '<span class="bad">QUARANTINED</span>' : '', p.impaired ? '<span class="bad">BREAKER</span>' : '', BigInt(p.suspense) > 0n ? 'suspense ' + usd(p.suspense) : '', BigInt(p.owed) > 0n ? 'owed ' + usd(p.owed) : ''].filter(Boolean).join(' · ');
    rows += '<tr><td>' + name + '</td><td>' + where + '</td><td>' + usd(p.e) + '</td><td>' + usd(p.w) + '</td><td>[' + usd(p.lo_eff) + ', ' + hi + ']</td><td>' + usd(BigInt(p.dev) / 10000n) + '</td><td>' +
      (sp && sp.onChain6 !== null ? usd(BigInt(sp.onChain6) * 10n) : name === 'vault' ? usd(st.vault_balance) : venue ? usd(p.w) : '') + '</td><td>' + flags + '</td></tr>';
  }
  document.getElementById("pockets").innerHTML = rows;
  const name = (i) => st.pockets[i].name;
  document.getElementById("flights").innerHTML = st.flights.length ? st.flights.map((f) => {
    const left = Number(f.deadline) - now;
    return '#' + f.id + ' ' + f.stage + ' ' + name(f.from) + ' → ' + name(f.to) + ' ' + usd(f.amount) + ' USDC · ' + (left >= 0 ? left + ' s to deadline' : '<span class="bad">' + (-left) + ' s late</span>');
  }).join('<br>') : '<span class="muted">nothing in flight</span>';
  document.getElementById("obligations").innerHTML = st.obligations.length ? st.obligations.map((o) =>
    '#' + o.id + ' ' + usd(o.amount) + ' USDC to ' + (o.payee.tag === 'Stellar' ? String(o.payee.address).slice(0, 10) + '…' : 'domain ' + o.payee.to.domain) + ' · due in ' + (Number(o.due) - now) + ' s'
  ).join('<br>') : '<span class="muted">none</span>';
  const ev = s.events.slice().reverse();
  document.getElementById("rejections").innerHTML = ev.filter((e) => e.name === "rejected").slice(0, 40).map((e) => '<div>' + line(e, s, s.codes) + '</div>').join('') || '<span class="muted">none yet</span>';
  document.getElementById("events").innerHTML = ev.slice(0, 80).map((e) => '<div>' + line(e, s, s.codes) + '</div>').join('');
  document.getElementById("agents").innerHTML = s.agents.slice().reverse().map((l) => '<div>' + esc(l) + '</div>').join('') || 'run with --agents to see the relayer and the Pilot here';
}
tick(); setInterval(tick, 3000);
</script>
</body>
</html>`;
