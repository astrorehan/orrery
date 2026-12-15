// CCTP V2 message layout and Orrery's command and receipt bodies.
// Mirrors contracts/hub/src/cctp.rs and contracts/spoke/src/OrrerySpoke.sol.

export const STELLAR_DOMAIN = 27;
export const FINALIZED = 2000;
export const HEADER_LEN = 148;
export const HOOK_AT = HEADER_LEN + 228;
export const VERSION = 1;
export const KIND_RECALL = 1;
export const KIND_REPORT = 2;
export const KIND_RECEIPT = 3;
export const COMMAND_LEN = 74;
export const RECEIPT_LEN = 114;

export interface Header {
  version: number;
  sourceDomain: number;
  destinationDomain: number;
  nonce: string;
  sender: string;
  recipient: string;
  destinationCaller: string;
  minFinality: number;
  finalityExecuted: number;
  body: Buffer;
}

export interface Burn {
  burnToken: string;
  mintRecipient: string;
  /** 6 decimals. */
  amount6: bigint;
  messageSender: string;
  maxFee6: bigint;
  feeExecuted6: bigint;
  hookData: Buffer;
  /** Our flight id, when the hook carries one. */
  hookId?: bigint;
}

export interface Receipt {
  seq: bigint;
  id: bigint;
  bal6: bigint;
  inMin6: bigint;
  out6: bigint;
}

export interface Command {
  kind: number;
  id: bigint;
  amount6: bigint;
  maxFee6: bigint;
}

export function bytes(hex: string | Uint8Array): Buffer {
  if (typeof hex !== "string") return Buffer.from(hex);
  return Buffer.from(hex.replace(/^0x/, ""), "hex");
}

export function hex(b: Uint8Array): `0x${string}` {
  return `0x${Buffer.from(b).toString("hex")}`;
}

const word = (b: Buffer, at: number) => hex(b.subarray(at, at + 32));
const u256 = (b: Buffer, at: number) => BigInt(word(b, at));

export function parseHeader(message: string | Uint8Array): Header {
  const m = bytes(message);
  if (m.length < HEADER_LEN) throw new Error(`CCTP message too short (${m.length} bytes)`);
  return {
    version: m.readUInt32BE(0),
    sourceDomain: m.readUInt32BE(4),
    destinationDomain: m.readUInt32BE(8),
    nonce: word(m, 12),
    sender: word(m, 44),
    recipient: word(m, 76),
    destinationCaller: word(m, 108),
    minFinality: m.readUInt32BE(140),
    finalityExecuted: m.readUInt32BE(144),
    body: m.subarray(HEADER_LEN),
  };
}

/** The burn fields of a TokenMessenger message, or undefined if it is not one. */
export function parseBurn(message: string | Uint8Array): Burn | undefined {
  const m = bytes(message);
  if (m.length < HOOK_AT) return undefined;
  const hookData = m.subarray(HOOK_AT);
  return {
    burnToken: word(m, HEADER_LEN + 4),
    mintRecipient: word(m, HEADER_LEN + 36),
    amount6: u256(m, HEADER_LEN + 68),
    messageSender: word(m, HEADER_LEN + 100),
    maxFee6: u256(m, HEADER_LEN + 132),
    feeExecuted6: u256(m, HEADER_LEN + 164),
    hookData,
    hookId: hookData.length >= 8 ? hookData.readBigUInt64BE(0) : undefined,
  };
}

export function parseReceipt(body: Uint8Array): Receipt | undefined {
  const b = Buffer.from(body);
  if (b.length !== RECEIPT_LEN || b[0] !== VERSION || b[1] !== KIND_RECEIPT) return undefined;
  return {
    seq: b.readBigUInt64BE(2),
    id: b.readBigUInt64BE(10),
    bal6: u256(b, 18),
    inMin6: u256(b, 50),
    out6: u256(b, 82),
  };
}

export function parseCommand(body: Uint8Array): Command | undefined {
  const b = Buffer.from(body);
  if (b.length !== COMMAND_LEN || b[0] !== VERSION) return undefined;
  return { kind: b[1], id: b.readBigUInt64BE(2), amount6: u256(b, 10), maxFee6: u256(b, 42) };
}

/** A 20-byte EVM address as a 32-byte CCTP address. */
export function evmTo32(address: string): `0x${string}` {
  return `0x${address.toLowerCase().replace(/^0x/, "").padStart(64, "0")}`;
}

/** The EVM address inside a 32-byte CCTP address. */
export function evmFrom32(word32: string): `0x${string}` {
  return `0x${word32.replace(/^0x/, "").slice(24)}`;
}

/** Circle's Forwarding Service hook, as the hub writes it. */
export const FORWARD_HOOK = Buffer.concat([Buffer.from("cctp-forward"), Buffer.alloc(20)]);

export const isForwarded = (b: Burn) => b.hookData.subarray(0, 12).toString() === "cctp-forward";

/** Stroops (7 decimals) to a USDC string. */
export function usdc7(stroops: bigint | number, digits = 2): string {
  const v = Number(stroops) / 1e7;
  return v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 7) });
}

/** A decimal USDC string ("12.5", "-3") to stroops. Throws on anything else. */
export function parseUsdc(text: string): bigint {
  const m = /^(-?)(\d+)(?:\.(\d{1,7}))?$/.exec(text.trim());
  if (!m) throw new Error(`not a USDC amount: ${JSON.stringify(text)}`);
  const v = BigInt(m[2]) * 10_000_000n + BigInt((m[3] ?? "").padEnd(7, "0"));
  return m[1] ? -v : v;
}

/** Stroops to an exact decimal string with no grouping ("9.945055"), for machines. */
export function plainUsdc(stroops: bigint): string {
  const sign = stroops < 0n ? "-" : "";
  const v = stroops < 0n ? -stroops : stroops;
  const frac = (v % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${sign}${v / 10_000_000n}${frac ? "." + frac : ""}`;
}

/** CCTP units (6 decimals) to a USDC string. */
export function usdc6(units: bigint | number, digits = 2): string {
  return usdc7(BigInt(units) * 10n, digits);
}
