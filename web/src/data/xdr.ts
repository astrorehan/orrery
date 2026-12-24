// Just enough Stellar XDR to talk to the contracts from a browser: build a
// transaction that calls one contract function (to simulate, or to sign and
// send) or buys test USDC, and decode the SCVal values that come back in
// results and events.
// The full SDK would add hundreds of kilobytes and a Buffer polyfill for these
// few shapes.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const VERSION = { G: 6 << 3, C: 2 << 3, M: 12 << 3, S: 18 << 3 } as const

function crc16(bytes: Uint8Array): number {
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc
}

function base32(bytes: Uint8Array): string {
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

function unbase32(text: string): Uint8Array {
  const out: number[] = []
  let bits = 0
  let value = 0
  for (const char of text) {
    const index = ALPHABET.indexOf(char)
    if (index < 0) throw new Error('invalid strkey')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Uint8Array.from(out)
}

/** A G… account or C… contract address from its 32-byte key (S… for a secret seed). */
export function strkey(kind: keyof typeof VERSION, payload: Uint8Array): string {
  const body = new Uint8Array(1 + payload.length)
  body[0] = VERSION[kind]
  body.set(payload, 1)
  const crc = crc16(body)
  const full = new Uint8Array(body.length + 2)
  full.set(body)
  full[body.length] = crc & 0xff
  full[body.length + 1] = crc >> 8
  return base32(full)
}

/** Whether `text` is a whole address (or secret) of one of these kinds, checksum included. */
export function isStrkey(text: string, ...kinds: (keyof typeof VERSION)[]): boolean {
  if (!/^[A-Z2-7]{56}$/.test(text) || !kinds.some(kind => text.startsWith(kind))) return false
  try {
    return unstrkey(text).length === 32
  } catch {
    return false
  }
}

/** The 32-byte key inside a G… or C… address; throws on a bad checksum. */
export function unstrkey(address: string): Uint8Array {
  const raw = unbase32(address)
  const body = raw.subarray(0, raw.length - 2)
  const crc = crc16(body)
  if (raw[raw.length - 2] !== (crc & 0xff) || raw[raw.length - 1] !== crc >> 8) throw new Error('bad strkey checksum')
  return body.slice(1)
}

export const toHex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

export const fromHex = (text: string): Uint8Array => Uint8Array.from(text.replace(/^0x/, '').match(/../g) ?? [], pair => parseInt(pair, 16))

export function toBase64(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}

export function fromBase64(text: string): Uint8Array {
  const raw = atob(text)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

// ----------------------------------------------------------------------
// Writing
// ----------------------------------------------------------------------

class Writer {
  private bytes: number[] = []
  u32(value: number) {
    this.bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff)
    return this
  }
  u64(value: bigint) {
    const v = BigInt.asUintN(64, value)
    return this.u32(Number(v >> 32n)).u32(Number(v & 0xffffffffn))
  }
  fixed(data: Uint8Array) {
    this.bytes.push(...data)
    return this
  }
  opaque(data: Uint8Array) {
    this.u32(data.length).fixed(data)
    while (this.bytes.length % 4) this.bytes.push(0)
    return this
  }
  string(text: string) {
    return this.opaque(new TextEncoder().encode(text))
  }
  done() {
    return Uint8Array.from(this.bytes)
  }
}

/** Arguments for a contract call, in the SCVal shapes the hub and the desk take. An enum is a vec that starts with its variant. */
export type Arg =
  | { symbol: string } | { string: string } | { bytes: Uint8Array } | { i128: bigint } | { u64: bigint } | { u32: number }
  | { address: string } | { map: [string, Arg][] } | { vec: Arg[] } | { none: true }

function writeArg(w: Writer, arg: Arg) {
  if ('symbol' in arg) w.u32(15).string(arg.symbol)
  else if ('string' in arg) w.u32(14).string(arg.string)
  else if ('bytes' in arg) w.u32(13).opaque(arg.bytes)
  else if ('none' in arg) w.u32(1)
  else if ('vec' in arg) {
    w.u32(16).u32(1).u32(arg.vec.length)
    for (const item of arg.vec) writeArg(w, item)
  }
  else if ('i128' in arg) w.u32(10).u64(arg.i128 >> 64n).u64(arg.i128)
  else if ('u64' in arg) w.u32(5).u64(arg.u64)
  else if ('u32' in arg) w.u32(3).u32(arg.u32)
  else if ('map' in arg) {
    // A contract struct: a map keyed by field name, in sorted order.
    const fields = [...arg.map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    w.u32(17).u32(1).u32(fields.length)
    for (const [key, value] of fields) {
      w.u32(15).string(key)
      writeArg(w, value)
    }
  }
  else if (arg.address.startsWith('C')) w.u32(18).u32(1).fixed(unstrkey(arg.address))
  else w.u32(18).u32(0).u32(0).fixed(unstrkey(arg.address))
}

/** One argument as base64 XDR, e.g. a topic in a `getEvents` filter. */
export function argBase64(arg: Arg): string {
  const w = new Writer()
  writeArg(w, arg)
  return toBase64(w.done())
}

/**
 * A `getEvents` filter for USDC transfers into `to`: money that reaches the
 * hub with no event of its own (the first funding, donations, a retired hub's
 * last payout, a venue paying back a withdrawal).
 */
export const transfersInto = (usdc: string, to: string) => ({
  type: 'contract',
  contractIds: [usdc],
  topics: [[argBase64({ symbol: 'transfer' }), '*', argBase64({ address: to }), '*']],
})

/** What the desk wrote about a treasury: its opening, who put money in, the payouts' labels. */
export const deskAbout = (desk: string, treasury: string) => {
  const topic = argBase64({ address: treasury })
  return { type: 'contract', contractIds: [desk], topics: [['*', topic], ['*', topic, '*']] }
}

/** What every Transaction here starts with. */
interface Head {
  source: string
  fee?: number
  seq?: bigint
  /** Unix seconds after which the network drops the transaction. */
  maxTime?: bigint
}

function writeHead({ source, fee = 100, seq = 1n, maxTime }: Head, operations: number): Writer {
  const w = new Writer()
  w.u32(0).fixed(unstrkey(source)) // MuxedAccount: KEY_TYPE_ED25519
  w.u32(fee)
  w.u64(seq)
  if (maxTime) w.u32(1).u64(0n).u64(maxTime) // PRECOND_TIME
  else w.u32(0) // PRECOND_NONE
  w.u32(0) // MEMO_NONE
  return w.u32(operations)
}

/** A contract, one of its functions, and what it is given. */
export interface Call {
  contract: string
  fn: string
  args?: Arg[]
  /** The calls it makes in turn that need the same account's consent. */
  inside?: Call[]
}

/** A call and every call listed inside it. */
export const callsIn = ({ inside = [] }: Call): number => inside.reduce((sum, call) => sum + callsIn(call), 1)

/** InvokeContractArgs. */
function writeCall(w: Writer, { contract, fn, args = [] }: Call): Writer {
  w.u32(1).fixed(unstrkey(contract)) // SC_ADDRESS_TYPE_CONTRACT
  w.string(fn).u32(args.length)
  for (const arg of args) writeArg(w, arg)
  return w
}

export interface Invocation extends Head, Call {
  /** From a simulation: the authorizations to include, and the resources (SorobanTransactionData), as XDR. */
  auth?: Uint8Array[]
  resources?: Uint8Array
}

/** A Transaction (the struct a signature covers) with one invokeHostFunction operation. */
export function transaction({ contract, fn, args, auth = [], resources, ...head }: Invocation): Uint8Array {
  const w = writeHead(head, 1)
  w.u32(0) // no operation source
  w.u32(24) // INVOKE_HOST_FUNCTION
  w.u32(0) // HOST_FUNCTION_TYPE_INVOKE_CONTRACT
  writeCall(w, { contract, fn, args })
  w.u32(auth.length)
  for (const entry of auth) w.fixed(entry)
  if (resources) w.u32(1).fixed(resources) // ext v1: SorobanTransactionData
  else w.u32(0)
  return w.done()
}

/** SorobanAuthorizedInvocation: this call, and of those it makes in turn only the ones listed inside it. */
function writeAllowed(w: Writer, call: Call): Writer {
  const { inside = [] } = call
  writeCall(w.u32(0), call).u32(inside.length)
  for (const next of inside) writeAllowed(w, next)
  return w
}

/** An account's consent to one call that another account sends: once, and until a ledger. */
export interface Consent { who: string; nonce: bigint; until: number }
/** `signature` is a key's 64 bytes. An account that is a contract (C…) has a form of its own, so there it is an SCVal, as XDR. */
export interface SignedConsent extends Consent { signature: Uint8Array }

/** What the signature of a consent covers (HashIDPreimage, ENVELOPE_TYPE_SOROBAN_AUTHORIZATION). */
export const consentPayload = (networkId: Uint8Array, call: Call, { nonce, until }: Consent): Uint8Array =>
  writeAllowed(new Writer().u32(9).fixed(networkId).u64(nonce).u32(until), call).done()

/**
 * The consent a transaction carries for a call (SorobanAuthorizationEntry):
 * that of an account which signed it, or, with none given, of the account that
 * sends the transaction.
 */
export function authorization(call: Call, consent?: SignedConsent): Uint8Array {
  const w = new Writer()
  if (!consent) return writeAllowed(w.u32(0), call).done() // SOROBAN_CREDENTIALS_SOURCE_ACCOUNT
  const { who, nonce, until, signature } = consent
  w.u32(1) // SOROBAN_CREDENTIALS_ADDRESS
  if (who.startsWith('C')) w.u32(1).fixed(unstrkey(who)) // a contract
  else w.u32(0).u32(0).fixed(unstrkey(who)) // a key
  w.u64(nonce).u32(until)
  if (who.startsWith('C')) w.fixed(signature)
  else writeArg(w, { vec: [{ map: [['public_key', { bytes: unstrkey(who) }], ['signature', { bytes: signature }]] }] })
  return writeAllowed(w, call).done()
}

/** The hash of these bytes is what the desk opens an owner's treasury under (`open` in contracts/desk). */
export function treasurySeed(owner: string, salt: Uint8Array): Uint8Array {
  const w = new Writer()
  writeArg(w, { address: owner })
  return w.fixed(salt).done()
}

/** The hash of these bytes is the id of a contract that `deployer` makes under `salt` (HashIDPreimage, ENVELOPE_TYPE_CONTRACT_ID). */
export const contractIdPayload = (networkId: Uint8Array, deployer: string, salt: Uint8Array): Uint8Array =>
  new Writer().u32(8).fixed(networkId).u32(0).u32(1).fixed(unstrkey(deployer)).fixed(salt).done()

/** Kinds of envelope: a transaction, and a fee bump around one. */
const TX = 2
const FEE_BUMP = 5

export interface Signature { hint: Uint8Array; signature: Uint8Array }

/** What a signature covers: the network id, the kind of envelope, then the transaction. */
export function signaturePayload(networkId: Uint8Array, tx: Uint8Array, bump = false): Uint8Array {
  return new Writer().fixed(networkId).u32(bump ? FEE_BUMP : TX).fixed(tx).done()
}

function writeSignatures(w: Writer, signatures: Signature[]): Writer {
  w.u32(signatures.length)
  for (const { hint, signature } of signatures) w.fixed(hint).opaque(signature)
  return w
}

/** A transaction envelope and its signatures, as base64. */
export function envelope(tx: Uint8Array, signatures: Signature[] = [], bump = false): string {
  return toBase64(writeSignatures(new Writer().u32(bump ? FEE_BUMP : TX).fixed(tx), signatures).done())
}

/** The most a transaction's own fee field holds, in stroops: about 429 XLM. */
export const MOST_FEE = 0xffff_ffff

/**
 * A FeeBumpTransaction: `payer` pays up to `fee` stroops for the signed
 * transaction inside. Its fee field takes any amount.
 */
export function feeBump(payer: string, fee: bigint, tx: Uint8Array, signatures: Signature[]): Uint8Array {
  const w = new Writer()
  w.u32(0).fixed(unstrkey(payer)) // MuxedAccount: KEY_TYPE_ED25519
  w.u64(fee)
  writeSignatures(w.u32(TX).fixed(tx), signatures)
  w.u32(0) // ext v0
  return w.done()
}

/** An unsigned envelope, for simulateTransaction: it can never be submitted. */
export function invocation(source: string, contract: string, fn: string, args: Arg[] = [], auth: Uint8Array[] = []): string {
  return envelope(transaction({ source, contract, fn, args, auth }))
}

/** A 4-letter classic asset (ASSET_TYPE_CREDIT_ALPHANUM4): its code, then its issuer. */
function writeAsset4(w: Writer, code: string, issuer: string) {
  const bytes = new Uint8Array(4)
  bytes.set(new TextEncoder().encode(code).subarray(0, 4))
  w.u32(1).fixed(bytes).u32(0).fixed(unstrkey(issuer))
}

export interface Trustline extends Head {
  code: string
  issuer: string
  /** Also buy this much of the asset (stroops) on Stellar's exchange, for at most `maxXlm` stroops of XLM. */
  buy?: { amount: bigint; maxXlm: bigint }
}

/** A Transaction that adds a trustline to a 4-letter asset, with no limit, and may buy some of it. */
export function trustline({ code, issuer, buy, ...head }: Trustline): Uint8Array {
  const w = writeHead(head, buy ? 2 : 1)
  w.u32(0) // no operation source
  w.u32(6) // CHANGE_TRUST
  writeAsset4(w, code, issuer)
  w.u64(0x7fffffffffffffffn) // limit
  if (buy) {
    w.u32(0) // no operation source
    w.u32(2) // PATH_PAYMENT_STRICT_RECEIVE
    w.u32(0).u64(buy.maxXlm) // pay with XLM (ASSET_TYPE_NATIVE), at most this much
    w.u32(0).fixed(unstrkey(head.source)) // to the same account
    writeAsset4(w, code, issuer)
    w.u64(buy.amount)
    w.u32(0) // no assets in between
  }
  w.u32(0) // transaction ext v0
  return w.done()
}

/** A Transaction that closes its source account and hands all of its XLM to another. */
export function merge({ to, ...head }: Head & { to: string }): Uint8Array {
  const w = writeHead(head, 1)
  w.u32(0) // no operation source
  w.u32(8) // ACCOUNT_MERGE
  w.u32(0).fixed(unstrkey(to)) // MuxedAccount: KEY_TYPE_ED25519
  w.u32(0) // transaction ext v0
  return w.done()
}

/** The ledger key of an account's trustline to a 4-letter asset. */
export function trustlineKey(address: string, code: string, issuer: string): string {
  const w = new Writer().u32(1).u32(0).fixed(unstrkey(address)) // TRUSTLINE, PUBLIC_KEY_TYPE_ED25519
  writeAsset4(w, code, issuer)
  return toBase64(w.done())
}

/** The ledger key of a Stellar account, for getLedgerEntries. */
export function accountKey(address: string): string {
  return toBase64(new Writer().u32(0).u32(0).fixed(unstrkey(address)).done()) // ACCOUNT, PUBLIC_KEY_TYPE_ED25519
}

// ----------------------------------------------------------------------
// Reading
// ----------------------------------------------------------------------

export type Native = null | boolean | number | bigint | string | Uint8Array | Native[] | { [key: string]: Native }

class Reader {
  private at = 0
  private bytes: Uint8Array
  private view: DataView
  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  u32() {
    const value = this.view.getUint32(this.at)
    this.at += 4
    return value
  }
  i32() {
    const value = this.view.getInt32(this.at)
    this.at += 4
    return value
  }
  u64() {
    const value = this.view.getBigUint64(this.at)
    this.at += 8
    return value
  }
  i64() {
    const value = this.view.getBigInt64(this.at)
    this.at += 8
    return value
  }
  fixed(length: number) {
    const value = this.bytes.slice(this.at, this.at + length)
    this.at += length
    return value
  }
  opaque() {
    const length = this.u32()
    const value = this.fixed(length)
    this.at += (4 - (length % 4)) % 4
    return value
  }
  string() {
    return new TextDecoder().decode(this.opaque())
  }
  address(): string {
    const type = this.u32()
    if (type === 0) {
      this.u32() // PUBLIC_KEY_TYPE_ED25519
      return strkey('G', this.fixed(32))
    }
    if (type === 1) return strkey('C', this.fixed(32))
    if (type === 2) {
      this.u64() // muxed id: shown as its base account
      return strkey('G', this.fixed(32))
    }
    if (type === 3) this.u32() // claimable balance id type
    return toHex(this.fixed(32))
  }
  value(): Native {
    const type = this.u32()
    switch (type) {
      case 0: return this.u32() !== 0
      case 1: return null
      case 2: {
        const kind = this.u32()
        return { error: kind, code: this.u32() }
      }
      case 3: return this.u32()
      case 4: return this.i32()
      case 5: case 7: case 8: return this.u64()
      case 6: return this.i64()
      case 9: return (this.u64() << 64n) | this.u64()
      case 10: {
        const hi = this.i64()
        return (hi << 64n) | this.u64()
      }
      case 11: return (this.u64() << 192n) | (this.u64() << 128n) | (this.u64() << 64n) | this.u64()
      case 12: {
        const hi = this.i64()
        return (hi << 192n) | (this.u64() << 128n) | (this.u64() << 64n) | this.u64()
      }
      case 13: return this.opaque()
      case 14: case 15: return this.string()
      case 16: {
        if (!this.u32()) return null
        return Array.from({ length: this.u32() }, () => this.value())
      }
      case 17: {
        if (!this.u32()) return null
        const out: Record<string, Native> = {}
        const length = this.u32()
        for (let i = 0; i < length; i++) {
          const key = this.value()
          out[typeof key === 'string' ? key : String(key)] = this.value()
        }
        return out
      }
      case 18: return this.address()
      case 20: return null
      case 21: return this.i64()
      default: throw new Error('unsupported SCVal type ' + type)
    }
  }
}

/** An SCVal from base64 XDR, as plain values: maps with symbol keys become objects. */
export function scval(base64: string): Native {
  return new Reader(fromBase64(base64)).value()
}

/** The sequence number in an account's LedgerEntryData. */
export function accountSequence(base64: string): bigint {
  const r = new Reader(fromBase64(base64))
  r.u32() // LedgerEntryType ACCOUNT
  r.u32() // PUBLIC_KEY_TYPE_ED25519
  r.fixed(32)
  r.i64() // balance
  return r.i64()
}

/** The XLM balance in an account's LedgerEntryData, in stroops. */
export function accountBalance(base64: string): bigint {
  const r = new Reader(fromBase64(base64))
  r.u32() // LedgerEntryType ACCOUNT
  r.u32() // PUBLIC_KEY_TYPE_ED25519
  r.fixed(32)
  return r.i64()
}

/** The balance in a trustline's LedgerEntryData, in stroops. */
export function trustlineBalance(base64: string): bigint {
  const r = new Reader(fromBase64(base64))
  r.u32() // LedgerEntryType TRUSTLINE
  r.u32() // PUBLIC_KEY_TYPE_ED25519
  r.fixed(32)
  r.fixed(r.u32() === 1 ? 4 : 12) // TrustLineAsset: its type, then its code
  r.u32() // the issuer's key type
  r.fixed(32)
  return r.i64()
}

/** A ContractEvent, as getTransaction returns them: who emitted it, its topics and data. */
export function contractEvent(base64: string): { contract?: string; topics: Native[]; data: Native } {
  const r = new Reader(fromBase64(base64))
  r.u32() // extension point
  const contract = r.u32() ? strkey('C', r.fixed(32)) : undefined
  r.u32() // event type
  r.u32() // body v0
  const topics = Array.from({ length: r.u32() }, () => r.value())
  return { contract, topics, data: r.value() }
}

/** The result code in a TransactionResult (txBAD_SEQ is -5, and so on). */
export function transactionResultCode(base64: string): number {
  const r = new Reader(fromBase64(base64))
  r.i64() // fee charged
  return r.i32()
}
