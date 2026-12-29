// Every contract on chain is this source. Rebuilds the hub, desk and mock venue
// (stellar contract build) and the spoke (forge build), then compares them
// with what is deployed: each Soroban wasm byte for byte, and for each spoke
// the transaction that created it (bytecode and constructor arguments) and
// the code now at its address.
//
//   npm run verify [-- --no-build]
//
// No key: it only reads. A Soroban build records the Rust and stellar CLI
// versions in the wasm; another toolchain gives other bytes, so a mismatch
// names both.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { decodeAbiParameters } from "viem";
import { ROOT, deployedSpokes, loadDeployments } from "./config.ts";
import { buildWasm, spokeArtifact, type SpokeArtifact } from "./deploy.ts";
import { publicClient } from "./evm.ts";
import { contract32, server } from "./stellar.ts";

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const short = (s: string, n = 8) => `${s.slice(0, n)}…${s.slice(-4)}`;

/** An unsigned LEB128 number at `at`: [value, the index after it]. */
function leb(b: Uint8Array, at: number): [number, number] {
  let v = 0;
  for (let shift = 0; ; shift += 7) {
    const byte = b[at++];
    v += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) return [v, at];
  }
}

/** The key/value pairs a Soroban build writes into the wasm's `contractmetav0` custom sections (rsver, cliver, ...). */
export function wasmMeta(wasm: Uint8Array): Record<string, string> {
  const view = new DataView(wasm.buffer, wasm.byteOffset, wasm.byteLength);
  if (wasm.length < 8 || view.getUint32(0) !== 0x0061736d) throw new Error("not a wasm module");
  const text = new TextDecoder();
  const meta: Record<string, string> = {};
  for (let at = 8; at < wasm.length; ) {
    const [size, body] = leb(wasm, at + 1);
    const end = body + size;
    if (wasm[at] === 0) {
      const [len, nameAt] = leb(wasm, body);
      if (text.decode(wasm.subarray(nameAt, nameAt + len)) === "contractmetav0") {
        // XDR SCMetaEntry, one after another: u32 kind (0 = SC_META_V0), then two strings padded to 4 bytes.
        let p = nameAt + len;
        const str = () => {
          const n = view.getUint32(p);
          const s = text.decode(wasm.subarray(p + 4, p + 4 + n));
          p += 4 + Math.ceil(n / 4) * 4;
          return s;
        };
        while (p + 4 <= end && view.getUint32(p) === 0) {
          p += 4;
          const key = str();
          meta[key] = str();
        }
      }
    }
    at = end;
  }
  return meta;
}

const hex = (s: string) => Buffer.from(s.replace(/^0x/, ""), "hex");

/**
 * Compare the code at a spoke's address with the compiled runtime code. The
 * compiler leaves zeros where immutables go; the constructor fills them in.
 * Returns whether every other byte is the same, and the value of each immutable.
 */
export function compareRuntime(
  compiled: string,
  onChain: string,
  refs: Record<string, { start: number; length: number }[]>,
): { same: boolean; immutables: string[] } {
  const a = hex(compiled);
  const b = hex(onChain);
  if (a.length !== b.length) return { same: false, immutables: [] };
  const immutables: string[] = [];
  for (const places of Object.values(refs)) {
    const values = new Set(places.map(({ start, length }) => b.subarray(start, start + length).toString("hex")));
    if (values.size !== 1) return { same: false, immutables: [] };
    immutables.push([...values][0]);
    for (const { start, length } of places) b.fill(0, start, start + length);
  }
  return { same: a.equals(b), immutables };
}

const CONSTRUCTOR = [
  { type: "address", name: "transmitter" },
  { type: "address", name: "messenger" },
  { type: "address", name: "usdc" },
  { type: "bytes32", name: "hub" },
  { type: "uint256", name: "reportInterval" },
] as const;

function toolchain(meta: Record<string, string>): string {
  return `rustc ${meta.rsver ?? "?"}, stellar CLI ${(meta.cliver ?? "?").split("#")[0]}`;
}

function sourceLine(): string {
  try {
    const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain", "--", "contracts", "Cargo.toml", "Cargo.lock"], { cwd: ROOT, encoding: "utf8" }).trim();
    return `source: commit ${head}${dirty ? " with uncommitted changes in contracts/" : ""}`;
  } catch {
    return "source: this folder (not a git checkout)";
  }
}

