// The owner as a passkey (`npm run passkey -- <create|adopt|status>`).
//
// Smart Account Kit deploys an OpenZeppelin smart account whose only signer is
// a WebAuthn (secp256r1) passkey. The hub's owner then becomes that account,
// so every owner call (mandate, spokes, obligations) needs the passkey: the
// account's __check_auth and the WebAuthn verifier contract check it on chain.
//
// In a browser the passkey lives in the user's authenticator (Face ID, a
// security key). Here a software authenticator stands in for one: a P-256 key
// in .orrery/passkey.json (git ignored) that answers WebAuthn requests the way
// a platform authenticator does. The chain cannot tell the difference, which
// is what makes the flow testable without a person at a keyboard.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SmartAccountKit, type StorageAdapter, type StoredCredential, type StoredSession } from "smart-account-kit";
import { ensureStateDir, explorerTx, hubId, loadDeployments, recordEvidence, saveDeployments, STATE_DIR, stellar, writeAtomic } from "./config.ts";
import { state, transferOwnership } from "./hub.ts";
import { guardianKeyFor } from "./guardian.ts";
import { keyAuth, localKey, ownerKey, server, type Keypair, type Signers, type xdr } from "./stellar.ts";

const FILE = path.join(STATE_DIR, "passkey.json");
const STORE = path.join(STATE_DIR, "passkey-store.json");
/** The relying party a browser would see: the console, served locally. */
export const RP_ID = "localhost";
export const ORIGIN = "http://localhost:8787";

export interface Saved {
  credentialId: string;
  /** PKCS#8 DER, base64. */
  privateKey: string;
  userHandle?: string;
  counter: number;
  contractId?: string;
  deployTx?: string;
}

const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => crypto.createHash("sha256").update(b).digest();

// ----------------------------------------------------------------------
// A software WebAuthn authenticator (the SimpleWebAuthn browser API shape)
// ----------------------------------------------------------------------

/** Minimal CBOR for the attestation object: text keys, byte strings, small ints. */
export function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) =>
    n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  const entries = v instanceof Map ? [...v.entries()] : Object.entries(v as object);
  return Buffer.concat([head(5, entries.length), ...entries.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}

export class SoftAuthenticator {
  constructor(
    private readonly saved: Saved,
    private readonly persist: () => void,
  ) {}

  private key(): crypto.KeyObject {
    return crypto.createPrivateKey({ key: Buffer.from(this.saved.privateKey, "base64"), format: "der", type: "pkcs8" });
  }

  /** rpIdHash, flags (user present + verified, + attested data at registration), counter. */
  private authData(attested?: Buffer): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(++this.saved.counter);
    this.persist();
    return Buffer.concat([sha256(RP_ID), Buffer.from([attested ? 0x45 : 0x05]), counter, attested ?? Buffer.alloc(0)]);
  }

  private clientData(type: string, challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));
  }

  async startRegistration({ optionsJSON }: { optionsJSON: { challenge: string; user: { id: string } } }) {
    this.saved.userHandle = optionsJSON.user.id;
    const jwk = crypto.createPublicKey(this.key()).export({ format: "jwk" });
    const id = Buffer.from(this.saved.credentialId, "base64url");
    const coseKey = new Map<number, number | Buffer>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, Buffer.from(jwk.x!, "base64url")],
      [-3, Buffer.from(jwk.y!, "base64url")],
    ]);
    const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([id.length >> 8, id.length & 0xff]), id, cbor(coseKey)]);
    const authData = this.authData(attested);
    const spki = crypto.createPublicKey(this.key()).export({ type: "spki", format: "der" });
    return {
      id: this.saved.credentialId,
      rawId: this.saved.credentialId,
      type: "public-key" as const,
      response: {
        clientDataJSON: b64url(this.clientData("webauthn.create", optionsJSON.challenge)),
        attestationObject: b64url(cbor({ fmt: "none", attStmt: {}, authData })),
        authenticatorData: b64url(authData),
        publicKey: b64url(spki),
        publicKeyAlgorithm: -7,
        transports: ["internal" as const],
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform" as const,
    };
  }

  async startAuthentication({ optionsJSON }: { optionsJSON: { challenge: string } }) {
    const clientData = this.clientData("webauthn.get", optionsJSON.challenge);
    const authData = this.authData();
    const signature = crypto.sign("sha256", Buffer.concat([authData, sha256(clientData)]), this.key()); // DER, as authenticators return it
    return {
      id: this.saved.credentialId,
      rawId: this.saved.credentialId,
      type: "public-key" as const,
      response: {
        clientDataJSON: b64url(clientData),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
        userHandle: this.saved.userHandle,
      },
      clientExtensionResults: {},
      authenticatorAttachment: "platform" as const,
    };
  }
}

