// Stellar side: keys, Soroban calls, events, and the classic operations the
// challenge needs (trustline, buying USDC on the testnet DEX).

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { STATE_DIR, ensureStateDir, stellar } from "./config.ts";

export { Keypair, xdr };

export const server = new rpc.Server(stellar.rpc);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ----------------------------------------------------------------------
// ScVal builders (contracttype structs are maps with sorted symbol keys,
// enums are vectors that start with the variant name)
// ----------------------------------------------------------------------

export const sv = {
  sym: (s: string) => xdr.ScVal.scvSymbol(s),
  i128: (v: bigint | number) => nativeToScVal(BigInt(v), { type: "i128" }),
  u64: (v: bigint | number) => nativeToScVal(BigInt(v), { type: "u64" }),
  u32: (v: number) => xdr.ScVal.scvU32(v),
  bool: (v: boolean) => xdr.ScVal.scvBool(v),
  bytes: (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b)),
  address: (a: string) => Address.fromString(a).toScVal(),
  struct: (fields: Record<string, xdr.ScVal>) =>
    xdr.ScVal.scvMap(
      Object.keys(fields)
        .sort()
        .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
    ),
  variant: (tag: string, ...values: xdr.ScVal[]) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(tag), ...values]),
};

export const native = (v: xdr.ScVal) => scValToNative(v);

// ----------------------------------------------------------------------
// Keys
// ----------------------------------------------------------------------

