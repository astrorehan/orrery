import { randomBytes } from "node:crypto";
import { commandOf, proofFor, PROOF_LIFETIME, type AgentCommand, type Challenge, type AgentResponse } from "../../web/src/data/agentProtocol.ts";
import { authorization, invocation, isStrkey } from "../../web/src/data/xdr.ts";
import { loadDeployments, stellar } from "../config.ts";
import { ContractError, latestLedger, simulate, sv, xdr } from "../stellar.ts";
import { AgentStore, RequestError } from "./database.ts";

export interface Identity { treasury: string; owner: string }
export interface Proof extends Identity { command: AgentCommand; challenge: Challenge }
export interface Verifier {
  owner(treasury: string): Promise<string>;
  ledger(): Promise<number>;
  verify(proof: Proof, signature: Buffer): Promise<boolean>;
}

export function guardAddress() {
  const guard = loadDeployments().agentGuard;
  if (!guard) throw new Error("No testnet agent guard in deployments.json.");
  return guard.contractId;
}

const READER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Only the desk's registered treasuries. An arbitrary contract could return a
 * fabricated owner, invent work and consume the service's fee account. */
async function deskOwner(treasury: string): Promise<string> {
  const desk = loadDeployments().desk?.contractId;
  if (!desk) throw new Error("Missing desk.");
  try {
    const { state } = await simulate<{ state: { owner: string; now: bigint } }>(desk, "page", [sv.address(treasury)]);
    if (!isStrkey(state.owner, "G", "C") || !fresh(state.now)) throw new Error("Stale treasury.");
    return state.owner;
  } catch (e) {
    if (e instanceof ContractError && e.code === 601) throw new RequestError(404, "Choose a treasury opened on Orrery testnet.");
    throw e;
  }
}

export const fresh = (now: bigint, clock = Date.now()) => Math.abs(clock - Number(now) * 1_000) <= 60_000;

/** Build the invocation here. Only signature bytes come from the client.
 * A passkey uses the smart account's SCVal. Parse and re-encode it before
 * writing the enclosing entry so it cannot append extra XDR fields. */
export async function enforceProof(proof: Proof, signature: Buffer): Promise<boolean> {
  const { treasury, owner, command, challenge } = proof;
  if (owner === READER) return false;
  if (owner.startsWith("C")) {
    try {
      const encoded = Buffer.from(xdr.ScVal.fromXdr(signature).toXdr());
      if (!encoded.equals(signature)) return false;
    } catch { return false; }
  } else if (signature.length !== 64) return false;
  const { call, consent, digest } = await proofFor(guardAddress(), treasury, owner, command, challenge);
  const auth = authorization(call, { ...consent, signature });
  const transaction = invocation(READER, call.contract, call.fn, call.args, [auth]);
  const response = await fetch(stellar.rpc, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "simulateTransaction", params: { transaction, authMode: "enforce" } }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error("Stellar did not answer.");
  const { result, error } = await response.json() as {
    error?: unknown;
    result?: { error?: string; latestLedger: number; results?: { xdr: string; auth?: string[] }[] };
  };
  if (error || !result) throw new Error("No simulation result.");
  // In enforce mode the RPC echoes the signed entry. A recorded, unsigned
  // authorization or a missing result cannot prove this request.
  return !result.error && result.latestLedger <= challenge.until && result.results?.length === 1 &&
    result.results[0].auth?.length === 1 && result.results[0].auth[0] === Buffer.from(auth).toString("base64") &&
    result.results[0].xdr === sv.bytes(digest).toXdr("base64");
}

export const liveVerifier: Verifier = { owner: deskOwner, ledger: latestLedger, verify: enforceProof };
const denied = () => new RequestError(403, "Only the current treasury owner can manage this agent.");
const expired = () => new RequestError(401, "Access expired. Verify ownership again.");
const bad = () => new RequestError(400, "Invalid agent request.");
const full = () => new RequestError(429, "Too many requests. Try again in a minute.");
const secret = () => randomBytes(32).toString("hex");

export class OwnerAccess {
  private readonly proofs = new Map<string, Proof>();
  private readonly sessions = new Map<string, Identity & { expires: number }>();

  constructor(
    private readonly store: AgentStore,
    readonly model: string | null,
    private readonly verifier: Verifier = liveVerifier,
    private readonly clock = Date.now,
  ) {}

  private prune() {
    const now = this.clock();
    for (const [id, proof] of this.proofs) if (now >= proof.challenge.expires) this.proofs.delete(id);
    for (const [id, session] of this.sessions) if (now >= session.expires) this.sessions.delete(id);
  }

  private async requireOwner({ treasury, owner }: Identity) {
    const actual = await this.verifier.owner(treasury);
    if (actual !== owner) {
      this.store.revoke(treasury, owner);
      throw denied();
    }
  }

  async challenge(input: Record<string, unknown>): Promise<Challenge> {
    this.prune();
    const { treasury, owner } = input;
    const command = commandOf(input.command);
    if (typeof treasury !== "string" || !isStrkey(treasury, "C") || typeof owner !== "string" ||
        !isStrkey(owner, "G", "C") || !command) throw bad();
    if (this.proofs.size >= 256) throw full();
    if (command.action === "save") {
      const domains = new Set([stellar.domain, ...Object.values(loadDeployments().spokes).map(s => s.domain)]);
      if (!command.policy.networks.every(n => domains.has(n))) throw bad();
      if (!this.model && command.policy.mode !== "watch") throw new RequestError(503, "Muse is unavailable. Watch only is available.");
    }
    await this.requireOwner({ treasury, owner });
    const until = await this.verifier.ledger() + 60;
    const challenge = { id: secret(), until, expires: this.clock() + PROOF_LIFETIME };
    this.proofs.set(challenge.id, { treasury, owner, command, challenge });
    return challenge;
  }

  async commit(input: Record<string, unknown>): Promise<AgentResponse> {
    const { id, signature } = input;
    if (typeof id !== "string" || typeof signature !== "string" || signature.length > 8192 || !/^[\dA-Za-z+/]+=*$/.test(signature)) throw bad();
    const proof = this.proofs.get(id);
    this.proofs.delete(id); // consume before the first await, including failed proofs
    if (!proof || this.clock() >= proof.challenge.expires) throw expired();
    const bytes = Buffer.from(signature, "base64");
    if (bytes.toString("base64") !== signature || !(await this.verifier.verify(proof, bytes))) throw denied();
    const { treasury, owner, command } = proof;
    await this.requireOwner(proof);
    const now = this.clock();
    if (now >= proof.challenge.expires) throw expired();
    const agent = this.store.apply(treasury, owner, command, now);
    this.prune();
    if (command.action === "remove") {
      for (const [token, session] of this.sessions) if (session.treasury === treasury) this.sessions.delete(token);
      for (const [key, p] of this.proofs) if (p.treasury === treasury) this.proofs.delete(key);
    }
    if (this.sessions.size >= 256) this.sessions.delete(this.sessions.keys().next().value!);
    const token = secret();
    this.sessions.set(token, { treasury, owner, expires: now + 30 * 60_000 });
    return { token, agent, available: this.store.available(), model: this.model };
  }

  /** A session can only read one treasury. Mutations always require a new signature. */
  async status(token: string): Promise<AgentResponse> {
    this.prune();
    const session = this.sessions.get(token);
    if (!session) throw expired();
    await this.requireOwner(session);
    if (this.sessions.get(token) !== session || this.clock() >= session.expires) throw expired();
    const current = this.store.get(session.treasury);
    const agent = current?.view.owner === session.owner ? current.view : null;
    return { agent, available: this.store.available(), model: this.model };
  }
}
