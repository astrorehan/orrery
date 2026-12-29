// Separate from the public console. No owner key, EVM signer or public
// transaction endpoint is needed by this process.
import { createHash } from "node:crypto";
import { join } from "node:path";
import { Networks } from "@stellar/stellar-sdk";
import { ensureStateDir, loadDeployments, STATE_DIR, stellar } from "../config.ts";
import { state } from "../hub.ts";
import { llmConfig } from "../llm.ts";
import { server } from "../stellar.ts";
import { OwnerAccess } from "./auth.ts";
import { confirm, send } from "./chain.ts";
import { AgentStore } from "./database.ts";
import { agentServer } from "./http.ts";
import { decide } from "./muse.ts";
import { AgentWorker } from "./worker.ts";

process.umask(0o077);
const deployment = loadDeployments();
const guard = deployment.agentGuard;
if (deployment.network !== "testnet" || stellar.networkPassphrase !== Networks.TESTNET || !guard || !deployment.desk) {
  throw new Error("Personal agents need the Orrery testnet desk and guard.");
}
const code = await server.getContractWasmByContractId(guard.contractId);
if (createHash("sha256").update(code).digest("hex") !== guard.wasmHash) throw new Error("Unexpected guard code.");
const cfg = llmConfig();
if (cfg && new URL(cfg.url).protocol !== "https:") throw new Error("The model endpoint must use HTTPS.");
ensureStateDir();
const store = new AgentStore(join(STATE_DIR, "personal.sqlite"));
const access = new OwnerAccess(store, cfg?.model ?? null);
const worker = new AgentWorker(store, {
  read: state, confirm, send,
  decide: cfg && ((policy, reading) => decide(cfg, policy, reading)),
});
const origins = (process.env.ORRERY_AGENT_ORIGINS ?? "https://useorrery.xyz").split(",").map(o => new URL(o.trim()).origin);
let lastPoll = 0;
const service = agentServer(access, {
  origins, proxy: process.env.ORRERY_AGENT_PROXY,
  healthy: () => Date.now() - lastPoll < 10_000,
});
const port = Number(process.env.PORT ?? 8788);
const host = process.env.HOST ?? "127.0.0.1";
let timer: NodeJS.Timeout;
service.listen(port, host, () => {
  console.log(`Personal agents on ${host}:${port} (Stellar testnet, ${cfg?.model ?? "watch only"}).`);
  const poll = () => { worker.poll(); lastPoll = Date.now(); };
  poll();
  timer = setInterval(poll, 1_000);
});

function shutdown() {
  clearInterval(timer);
  worker.stop();
  service.close(() => {
    const drain = setInterval(() => {
      if (!worker.idle) return;
      clearInterval(drain);
      store.close();
      process.exit(0);
    }, 100);
  });
  // Unconfirmed submissions are reconciled from SQLite on the next start.
  setTimeout(() => process.exit(0), 25_000).unref();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
