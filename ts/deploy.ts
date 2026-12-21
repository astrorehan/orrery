// Deploy the hub on Stellar testnet and the same Solidity spoke on each EVM
// chain, then register every spoke in the hub. Idempotent: what is already in
// deployments.json is kept unless --fresh is given.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { Address, Operation } from "@stellar/stellar-sdk";
import { ROOT, evmChain, loadDeployments, saveDeployments, stellar, type EvmChain } from "./config.ts";
import { evmTo32, parseUsdc, plainUsdc } from "./cctp.ts";
import { evmAccount, publicClient, spokeAbi, transmitterAbi, walletClient, erc20Abi } from "./evm.ts";
import { enc, registerSpoke, registerVenue, setMandate, state, type Band, type Params, type Route } from "./hub.ts";
import { ownerSigner } from "./passkey.ts";
import { buyUsdc, contract32, hostOp, invoke, ownerKey, sv, type Keypair, type Signer, type xdr } from "./stellar.ts";

type Log = (line: string) => void;

interface MandateFile {
  params: { minMove: string; epsilon: string; kappa: number; feeBudget: string; tipBudget: string; tipRatePpm: number; tipCap: string };
  vault: { lo: string; hi: string; floor: string; weightBps: number; leadSecs: number };
  spokes: Record<string, { lo: string; hi: string; floor: string; weightBps: number; maxFeeOut: string; maxFeeHome: string; cap: string }>;
  /** Yield venues on Stellar. On testnet each one is a deployment of the mock venue. */
  venues?: Record<string, { lo: string; hi: string; floor: string; weightBps: number; slaSecs: number; cap: string; aprBps: number; reserve: string }>;
}

export interface VenuePlan {
  band: Band;
  route: Route;
  aprBps: number;
  /** USDC the deployer puts in the mock to pay its interest. */
  reserve: bigint;
}

/** "12.5" USDC -> stroops. */
export const usdc = parseUsdc;

export function loadMandate(): {
  params: Params;
  vault: Band;
  spoke: (name: string) => { band: Band; route: Route };
  venue: (name: string) => VenuePlan | undefined;
  bandOf: (name: string) => Band;
} {
  const m: MandateFile = JSON.parse(fs.readFileSync(path.join(ROOT, "mandate.json"), "utf8"));
  const params: Params = {
    min_move: usdc(m.params.minMove),
    epsilon: usdc(m.params.epsilon),
    kappa: BigInt(m.params.kappa),
    fee_budget: usdc(m.params.feeBudget),
    tip_budget: usdc(m.params.tipBudget),
    tip_rate_ppm: BigInt(m.params.tipRatePpm),
    tip_cap: usdc(m.params.tipCap),
  };
  const vault: Band = {
    lo: usdc(m.vault.lo),
    hi: usdc(m.vault.hi),
    floor: usdc(m.vault.floor),
    weight_bps: BigInt(m.vault.weightBps),
    lead_secs: BigInt(m.vault.leadSecs),
    sla_secs: 0n,
  };
  const spoke = (name: string) => {
    const s = m.spokes[name];
    if (!s) throw new Error(`mandate.json has no band for ${name}`);
    return {
      band: { lo: usdc(s.lo), hi: usdc(s.hi), floor: usdc(s.floor), weight_bps: BigInt(s.weightBps), lead_secs: 0n, sla_secs: BigInt(evmChain(name).slaSecs) },
      route: { max_fee_out: usdc(s.maxFeeOut), max_fee_home: usdc(s.maxFeeHome), cap: usdc(s.cap) },
    };
  };
  const venue = (name: string): VenuePlan | undefined => {
    const v = m.venues?.[name];
    if (!v) return undefined;
    return {
      band: { lo: usdc(v.lo), hi: usdc(v.hi), floor: usdc(v.floor), weight_bps: BigInt(v.weightBps), lead_secs: 0n, sla_secs: BigInt(v.slaSecs) },
      route: { max_fee_out: 0n, max_fee_home: 0n, cap: usdc(v.cap) },
      aprBps: v.aprBps,
      reserve: usdc(v.reserve),
    };
  };
  const bandOf = (name: string) => (name === "vault" ? vault : (venue(name)?.band ?? spoke(name).band));
  return { params, vault, spoke, venue, bandOf };
}

/** Build a Soroban contract's wasm with the stellar CLI (reproducible release profile). */
export function buildWasm(crate: "hub" | "venue-mock", log: Log, quiet = false): Buffer {
  log(`building ${crate} (stellar contract build)…`);
  try {
    execFileSync("stellar", ["contract", "build", "--manifest-path", path.join(ROOT, `contracts/${crate}/Cargo.toml`)], {
      cwd: ROOT,
      stdio: ["ignore", "ignore", quiet ? "pipe" : "inherit"],
      env: { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? "2", CARGO_INCREMENTAL: "0" },
    });
  } catch (err) {
    if (quiet) process.stderr.write(String((err as { stderr?: Buffer }).stderr ?? ""));
    throw err;
  }
  return fs.readFileSync(path.join(ROOT, `target/wasm32v1-none/release/orrery_${crate.replace("-", "_")}.wasm`));
}