/** A stellar CLI identity (the owner is `dev` on this project's testnet). */
export function cliIdentity(name: string): Keypair {
  for (const args of [["keys", "secret", name], ["keys", "show", name]]) {
    try {
      const out = execFileSync("stellar", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (out.startsWith("S")) return Keypair.fromSecret(out);
    } catch {}
  }
  throw new Error(`no stellar CLI identity "${name}" (or set STELLAR_SECRET)`);
}

/** The owner key: STELLAR_SECRET, or the stellar CLI identity (default `dev`). */
export function ownerKey(): Keypair {
  if (process.env.STELLAR_SECRET) return Keypair.fromSecret(process.env.STELLAR_SECRET);
  return cliIdentity(process.env.STELLAR_IDENTITY ?? "dev");
}

export async function friendbot(publicKey: string): Promise<void> {
  const res = await fetch(`${stellar.friendbot}?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok && !(await res.text()).includes("already funded")) throw new Error(`friendbot failed for ${publicKey}`);
}

export async function accountExists(publicKey: string): Promise<boolean> {
  try {
    await server.getAccount(publicKey);
    return true;
  } catch {
    return false;
  }
}

/**
 * A local throwaway testnet key (relayer, pilot), kept in .orrery/ (git
 * ignored) and funded by friendbot on first use. It needs XLM only: moving
 * treasury money or relaying messages gives it no power over the treasury.
 */
export async function localKey(name: string): Promise<Keypair> {
  ensureStateDir();
  const file = path.join(STATE_DIR, `${name}.key`);
  let kp: Keypair;
  if (fs.existsSync(file)) {
    kp = Keypair.fromSecret(fs.readFileSync(file, "utf8").trim());
  } else {
    kp = Keypair.random();
    fs.writeFileSync(file, kp.secret() + "\n", { mode: 0o600 });
  }
  if (!(await accountExists(kp.publicKey()))) await friendbot(kp.publicKey());
  return kp;
}

/** A fresh account funded by friendbot (the challenge's attacker). */
export async function freshKey(): Promise<Keypair> {
  const kp = Keypair.random();
  await friendbot(kp.publicKey());
  return kp;
}

// ----------------------------------------------------------------------
// Soroban calls
// ----------------------------------------------------------------------

/** A contract refused the call with its own error code (simulation or tx). */
export class ContractError extends Error {
  constructor(
    readonly code: number,
    readonly detail: string,
  ) {
    super(`contract error ${code}`);
  }
}

export function contractCode(text: string): number | undefined {
  const m = /Error\(Contract, #(\d+)\)/.exec(text);
  return m ? Number(m[1]) : undefined;
}

/** A transaction that reached the ledger and failed there (its fee is spent, nothing else changed). */
export class TxFailed extends Error {
  constructor(
    readonly hash: string,
    /** `Error(Auth, invalid_action)`, `contract error 105`, or the result code. */
    readonly reason: string,
    readonly code?: number,
    /** The address whose authorization was missing, for auth failures. */
    readonly who?: string,
  ) {
    super(`transaction ${hash} failed: ${reason}${who ? ` (${who})` : ""}`);
  }
}

/** Why a ledger transaction failed, from its diagnostic events. */
function failure(hash: string, r: rpc.Api.GetFailedTransactionResponse): TxFailed {
  const text = JSON.stringify(r.diagnosticEventsXdr ?? [], (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  const code = /"error":\{"contract":(\d+)\}/.exec(text)?.[1];
  if (code) return new TxFailed(hash, `contract error ${code}`, Number(code));
  const auth = /"error":\{"auth":"(\w+)"\}/.exec(text)?.[1];
  if (auth) {
    const who = /"error":\{"auth":"\w+"\}\}\],"data":\{"vec":\[\{"string":"[^"]*"\},\{"address":"(\w+)"/.exec(text)?.[1];
    return new TxFailed(hash, `Error(Auth, ${auth})`, undefined, who);
  }
  return new TxFailed(hash, String((r.resultXdr as unknown as { result?: { type?: string } }).result?.type ?? "failed"));
}

export interface TxResult<T = unknown> {
  hash: string;
  ledger: number;
  /** Ledger close time, unix seconds. */
  closedAt: number;
  result: T;
  feeStroops: number;
}

function call(source: Account, contractId: string, method: string, args: xdr.ScVal[]) {
  return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: stellar.networkPassphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(120)
    .build();
}

function simulationFailure(sim: rpc.Api.SimulateTransactionErrorResponse): Error {
  const code = contractCode(sim.error);
  return code === undefined ? new Error(sim.error.split("\n")[0]) : new ContractError(code, sim.error);
}

/** Read-only call. `source` may be any existing account; nothing is signed. */
export async function simulate<T = unknown>(contractId: string, method: string, args: xdr.ScVal[], source?: string): Promise<T> {
  const account = new Account(source ?? READER, "0");
  const sim = await server.simulateTransaction(call(account, contractId, method, args));
  if (rpc.Api.isSimulationError(sim)) throw simulationFailure(sim);
  const ret = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
  return (ret ? scValToNative(ret) : undefined) as T;
}

/** Any funded testnet account works as the source of a simulation. */
let READER = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
export function setReader(publicKey: string): void {
  READER = publicKey;
}

/** Signs the auth entries of one address the transaction source cannot sign for (a smart account). */
export interface AuthSigner {
  address: string;
  sign(entry: xdr.SorobanAuthorizationEntry): Promise<xdr.SorobanAuthorizationEntry>;
}

/** A plain Stellar key that signs its own auth entries without being the transaction source (the guardian). */
export function keyAuth(kp: Keypair): AuthSigner {
  return {
    address: kp.publicKey(),
    async sign(entry) {
      const until = (await server.getLatestLedger()).sequence + 120;
      return authorizeEntry(entry, kp, until, stellar.networkPassphrase);
    },
  };
}

/** A source account (sequence and fees) plus signers for other addresses. */
export interface Signers {
  source: Keypair;
  auth: AuthSigner[];
}

export type Signer = Keypair | Signers;

/** Signed call, submitted and awaited. Throws ContractError if the contract refuses. */
export async function invoke<T = unknown>(signer: Signer, contractId: string, method: string, args: xdr.ScVal[]): Promise<TxResult<T>> {
  if (signer instanceof Keypair) return hostOp<T>(signer, new Contract(contractId).call(method, ...args));
  return invokeWithAuth<T>(signer, contractId, method, args);
}

/** The address an auth entry's credentials speak for, if they are address credentials. */
function authAddress(entry: xdr.SorobanAuthorizationEntry): string | undefined {
  const c = entry.credentials as unknown as { type: string; address?: { address: xdr.ScAddress }; addressV2?: { address: xdr.ScAddress } };
  const creds = c.type === "sorobanCredentialsAddress" ? c.address : c.type === "sorobanCredentialsAddressV2" ? c.addressV2 : undefined;
  return creds ? Address.fromScAddress(creds.address).toString() : undefined;
}

/**
 * A call that other addresses must authorize: simulate to learn which, have
 * their signers sign, simulate again (signatures change the resources, and a
 * WebAuthn check is not cheap), then sign the envelope and submit.
 */
async function invokeWithAuth<T>(s: Signers, contractId: string, method: string, args: xdr.ScVal[]): Promise<TxResult<T>> {
  const account = await server.getAccount(s.source.publicKey());
  const build = (auth: xdr.SorobanAuthorizationEntry[]) =>
    new TransactionBuilder(new Account(account.accountId(), account.sequenceNumber()), { fee: BASE_FEE, networkPassphrase: stellar.networkPassphrase })
      .addOperation(Operation.invokeContractFunction({ contract: contractId, function: method, args, auth }))
      .setTimeout(120)
      .build();
  const first = await server.simulateTransaction(build([]));
  if (rpc.Api.isSimulationError(first)) throw simulationFailure(first);
  const entries = (first as rpc.Api.SimulateTransactionSuccessResponse).result?.auth ?? [];
  const signed = await Promise.all(
    entries.map(async (entry) => {
      const who = authAddress(entry);
      if (!who) return entry; // the source account's own authorization
      const signer = s.auth.find((a) => a.address === who);
      if (!signer) throw new Error(`no signer for ${who}, which must authorize ${method}`);
      return signer.sign(entry);
    }),
  );
  const tx = build(signed);
  const second = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(second)) throw simulationFailure(second);
  const prepared = rpc.assembleTransaction(tx, second).build();
  prepared.sign(s.source);
  const res = await submit(prepared);
  const ret = res.returnValue;
  return { ...res, result: (ret ? scValToNative(ret) : undefined) as T };
}

/**
 * Submit a call with some of its signatures left out, so the refusal is
 * recorded on the ledger as a failed transaction: resources come from a
 * simulation with every signature, then only the entries whose address
 * `keep` accepts go in. Returns the failure (its hash is the proof).
 */
export async function refusedOnLedger(s: Signers, contractId: string, method: string, args: xdr.ScVal[], keep: (address: string) => boolean): Promise<TxFailed> {
  const account = await server.getAccount(s.source.publicKey());
  const build = (auth: xdr.SorobanAuthorizationEntry[]) =>
    new TransactionBuilder(new Account(account.accountId(), account.sequenceNumber()), { fee: BASE_FEE, networkPassphrase: stellar.networkPassphrase })
      .addOperation(Operation.invokeContractFunction({ contract: contractId, function: method, args, auth }))
      .setTimeout(120)
      .build();
  const first = await server.simulateTransaction(build([]));
  if (rpc.Api.isSimulationError(first)) throw simulationFailure(first);
  const entries = (first as rpc.Api.SimulateTransactionSuccessResponse).result?.auth ?? [];
  const signed = await Promise.all(
    entries.map(async (entry) => {
      const who = authAddress(entry);
      const signer = who ? s.auth.find((a) => a.address === who) : undefined;
      return signer ? signer.sign(entry) : entry;
    }),
  );
  const full = await server.simulateTransaction(build(signed));
  if (rpc.Api.isSimulationError(full)) throw simulationFailure(full);
  const partial = signed.filter((entry) => {
    const who = authAddress(entry);
    return !who || keep(who);
  });
  if (!partial.length) throw new Error("refusedOnLedger needs at least one signature to keep");
  const tx = rpc.assembleTransaction(build(partial), full).build();
  tx.sign(s.source);
  try {
    await submit(tx);
  } catch (err) {
    if (err instanceof TxFailed) return err;
    throw err;
  }
  throw new Error(`${method} was accepted without the signatures left out`);
}

/** Any Soroban host-function operation (call, upload, create), simulated, signed and awaited. */
export async function hostOp<T = unknown>(kp: Keypair, op: xdr.Operation): Promise<TxResult<T>> {
  const account = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: stellar.networkPassphrase }).addOperation(op).setTimeout(120).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw simulationFailure(sim);
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(kp);
  const res = await submit(prepared);
  const ret = res.returnValue;
  return { ...res, result: (ret ? scValToNative(ret) : undefined) as T };
}

/**
 * Extend the TTL of ledger entries to `extendTo` ledgers from now. Anyone may
 * pay for this, and no contract code runs.
 */
export async function extendTtl(kp: Keypair, keys: xdr.LedgerKey[], extendTo: number): Promise<TxResult<undefined>> {
  const account = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: stellar.networkPassphrase })
    .setSorobanData(new SorobanDataBuilder().setReadOnly(keys).build())
    .addOperation(Operation.extendFootprintTtl({ extendTo }))
    .setTimeout(120)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(kp);
  return { ...(await submit(prepared)), result: undefined };
}

/** Classic operations (trustline, path payment), signed by `kp`. */
export async function classic(kp: Keypair, ops: xdr.Operation[]): Promise<TxResult<undefined>> {
  const account = await server.getAccount(kp.publicKey());
  const b = new TransactionBuilder(account, { fee: "10000", networkPassphrase: stellar.networkPassphrase }).setTimeout(120);
  for (const op of ops) b.addOperation(op);
  const tx = b.build();
  tx.sign(kp);
  const res = await submit(tx);
  return { ...res, result: undefined };
}

async function submit(tx: ReturnType<TransactionBuilder["build"]>) {
  let sent = await server.sendTransaction(tx);
  for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 10; i++) {
    await sleep(2000);
    sent = await server.sendTransaction(tx);
  }
  if (sent.status === "ERROR") {
    throw new Error(`transaction rejected: ${sent.errorResult?.result.type ?? "unknown"}`);
  }
  const hash = sent.hash;
  for (let i = 0; i < 90; i++) {
    const r = await server.getTransaction(hash);
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        hash,
        ledger: r.ledger,
        closedAt: Number(r.createdAt),
        returnValue: r.returnValue,
        feeStroops: Number(r.resultXdr.feeCharged),
      };
    }
    if (r.status === rpc.Api.GetTransactionStatus.FAILED) throw failure(hash, r);
    await sleep(1000);
  }
  throw new Error(`transaction ${hash} not confirmed after 90 s`);
}

// ----------------------------------------------------------------------
// Events
// ----------------------------------------------------------------------

export interface ChainEvent {
  id: string;
  ledger: number;
  closedAt: string;
  txHash: string;
  contractId: string;
  name: string;
  topics: unknown[];
  data: Record<string, unknown>;
}

/** A `getEvents` filter. */
export interface EventFilter {
  type: "contract";
  contractIds: string[];
  topics?: string[][];
}

/**
 * USDC transfers into `to` (topics: "transfer", from, to, asset). Money that
 * reaches the vault without a hub event: the first funding, donations, a
 * retired hub's last payout, and a venue paying back a withdrawal.
 */
export function transfersInto(to: string): EventFilter {
  const topic = [xdr.ScVal.scvSymbol("transfer").toXDR("base64"), "*", Address.fromString(to).toScVal().toXDR("base64"), "*"];
  return { type: "contract", contractIds: [stellar.usdc], topics: [topic] };
}

/** Contract events from `startLedger` on (or after `cursor`), plus any `extra` filters. */
export async function events(
  contractIds: string[],
  from: { startLedger: number } | { cursor: string },
  limit = 200,
  extra: EventFilter[] = [],
): Promise<{ events: ChainEvent[]; cursor: string; latestLedger: number }> {
  const req = {
    filters: [{ type: "contract" as const, contractIds }, ...extra],
    limit,
    ...("cursor" in from ? { cursor: from.cursor } : { startLedger: from.startLedger }),
  };
  const res = await server.getEvents(req as rpc.Api.GetEventsRequest);
  const out: ChainEvent[] = res.events.map((e) => {
    const topics = e.topic.map((t) => scValToNative(t));
    const value = scValToNative(e.value);
    return {
      id: e.id,
      ledger: e.ledger,
      closedAt: e.ledgerClosedAt,
      txHash: e.txHash,
      contractId: e.contractId?.toString() ?? "",
      name: String(topics[0] ?? ""),
      topics: topics.slice(1),
      data: value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : { value },
    };
  });
  return { events: out, cursor: res.cursor, latestLedger: res.latestLedger };
}

export async function latestLedger(): Promise<number> {
  return (await server.getLatestLedger()).sequence;
}

// ----------------------------------------------------------------------
// USDC
// ----------------------------------------------------------------------

export const USDC = new Asset("USDC", stellar.usdcIssuer);

export async function usdcBalance(address: string): Promise<bigint> {
  try {
    return BigInt(await simulate<bigint>(stellar.usdc, "balance", [sv.address(address)]));
  } catch {
    return 0n;
  }
}

/** Codes of the Stellar Asset Contract that mean an address cannot be credited. */
export const RECEIVE_REFUSALS: Record<number, string> = {
  6: "its account does not exist",
  11: "its USDC trustline is not authorized",
  13: "it has no USDC trustline (or no account)",
};

/**
 * Why the USDC contract would refuse to credit `address`, or undefined when it
 * would not: a free simulation of a 1-stroop transfer from `from` (which must
 * hold USDC). A payout to such a payee fails until the payee fixes it.
 */
export async function cannotReceiveUsdc(address: string, from: string): Promise<string | undefined> {
  try {
    await simulate(stellar.usdc, "transfer", [sv.address(from), sv.address(address), sv.i128(1n)]);
    return undefined;
  } catch (err) {
    if (err instanceof ContractError && RECEIVE_REFUSALS[err.code]) return RECEIVE_REFUSALS[err.code];
    if (err instanceof ContractError && err.code === 10) return undefined; // `from` holds no USDC: no answer
    throw err;
  }
}

/** Add a USDC trustline unless the account has one (needed to receive tips). Returns the tx hash if one was sent. */
export async function ensureUsdcTrust(kp: Keypair): Promise<string | undefined> {
  const res = await fetch(`${stellar.horizon}/accounts/${kp.publicKey()}`);
  if (res.ok) {
    const account = (await res.json()) as { balances: { asset_code?: string; asset_issuer?: string }[] };
    if (account.balances.some((b) => b.asset_code === "USDC" && b.asset_issuer === stellar.usdcIssuer)) return undefined;
  }
  return (await classic(kp, [Operation.changeTrust({ asset: USDC })])).hash;
}

/** Trust USDC and buy `amount` (7-decimal string, e.g. "1.5") with XLM on the testnet DEX. */
export async function buyUsdc(kp: Keypair, amount: string, maxXlm = "200"): Promise<TxResult<undefined>> {
  return classic(kp, [
    Operation.changeTrust({ asset: USDC }),
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: maxXlm,
      destination: kp.publicKey(),
      destAsset: USDC,
      destAmount: amount,
      path: [],
    }),
  ]);
}

/** The 32-byte CCTP address of a Soroban contract (its contract id hash). */
export function contract32(contractId: string): `0x${string}` {
  return `0x${Buffer.from(Address.fromString(contractId).toBuffer()).toString("hex")}`;
}

/** A Soroban contract id from its 32-byte CCTP address. */
export function contractFrom32(word32: string): string {
  return Address.contract(Buffer.from(word32.replace(/^0x/, ""), "hex")).toString();
}