/**
 * The kit's credential store, kept in a file so a later process can connect:
 * the kit re-verifies the account's birth (creation transaction, WASM,
 * constructor) from the chain against what is stored here.
 */
class FileStorage implements StorageAdapter {
  private read(): { credentials: Record<string, StoredCredential>; session: StoredSession | null } {
    if (!fs.existsSync(STORE)) return { credentials: {}, session: null };
    const raw = JSON.parse(fs.readFileSync(STORE, "utf8"), (_k, v) => (v && v.$bytes !== undefined ? new Uint8Array(Buffer.from(v.$bytes, "base64")) : v));
    return raw as { credentials: Record<string, StoredCredential>; session: StoredSession | null };
  }
  private write(data: ReturnType<FileStorage["read"]>): void {
    ensureStateDir();
    const text = JSON.stringify(data, (_k, v) => (v instanceof Uint8Array ? { $bytes: Buffer.from(v).toString("base64") } : v), 2);
    writeAtomic(STORE, text + "\n", 0o600);
  }
  async save(c: StoredCredential) {
    const d = this.read();
    d.credentials[c.credentialId] = c;
    this.write(d);
  }
  async get(id: string) {
    return this.read().credentials[id] ?? null;
  }
  async getByContract(contractId: string) {
    return Object.values(this.read().credentials).filter((c) => c.contractId === contractId);
  }
  async getAll() {
    return Object.values(this.read().credentials);
  }
  async delete(id: string) {
    const d = this.read();
    delete d.credentials[id];
    this.write(d);
  }
  async update(id: string, updates: Partial<StoredCredential>) {
    const d = this.read();
    if (d.credentials[id]) d.credentials[id] = { ...d.credentials[id], ...updates };
    this.write(d);
  }
  async clear() {
    this.write({ credentials: {}, session: null });
  }
  async saveSession(session: StoredSession) {
    const d = this.read();
    d.session = session;
    this.write(d);
  }
  async getSession() {
    return this.read().session;
  }
  async clearSession() {
    const d = this.read();
    d.session = null;
    this.write(d);
  }
}

// ----------------------------------------------------------------------
// The kit, the account, and the owner's signer
// ----------------------------------------------------------------------

function load(): Saved | undefined {
  return fs.existsSync(FILE) ? (JSON.parse(fs.readFileSync(FILE, "utf8")) as Saved) : undefined;
}

function save(s: Saved): void {
  ensureStateDir();
  writeAtomic(FILE, JSON.stringify(s, null, 2) + "\n", 0o600);
}