export const buildHub = (log: Log) => buildWasm("hub", log);

/** Upload a wasm and create one contract from it, with constructor arguments. */
async function create(deployer: Keypair, wasm: Buffer, args: xdr.ScVal[], what: string, log: Log) {
  const wasmHash = createHash("sha256").update(wasm).digest();
  const up = await hostOp(deployer, Operation.uploadContractWasm({ wasm }));
  log(`uploaded ${what} wasm ${wasmHash.toString("hex").slice(0, 16)}… · stellar tx ${up.hash}`);
  const created = await hostOp<string>(
    deployer,
    Operation.createCustomContract({ address: Address.fromString(deployer.publicKey()), wasmHash, salt: randomBytes(32), constructorArgs: args }),
  );
  return { id: String(created.result), wasmHash: wasmHash.toString("hex"), hash: created.hash, ledger: created.ledger };
}

export async function deployHub(owner: Keypair, wasm: Buffer, log: Log): Promise<string> {
  const { params, vault } = loadMandate();
  const c = await create(
    owner,
    wasm,
    [
      Address.fromString(owner.publicKey()).toScVal(),
      Address.fromString(stellar.usdc).toScVal(),
      Address.fromString(stellar.messageTransmitter).toScVal(),
      Address.fromString(stellar.tokenMessengerMinter).toScVal(),
      enc.band(vault),
      enc.params(params),
    ],
    "hub",
    log,
  );
  const d = loadDeployments();
  // The hub is immutable: a new one starts a new perimeter. The old hub, its
  // spokes, venues and evidence move to history (their transactions stay on chain).
  if (d.hub) {
    (d.history ??= []).push({ hub: d.hub, spokes: d.spokes, venues: d.venues, evidence: d.evidence, retiredAt: new Date().toISOString() });
    d.evidence = {};
  }
  d.hub = { contractId: c.id, wasmHash: c.wasmHash, owner: owner.publicKey(), deployTx: c.hash, ledger: c.ledger, deployedAt: new Date().toISOString() };
  d.spokes = {};
  d.venues = {};
  saveDeployments(d);
  log(`hub ${c.id} · stellar tx ${c.hash}`);
  return c.id;
}

/**
 * Deploy the MOCK venue for `name` (contracts/venue-mock) and fund the reserve
 * that pays its interest with USDC bought on the testnet DEX. Its admin is the
 * deployer, whose only power is to cut the rate (to show the hub's breaker).
 */
export async function deployVenue(deployer: Keypair, name: string, log: Log): Promise<string> {
  const v = loadMandate().venue(name);
  if (!v) throw new Error(`mandate.json has no venue ${name}`);
  const c = await create(deployer, buildWasm("venue-mock", log), [sv.address(stellar.usdc), sv.address(deployer.publicKey()), sv.u32(v.aprBps)], "mock venue", log);
  const d = loadDeployments();
  (d.venues ??= {})[name] = { contractId: c.id, wasmHash: c.wasmHash, deployTx: c.hash, aprBps: v.aprBps, admin: deployer.publicKey() };
  saveDeployments(d);
  log(`venue ${name} ${c.id} (mock, ${v.aprBps / 100}% a year) · stellar tx ${c.hash}`);
  if (v.reserve > 0n) {
    const buy = await buyUsdc(deployer, plainUsdc(v.reserve), "100");
    log(`bought ${plainUsdc(v.reserve)} USDC for the reserve · stellar tx ${buy.hash}`);
    const pay = await invoke(deployer, stellar.usdc, "transfer", [sv.address(deployer.publicKey()), sv.address(c.id), sv.i128(v.reserve)]);
    const e = loadDeployments();
    e.venues![name].reserveTx = pay.hash;
    saveDeployments(e);
    log(`reserve of ${plainUsdc(v.reserve)} USDC paid in · stellar tx ${pay.hash}`);
  }
  return c.id;
}

export async function registerVenuePocket(owner: Signer, name: string, log: Log): Promise<void> {
  const d = loadDeployments();
  const v = d.venues![name];
  const { band, route } = loadMandate().venue(name)!;
  const r = await registerVenue(owner, name, v.contractId, band, route);
  v.registerTx = r.hash;
  saveDeployments(d);
  log(`registered venue ${name} as pocket ${r.result} · stellar tx ${r.hash}`);
}

export interface SpokeArtifact {
  bytecode: { object: `0x${string}` };
  deployedBytecode: { object: `0x${string}`; immutableReferences: Record<string, { start: number; length: number }[]> };
}

