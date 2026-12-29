// Deploy just the stateless guard. It never needs an owner or an upgrade key.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Address, Networks, xdr } from "@stellar/stellar-sdk";
import { loadDeployments, ROOT, saveDeployments, stellar } from "../config.ts";
import { buildWasm, create } from "../deploy.ts";
import { extendTtl, freshKey, server } from "../stellar.ts";

const deployments = loadDeployments();
if (deployments.network !== "testnet" || stellar.networkPassphrase !== Networks.TESTNET) throw new Error("Testnet only.");
if (deployments.agentGuard) throw new Error("An agent guard is already recorded.");
const wasm = process.argv.includes("--no-build")
  ? readFileSync(join(ROOT, "target/wasm32v1-none/release/orrery_agent_guard.wasm"))
  : buildWasm("agent-guard", console.log);
const payer = await freshKey();
const { id, wasmHash, hash, ledger } = await create(payer, wasm, [], "agent guard", console.log);
console.log("Agent guard", id, hash, ledger);
const code = await server.getContractWasmByContractId(id);
if (createHash("sha256").update(code).digest("hex") !== wasmHash) throw new Error("Agent guard code does not match.");
const current = loadDeployments();
if (current.agentGuard) throw new Error("The guard changed during deployment.");
current.agentGuard = { contractId: id, wasmHash, deployTx: hash, ledger };
saveDeployments(current);
const keys = [
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, "hex") })),
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: Address.fromString(id).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent,
  })),
];
console.log("Extended guard", (await extendTtl(payer, keys, 120 * 17_280)).hash);