export function newPasskey(): Saved {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { credentialId: b64url(crypto.randomBytes(16)), privateKey: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"), counter: 0 };
}

async function kitFor(saved: Saved): Promise<SmartAccountKit> {
  // The deployer salts the account address and pays for the deployment; it
  // is never a signer of the account.
  const deployer = await localKey("passkey-deployer");
  return new SmartAccountKit({
    rpcUrl: stellar.rpc,
    networkPassphrase: stellar.networkPassphrase,
    accountWasmHash: stellar.smartAccount.accountWasmHash,
    webauthnVerifierAddress: stellar.smartAccount.webauthnVerifier,
    deployerSecret: deployer.secret(),
    rpId: RP_ID,
    rpName: "Orrery",
    allowedOrigins: [ORIGIN],
    webAuthn: new SoftAuthenticator(saved, () => save(saved)) as unknown as ConstructorParameters<typeof SmartAccountKit>[0]["webAuthn"],
    storage: new FileStorage(),
    indexerUrl: false,
  });
}

/** The passkey account, connected and ready to sign. */
async function connected(): Promise<{ kit: SmartAccountKit; saved: Saved & { contractId: string } }> {
  const saved = load();
  if (!saved?.contractId) throw new Error("no passkey account yet: run `npm run passkey -- create`");
  await restoreBirth(saved as Saved & { contractId: string });
  const kit = await kitFor(saved);
  const ok = await kit.connectWallet({ credentialId: saved.credentialId, contractId: saved.contractId });
  if (!ok) throw new Error(`could not connect to the passkey account ${saved.contractId}`);
  return { kit, saved: saved as Saved & { contractId: string } };
}

/**
 * If the kit's store lost the account (it was created before the store was a
 * file), put back the facts the kit records at creation. The kit checks them
 * all against the creation transaction on chain before it connects.
 */
async function restoreBirth(saved: Saved & { contractId: string }): Promise<void> {
  const storage = new FileStorage();
  if ((await storage.get(saved.credentialId)) || !saved.deployTx) return;
  const tx = await server.getTransaction(saved.deployTx);
  if (tx.status !== "SUCCESS") throw new Error(`creation transaction ${saved.deployTx} not found on RPC`);
  const jwk = crypto.createPublicKey(crypto.createPrivateKey({ key: Buffer.from(saved.privateKey, "base64"), format: "der", type: "pkcs8" })).export({ format: "jwk" });
  await storage.save({
    credentialId: saved.credentialId,
    publicKey: new Uint8Array(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")])),
    contractId: saved.contractId,
    createdAt: Date.now(),
    isPrimary: true,
    deploymentStatus: "deployed",
    birthWasmHash: stellar.smartAccount.accountWasmHash,
    creationTransactionHash: saved.deployTx,
    creationLedger: tx.ledger,
  });
}

/** The passkey account's address, if one was created on this machine. */
export function passkeyAccount(): string | undefined {
  return load()?.contractId;
}

/** Calls in an authorization tree: the root and everything under it. */
const callsIn = (call: xdr.SorobanAuthorizedInvocation): number => call.subInvocations.reduce((n, sub) => n + callsIn(sub), 1);

/**
 * Signers for a call the passkey account must authorize. `source` pays the
 * fees; it needs XLM and nothing else.
 */
export async function passkeySigners(source: Keypair): Promise<Signers> {
  const { kit, saved } = await connected();
  return {
    source,
    auth: [
      {
        address: saved.contractId,
        // Rule 0 is the account's default rule, whose only signer is the passkey.
        // The account wants a rule for every call the entry covers, nested ones too.
        sign: (entry: xdr.SorobanAuthorizationEntry) => kit.signAuthEntry(entry, { contextRuleIds: Array<number>(callsIn(entry.rootInvocation)).fill(0) }) as Promise<xdr.SorobanAuthorizationEntry>,
      },
    ],
  };
}

/**
 * The owner's signature: the owner key while it owns the hub, then the
 * passkey. With `guardian`, the guardian co-signs too (when the hub has one),
 * as every rule and perimeter change needs; payouts never ask for it.
 */
export async function ownerSigner(opts: { guardian?: boolean } = {}): Promise<Keypair | Signers> {
  const st = await state();
  const key = ownerKey();
  const extra = opts.guardian && st.guardian ? [keyAuth(await guardianKeyFor(st.guardian))] : [];
  if (st.owner === key.publicKey()) return extra.length ? { source: key, auth: extra } : key;
  if (st.owner === passkeyAccount()) {
    const s = await passkeySigners(key);
    return { ...s, auth: [...s.auth, ...extra] };
  }
  throw new Error(`the hub's owner is ${st.owner}; this machine holds neither its key nor its passkey`);
}

// ----------------------------------------------------------------------
// Commands
// ----------------------------------------------------------------------

async function create(): Promise<void> {
  const existing = load();
  if (existing?.contractId) {
    console.log(`passkey account already exists: ${existing.contractId}`);
    return;
  }
  const saved = existing ?? newPasskey();
  save(saved);
  const kit = await kitFor(saved);
  const r = await kit.createWallet("Orrery", "treasury owner", { autoSubmit: true });
  const hash = (r as { submitResult?: { hash?: string } }).submitResult?.hash;
  saved.contractId = r.contractId;
  saved.deployTx = hash;
  save(saved);
  console.log(`passkey account ${r.contractId} (credential ${saved.credentialId})`);
  if (hash) console.log(`deployed · ${explorerTx("stellar", hash)}`);
}

async function adopt(): Promise<void> {
  const { saved } = await connected();
  const st = await state();
  if (st.owner === saved.contractId) {
    console.log(`the hub is already owned by the passkey account ${saved.contractId}`);
    return;
  }
  const key = ownerKey();
  if (st.owner !== key.publicKey()) throw new Error(`the hub's owner is ${st.owner}, not this machine's owner key`);
  // The current owner signs as the transaction source; the passkey signs for
  // the new owner, which must accept.
  const signers = await passkeySigners(key);
  if (st.guardian) signers.auth.push(keyAuth(await guardianKeyFor(st.guardian)));
  const r = await transferOwnership(signers, saved.contractId);
  console.log(`hub ${hubId()} now belongs to the passkey account ${saved.contractId} · ${explorerTx("stellar", r.hash)}`);
  const d = loadDeployments();
  if (d.hub) d.hub.owner = saved.contractId;
  saveDeployments(d);
  recordEvidence("passkey", { at: new Date().toISOString(), account: saved.contractId, deployTx: saved.deployTx, previousOwner: key.publicKey(), transferTx: r.hash });
}

async function status(): Promise<void> {
  const saved = load();
  const owner = (await state()).owner;
  console.log(`hub owner      ${owner}`);
  console.log(`passkey account ${saved?.contractId ?? "none on this machine"}`);
  console.log(owner === saved?.contractId ? "owner calls need the passkey" : "owner calls use the owner key");
}

export async function passkey(args: string[]): Promise<void> {
  const cmd = args[0] ?? "status";
  if (cmd === "create") return create();
  if (cmd === "adopt") return adopt();
  if (cmd === "status") return status();
  throw new Error("usage: npm run passkey -- <create|adopt|status>");
}