/** Build the spoke with Foundry (contracts/spoke/foundry.toml) and read its artifact. */
export function spokeArtifact(): SpokeArtifact {
  const forge = process.env.FORGE ?? path.join(process.env.HOME ?? "", ".foundry/bin/forge");
  execFileSync(forge, ["build"], { cwd: path.join(ROOT, "contracts/spoke"), stdio: ["ignore", "ignore", "inherit"] });
  return JSON.parse(fs.readFileSync(path.join(ROOT, "contracts/spoke/out/OrrerySpoke.sol/OrrerySpoke.json"), "utf8"));
}

const spokeBytecode = () => spokeArtifact().bytecode.object;

/** Check that the chain config points at real CCTP contracts before spending gas. */
export async function verifyChain(c: EvmChain): Promise<void> {
  const client = publicClient(c);
  const chainId = await client.getChainId();
  if (chainId !== c.chainId) throw new Error(`${c.name}: RPC is chain ${chainId}, config says ${c.chainId}`);
  const domain = await client.readContract({ address: c.messageTransmitter, abi: transmitterAbi, functionName: "localDomain" });
  if (Number(domain) !== c.domain) throw new Error(`${c.name}: MessageTransmitter domain ${domain}, config says ${c.domain}`);
  const decimals = await client.readContract({ address: c.usdc, abi: erc20Abi, functionName: "decimals" });
  if (Number(decimals) !== 6) throw new Error(`${c.name}: USDC has ${decimals} decimals`);
  const code = await client.getCode({ address: c.tokenMessenger });
  if (!code || code === "0x") throw new Error(`${c.name}: no TokenMessenger at ${c.tokenMessenger}`);
}

export async function deploySpoke(name: string, hub: string, log: Log, reportInterval = 60n): Promise<`0x${string}`> {
  const c = evmChain(name);
  const account = evmAccount();
  if (!account) throw new Error("set EVM_KEY_FILE to deploy spokes");
  await verifyChain(c);
  const wallet = walletClient(c, account);
  const hash = await wallet.deployContract({
    abi: spokeAbi,
    bytecode: spokeBytecode(),
    args: [c.messageTransmitter, c.tokenMessenger, c.usdc, contract32(hub), reportInterval],
    chain: wallet.chain,
    account,
  });
  const receipt = await publicClient(c).waitForTransactionReceipt({ hash, timeout: 300_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(`${name}: spoke deployment ${hash} failed`);
  const address = receipt.contractAddress;
  const d = loadDeployments();
  d.spokes[name] = { domain: c.domain, address, deployTx: hash, block: Number(receipt.blockNumber) };
  saveDeployments(d);
  log(`spoke ${name} ${address} · ${c.name} tx ${hash}`);
  return address;
}

export async function register(owner: Signer, name: string, log: Log): Promise<void> {
  const d = loadDeployments();
  const s = d.spokes[name];
  const { band, route } = loadMandate().spoke(name);
  const r = await registerSpoke(owner, name, s.domain, Buffer.from(evmTo32(s.address).slice(2), "hex"), band, route);
  s.registerTx = r.hash;
  saveDeployments(d);
  log(`registered ${name} as pocket ${r.result} · stellar tx ${r.hash}`);
}

/** `npm run deploy -- [--fresh] [chain or venue...]` (default: arc). Venues are the names under `venues` in mandate.json. */
export async function deploy(args: string[], log: Log = console.log): Promise<void> {
  const fresh = args.includes("--fresh");
  const chains = args.filter((a) => !a.startsWith("--"));
  let d = loadDeployments();
  if (fresh || !d.hub) await deployHub(ownerKey(), buildHub(log), log);
  d = loadDeployments();
  const hub = d.hub!.contractId;
  // Registering a pocket widens the perimeter: with a guardian, both keys sign.
  const owner = await ownerSigner({ guardian: true });
  const m = loadMandate();
  for (const name of chains.length ? chains : ["arc"]) {
    if (m.venue(name)) {
      if (!d.venues?.[name]) await deployVenue(ownerKey(), name, log);
      d = loadDeployments();
      if (!d.venues![name].registerTx) await registerVenuePocket(owner, name, log);
    } else {
      if (!d.spokes[name]) await deploySpoke(name, hub, log);
      d = loadDeployments();
      if (!d.spokes[name].registerTx) await register(owner, name, log);
    }
    d = loadDeployments();
  }
  const st = await state(hub);
  log(`hub has ${st.pockets.length} pockets: ${st.pockets.map((p) => p.name).join(", ")}`);
}

/** Re-apply mandate.json (owner only: the owner key, or the passkey once it owns the hub). */
export async function applyMandate(log: Log = console.log): Promise<void> {
  const owner = await ownerSigner({ guardian: true });
  const m = loadMandate();
  const st = await state();
  const bands = st.pockets.map((p) => m.bandOf(p.name));
  const r = await setMandate(owner, m.params, bands);
  log(`mandate set · stellar tx ${r.hash}`);
}
