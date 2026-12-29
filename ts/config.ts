// Chains, deployments and keys.
//
// One JSON file per chain in chains/ (domain, RPC, CCTP addresses, SLA), and
// deployments.json for what Orrery deployed on them. Adding a spoke chain is
// adding a file and deploying the same Solidity spoke there.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const STATE_DIR = path.join(ROOT, ".orrery");

export interface StellarChain {
  name: "stellar";
  label: string;
  kind: "stellar";
  domain: 27;
  rpc: string;
  horizon: string;
  friendbot: string;
  networkPassphrase: string;
  explorer: string;
  usdc: string;
  usdcIssuer: string;
  tokenMessengerMinter: string;
  messageTransmitter: string;
  cctpForwarder: string;
  iris: string;
  /** Where the owner's passkey account comes from (Smart Account Kit). */
  smartAccount: { accountWasmHash: string; webauthnVerifier: string };
}

export interface EvmChain {
  name: string;
  label: string;
  kind: "evm";
  domain: number;
  chainId: number;
  rpc: string;
  explorer: string;
  usdc: `0x${string}`;
  tokenMessenger: `0x${string}`;
  messageTransmitter: `0x${string}`;
  gas: string;
  slaSecs: number;
  note: string;
}

export interface SpokeDeployment {
  domain: number;
  address: `0x${string}`;
  deployTx: string;
  registerTx?: string;
  block?: number;
}

/** A yield venue on Stellar; on testnet, the MOCK in contracts/venue-mock. */
export interface VenueDeployment {
  contractId: string;
  wasmHash: string;
  deployTx: string;
  aprBps: number;
  /** The mock's admin can only cut its rate (to show the hub's breaker). */
  admin: string;
  reserveTx?: string;
  registerTx?: string;
}

export interface Deployments {
  network: "testnet";
  agentGuard?: { contractId: string; wasmHash: string; deployTx: string; ledger: number };
  hub?: {
    contractId: string;
    wasmHash: string;
    owner: string;
    deployTx?: string;
    ledger: number;
    deployedAt: string;
  };
  /** The site's contracts for owners with a LetMeIn passkey: a `Realm` of the letmein-stellar package. */
  letmein?: { clientId: string; directory: string; verifier: string; keys: string; shortestWait: number; highestLimit: string };
  desk?: {
    contractId: string;
    wasmHash: string;
    hubWasmHash: string;
    deployTx?: string;
    ledger: number;
    deployedAt: string;
    /** Treasuries the site shows as examples, besides the live one. */
    examples?: string[];
    /** A completed bill linked from the split form. */
    bill?: string;
  };
  spokes: Record<string, SpokeDeployment>;
  venues?: Record<string, VenueDeployment>;
  /** Public addresses of the hosted relayer and Pilot: throwaway testnet accounts with no power over the treasury. */
  agents?: { relayer?: string; pilot?: string };
  /** Transactions that prove a flow ran end to end (README links them). */
  evidence: Record<string, unknown>;
  /** Earlier hubs with their desks, spokes and evidence, newest last. */
  history?: unknown[];
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

export const stellar: StellarChain = readJson(path.join(ROOT, "chains", "stellar.json"));

export const evmChains: EvmChain[] = fs
  .readdirSync(path.join(ROOT, "chains"))
  .filter((f) => f.endsWith(".json") && f !== "stellar.json")
  .map((f) => readJson<EvmChain>(path.join(ROOT, "chains", f)))
  .sort((a, b) => a.domain - b.domain);

export function evmChain(name: string): EvmChain {
  const c = evmChains.find((x) => x.name === name);
  if (!c) throw new Error(`no chain config chains/${name}.json`);
  return c;
}

export function chainByDomain(domain: number): EvmChain | undefined {
  return evmChains.find((c) => c.domain === domain);
}

const DEPLOYMENTS = path.join(ROOT, "deployments.json");

export function loadDeployments(): Deployments {
  if (!fs.existsSync(DEPLOYMENTS)) return { network: "testnet", spokes: {}, evidence: {} };
  return readJson(DEPLOYMENTS);
}

export function saveDeployments(d: Deployments): void {
  writeAtomic(DEPLOYMENTS, JSON.stringify(d, null, 2) + "\n");
}

/** Record proof of a flow (tx hashes) in deployments.json. */
export function recordEvidence(key: string, value: unknown): void {
  const d = loadDeployments();
  d.evidence[key] = value;
  saveDeployments(d);
}

export function hubId(): string {
  const d = loadDeployments();
  const id = process.env.ORRERY_HUB ?? d.hub?.contractId;
  if (!id) throw new Error("no hub deployed: run `npm run deploy` or set ORRERY_HUB");
  return id;
}

/**
 * Keep a long-running agent on the hub that was live when it started: a new
 * hub deployed meanwhile must not take over half of its calls. Restart the
 * agent to serve the new hub.
 */
export function pinHub(): string {
  process.env.ORRERY_HUB ??= hubId();
  return process.env.ORRERY_HUB;
}

/** Spokes that are both configured and deployed, keyed by pocket name. */
export function deployedSpokes(): { name: string; chain: EvmChain; address: `0x${string}` }[] {
  const d = loadDeployments();
  return Object.entries(d.spokes)
    .map(([name, s]) => ({ name, chain: evmChain(name), address: s.address }))
    .sort((a, b) => a.chain.domain - b.chain.domain);
}

export function explorerTx(chain: "stellar" | string, hash: string): string {
  if (chain === "stellar") return `${stellar.explorer}/tx/${hash}`;
  return `${evmChain(chain).explorer}/tx/${hash}`;
}

export function ensureStateDir(): void {
  fs.mkdirSync(STATE_DIR, { recursive: true });
}

/**
 * Write a file whole or not at all: the text goes to a temporary file that
 * then takes the name, so a process stopped mid-write (a restart, a full
 * disk) leaves the old file, never half of the new one.
 */
export function writeAtomic(file: string, text: string, mode?: number): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, mode === undefined ? undefined : { mode });
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}