export async function verify(args: string[], log: (line: string) => void = console.log): Promise<number> {
  const build = !args.includes("--no-build");
  const d = loadDeployments();
  if (!d.hub) throw new Error("no hub in deployments.json");
  log(sourceLine());
  let bad = 0;

  // Soroban: the hub, desk and each venue, byte for byte.
  const builds = new Map<string, Buffer>();
  const wasmOf = (crate: "hub" | "desk" | "venue-mock" | "agent-guard") => {
    if (!builds.has(crate)) {
      const file = path.join(ROOT, `target/wasm32v1-none/release/orrery_${crate.replace("-", "_")}.wasm`);
      builds.set(crate, build || !fs.existsSync(file) ? buildWasm(crate, log, true) : fs.readFileSync(file));
    }
    return builds.get(crate)!;
  };
  const wasms = [
    ...(d.agentGuard ? [{ what: "agent guard", crate: "agent-guard" as const, id: d.agentGuard.contractId, recorded: d.agentGuard.wasmHash }] : []),
    { what: "hub", crate: "hub" as const, id: d.hub.contractId, recorded: d.hub.wasmHash },
    ...(d.desk ? [{ what: "desk", crate: "desk" as const, id: d.desk.contractId, recorded: d.desk.wasmHash }] : []),
    ...Object.entries(d.venues ?? {}).map(([name, v]) => ({ what: `venue ${name}`, crate: "venue-mock" as const, id: v.contractId, recorded: v.wasmHash })),
  ];
  for (const w of wasms) {
    const local = wasmOf(w.crate);
    const deployed = await server.getContractWasmByContractId(w.id);
    const [mine, theirs] = [sha256(local), sha256(deployed)];
    const head = `${w.what.padEnd(13)} ${short(w.id).padEnd(15)}  ${short(theirs)}`;
    if (theirs !== w.recorded) log(`${head}  note: deployments.json records ${short(w.recorded)}`);
    if (mine === theirs) {
      log(`${head}  same bytes as this source (${toolchain(wasmMeta(deployed))})`);
      continue;
    }
    bad++;
    const [m, t] = [wasmMeta(local), wasmMeta(deployed)];
    log(`${head}  DIFFERENT: this source builds ${short(mine)}`);
    if (toolchain(m) !== toolchain(t)) {
      log(`${" ".repeat(14)}deployed with ${toolchain(t)}; this build used ${toolchain(m)}.`);
      log(`${" ".repeat(14)}With the same toolchain: RUSTUP_TOOLCHAIN=${t.rsver} npm run verify, stellar CLI ${(t.cliver ?? "?").split("#")[0]}`);
    }
  }

  // EVM: each spoke's creation transaction and the code at its address.
  const artifactFile = path.join(ROOT, "contracts/spoke/out/OrrerySpoke.sol/OrrerySpoke.json");
  const art: SpokeArtifact = build || !fs.existsSync(artifactFile) ? spokeArtifact() : JSON.parse(fs.readFileSync(artifactFile, "utf8"));
  const creation = art.bytecode.object.toLowerCase();
  const hub32 = contract32(d.hub.contractId).toLowerCase();
  for (const s of deployedSpokes()) {
    const deployTx = d.spokes[s.name].deployTx as `0x${string}`;
    const client = publicClient(s.chain);
    const [tx, receipt, code] = await Promise.all([
      client.getTransaction({ hash: deployTx }),
      client.getTransactionReceipt({ hash: deployTx }),
      client.getCode({ address: s.address }),
    ]);
    const problems: string[] = [];
    if (receipt.contractAddress?.toLowerCase() !== s.address.toLowerCase()) problems.push(`its deploy transaction created ${receipt.contractAddress ?? "nothing"}`);
    const input = tx.input.toLowerCase();
    let interval = "?";
    if (!input.startsWith(creation)) problems.push("it was created from other bytecode");
    else {
      const [transmitter, messenger, usdc, hub, every] = decodeAbiParameters(CONSTRUCTOR, `0x${input.slice(creation.length)}`);
      interval = String(every);
      if (transmitter.toLowerCase() !== s.chain.messageTransmitter.toLowerCase()) problems.push(`transmitter ${transmitter}`);
      if (messenger.toLowerCase() !== s.chain.tokenMessenger.toLowerCase()) problems.push(`messenger ${messenger}`);
      if (usdc.toLowerCase() !== s.chain.usdc.toLowerCase()) problems.push(`usdc ${usdc}`);
      if (hub.toLowerCase() !== hub32) problems.push(`hub ${hub}`);
      const words = (input.slice(creation.length).match(/.{64}/g) ?? []).sort();
      const runtime = compareRuntime(art.deployedBytecode.object, code ?? "0x", art.deployedBytecode.immutableReferences);
      if (!runtime.same || runtime.immutables.sort().join() !== words.join()) problems.push("the code at its address is not this source's");
    }
    const head = `${`spoke ${s.name}`.padEnd(13)} ${short(s.address, 10)}`;
    if (problems.length) {
      bad++;
      log(`${head}  DIFFERENT: ${problems.join("; ")}`);
    } else {
      log(`${head}  same code as this source · created with Circle's CCTP V2 and USDC on ${s.chain.label}, this hub, reports at most every ${interval} s`);
    }
  }
  log(bad ? `${bad} contract(s) differ from this source` : "every contract on chain is this source");
  return bad ? 1 : 0;
}
