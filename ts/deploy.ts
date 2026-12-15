// Deploy the hub on Stellar testnet and the same Solidity spoke on each EVM
// chain, then register every spoke in the hub. Idempotent: what is already in
// deployments.json is kept unless --fresh is given.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { Address, Operation } from "@stellar/stellar-sdk";
import { ROOT, evmChain, loadDeployments, saveDeployments, stellar, type EvmChain } from "./config.ts";
import { evmTo32 } from "./cctp.ts";
import { evmAccount, publicClient, spokeAbi, transmitterAbi, walletClient, erc20Abi } from "./evm.ts";
import { registerSpoke, setMandate, state, U, type Band, type Params, type Route } from "./hub.ts";
import { enc } from "./hub.ts";
import { contract32, hostOp, ownerKey, type Keypair } from "./stellar.ts";

type Log = (line: string) => void;

interface MandateFile {
  params: { minMove: string; epsilon: string; kappa: number; feeBudget: string; tipBudget: string; tipRatePpm: number; tipCap: string };
  vault: { lo: string; hi: string; floor: string; weightBps: number; leadSecs: number };
  spokes: Record<string, { lo: string; hi: string; floor: string; weightBps: number; maxFeeOut: string; maxFeeHome: string; cap: string }>;
}

/** "12.5" USDC -> stroops. */
export function usdc(s: string): bigint {
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * U + BigInt((frac + "0000000").slice(0, 7));
}

export function loadMandate(): { params: Params; vault: Band; spoke: (name: string) => { band: Band; route: Route } } {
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
  return { params, vault, spoke };
}

/** Build the hub's wasm with the stellar CLI (reproducible release profile). */
export function buildHub(log: Log): Buffer {
  log("building the hub (stellar contract build)…");
  execFileSync("stellar", ["contract", "build", "--manifest-path", path.join(ROOT, "contracts/hub/Cargo.toml")], {
    cwd: ROOT,
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? "2", CARGO_INCREMENTAL: "0" },
  });
  return fs.readFileSync(path.join(ROOT, "target/wasm32v1-none/release/orrery_hub.wasm"));
}

export async function deployHub(owner: Keypair, wasm: Buffer, log: Log): Promise<string> {
  const { params, vault } = loadMandate();
  const wasmHash = createHash("sha256").update(wasm).digest();
  const up = await hostOp(owner, Operation.uploadContractWasm({ wasm }));
  log(`uploaded hub wasm ${wasmHash.toString("hex").slice(0, 16)}… · stellar tx ${up.hash}`);
  const created = await hostOp<string>(
    owner,
    Operation.createCustomContract({
      address: Address.fromString(owner.publicKey()),
      wasmHash,
      salt: randomBytes(32),
      constructorArgs: [
        Address.fromString(owner.publicKey()).toScVal(),
        Address.fromString(stellar.usdc).toScVal(),
        Address.fromString(stellar.messageTransmitter).toScVal(),
        Address.fromString(stellar.tokenMessengerMinter).toScVal(),
        enc.band(vault),
        enc.params(params),
      ],
    }),
  );
  const id = String(created.result);
  const d = loadDeployments();
  d.hub = { contractId: id, wasmHash: wasmHash.toString("hex"), owner: owner.publicKey(), deployTx: created.hash, ledger: created.ledger, deployedAt: new Date().toISOString() };
  d.spokes = {};
  saveDeployments(d);
  log(`hub ${id} · stellar tx ${created.hash}`);
  return id;
}

function spokeBytecode(): `0x${string}` {
  const forge = process.env.FORGE ?? path.join(process.env.HOME ?? "", ".foundry/bin/forge");
  execFileSync(forge, ["build"], { cwd: path.join(ROOT, "contracts/spoke"), stdio: ["ignore", "ignore", "inherit"] });
  const art = JSON.parse(fs.readFileSync(path.join(ROOT, "contracts/spoke/out/OrrerySpoke.sol/OrrerySpoke.json"), "utf8"));
  return art.bytecode.object as `0x${string}`;
}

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

export async function register(owner: Keypair, name: string, log: Log): Promise<void> {
  const d = loadDeployments();
  const s = d.spokes[name];
  const { band, route } = loadMandate().spoke(name);
  const r = await registerSpoke(owner, name, s.domain, Buffer.from(evmTo32(s.address).slice(2), "hex"), band, route);
  s.registerTx = r.hash;
  saveDeployments(d);
  log(`registered ${name} as pocket ${r.result} · stellar tx ${r.hash}`);
}

/** `npm run deploy -- [--fresh] [chain...]` (default: arc). */
export async function deploy(args: string[], log: Log = console.log): Promise<void> {
  const fresh = args.includes("--fresh");
  const chains = args.filter((a) => !a.startsWith("--"));
  const owner = ownerKey();
  let d = loadDeployments();
  if (fresh || !d.hub) await deployHub(owner, buildHub(log), log);
  d = loadDeployments();
  const hub = d.hub!.contractId;
  for (const name of chains.length ? chains : ["arc"]) {
    if (!d.spokes[name]) await deploySpoke(name, hub, log);
    d = loadDeployments();
    if (!d.spokes[name].registerTx) await register(owner, name, log);
    d = loadDeployments();
  }
  const st = await state(hub);
  log(`hub has ${st.pockets.length} pockets: ${st.pockets.map((p) => p.name).join(", ")}`);
}

/** Re-apply mandate.json (owner only). */
export async function applyMandate(log: Log = console.log): Promise<void> {
  const owner = ownerKey();
  const m = loadMandate();
  const st = await state();
  const bands = st.pockets.map((p) => (p.index === 0 ? m.vault : m.spoke(p.name).band));
  const r = await setMandate(owner, m.params, bands);
  log(`mandate set · stellar tx ${r.hash}`);
}
