// Payments into the treasury. A customer's `pay(amount, ref)` on a spoke logs
// `Payment(payer, ref, amount)`, so the reference (an invoice number) lives
// on the spoke's chain, not on Stellar. `npm run archive` keeps every spoke's
// payments in web/public/archive/payments.json, and the site adds the newest
// blocks from each chain's RPC. ts/test/payments.test.ts checks the decoding
// against viem.

import { RECEIPT_TOPIC, ref32 } from './wallet.ts'

/** The spoke's `Payment(address indexed payer, bytes32 indexed ref, uint256 amount)` event. */
export const PAYMENT_TOPIC = '0x453c34f3e6464d60e91964977061df6f5f5a5403281fe21ff75e82c041e7c9af'

export interface Payment {
  /** The spoke's pocket name. */
  spoke: string
  block: number
  tx: string
  /** The log's index in its block. */
  log: number
  /** Block time, unix seconds. */
  at: number
  payer: string
  /** The reference as logged: 32 bytes, 0x-hex. */
  ref: string
  /** USDC with 6 decimals, as a decimal string. */
  amount6: string
  /**
   * The sequence number of the receipt that tells the hub: the spoke's first
   * receipt after the payment. pay() sends one itself unless a report went
   * out less than a minute before, and then the spoke's next receipt counts
   * it. null while no receipt has followed in the blocks read; absent when
   * that is not known (some blocks after the payment were not read).
   */
  seq?: number | null
}

export interface PaymentArchive {
  /**
   * Per spoke, by pocket name: its address (lowercase) and the blocks read.
   * Not by address: a deployer's nonce can give spokes on two chains the same one.
   */
  spokes: Record<string, { address: string; from: number; to: number }>
  /** Oldest first. */
  payments: Payment[]
}

/** An entry of `eth_getLogs`. */
export interface EvmLog {
  address: string
  topics: string[]
  data: string
  blockNumber: string
  transactionHash: string
  logIndex: string
}

/** A Payment log, decoded; undefined for any other log. */
export function paymentOf(log: EvmLog, spoke: string, at: number): Payment | undefined {
  if (log.topics.length !== 3 || log.topics[0].toLowerCase() !== PAYMENT_TOPIC) return undefined
  return {
    spoke,
    block: Number(BigInt(log.blockNumber)),
    tx: log.transactionHash.toLowerCase(),
    log: Number(BigInt(log.logIndex)),
    at,
    payer: `0x${log.topics[1].slice(-40).toLowerCase()}`,
    ref: log.topics[2].toLowerCase(),
    amount6: BigInt(log.data).toString(),
  }
}

/** A spoke's Receipt log: where it sits, and its sequence number. */
export interface ReceiptMark {
  block: number
  log: number
  seq: number
}

/** A Receipt log, decoded; undefined for any other log. */
export function receiptOf(log: EvmLog): ReceiptMark | undefined {
  if (log.topics.length !== 3 || log.topics[0].toLowerCase() !== RECEIPT_TOPIC) return undefined
  return { block: Number(BigInt(log.blockNumber)), log: Number(BigInt(log.logIndex)), seq: Number(BigInt(log.topics[1])) }
}

/**
 * Each payment into `spoke` still waiting for its receipt (seq null) gets the
 * seq of the spoke's first receipt after it among `receipts`. The caller
 * vouches that every block from such a payment up to the last of `receipts`'
 * blocks was read, so no receipt in between is missing.
 */
export function withReceipts(payments: Payment[], spoke: string, receipts: ReceiptMark[]): Payment[] {
  if (!receipts.length) return payments
  const sorted = [...receipts].sort((x, y) => x.block - y.block || x.log - y.log)
  return payments.map(p => {
    if (p.spoke !== spoke || p.seq !== null) return p
    const next = sorted.find(r => r.block > p.block || (r.block === p.block && r.log > p.log))
    return next ? { ...p, seq: next.seq } : p
  })
}

/**
 * The hub's event that counted a payment: the first receipt from its spoke
 * with the payment's receipt sequence number or a later one.
 */
export function countedBy<E extends { name: string; topics: unknown[]; data: Record<string, unknown> }>(p: Payment, events: E[]): E | undefined {
  if (typeof p.seq !== 'number') return undefined
  const seq = p.seq
  return events.find(e => e.name === 'receipt' && String(e.topics[0]) === p.spoke && Number(e.data.seq) >= seq)
}

/** A reference as a short label: its text, "a payment with no reference", or the start of its hex. */
export function refLabel(ref: string): string {
  const text = refText(ref)
  return text === undefined ? `${ref.slice(0, 10)}…` : text || 'a payment with no reference'
}

/**
 * For each hub receipt event (by id), the payments it counted, as labels,
 * oldest first: what turns "receipt seq 7" into "counts INV-2026-0008".
 */
export function countedRefs<E extends { id: string; name: string; topics: unknown[]; data: Record<string, unknown> }>(payments: Payment[], events: E[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const p of payments) {
    const e = countedBy(p, events)
    if (e) out.set(e.id, [...(out.get(e.id) ?? []), refLabel(p.ref)])
  }
  return out
}

/** "counts INV-1", "counts INV-1 and INV-2", "counts 3 payments". */
export const countsText = (labels: string[]) =>
  `counts ${labels.length === 1 ? labels[0] : labels.length === 2 ? `${labels[0]} and ${labels[1]}` : `${labels.length} payments`}`

/** A payment's identity: its spoke, transaction and log. */
export const paymentKey = (p: Payment) => `${p.spoke}:${p.tx}:${p.log}`

/**
 * Payments that repeat an earlier payment's reference (a customer who paid an
 * invoice twice, on one chain or two), by payment, with which payment of that
 * reference each is: 2 for the second. An empty reference repeats nothing.
 */
export function repeats(payments: Payment[]): Map<string, number> {
  const seen = new Map<string, number>()
  const out = new Map<string, number>()
  for (const p of [...payments].sort((x, y) => x.at - y.at || x.block - y.block || x.log - y.log)) {
    if (/^0x0*$/.test(p.ref)) continue
    const n = (seen.get(p.ref) ?? 0) + 1
    seen.set(p.ref, n)
    if (n > 1) out.set(paymentKey(p), n)
  }
  return out
}

/** 2 → "2nd", 3 → "3rd", 11 → "11th". */
export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`

/** Both lists in one, each payment once, oldest first. */
export function mergePayments(a: Payment[], b: Payment[]): Payment[] {
  const seen = new Map<string, Payment>()
  for (const p of [...a, ...b]) {
    const known = seen.get(paymentKey(p))
    if (!known || (typeof known.seq !== 'number' && typeof p.seq === 'number')) seen.set(paymentKey(p), p)
  }
  return [...seen.values()].sort((x, y) => x.at - y.at || x.block - y.block || x.log - y.log)
}

/**
 * The archive's payments into the spokes of today: one from before a spoke's
 * own first block went to a retired hub's. When `spokes` is given, a spoke's
 * archived address must also match its current one (an archive left over from
 * a retired hub otherwise carries its old payments onto the new one).
 */
export function currentPayments(archive: PaymentArchive, spokes?: { name: string; address: string }[]): Payment[] {
  const expected = spokes && new Map(spokes.map(s => [s.name, s.address.toLowerCase()]))
  return archive.payments.filter(p => {
    const span = archive.spokes[p.spoke]
    if (!span || p.block < span.from) return false
    return !expected || expected.get(p.spoke) === span.address.toLowerCase()
  })
}

/** The last block of this spoke the archive has read; 0 if it has not read this spoke (or a spoke of that name at another address). */
export function archivedTo(archive: PaymentArchive | undefined, name: string, address: string): number {
  const span = archive?.spokes[name]
  return span && span.address === address.toLowerCase() ? span.to : 0
}

/** Blocks one eth_getLogs asks for: inside every public RPC's cap (Arc's is 2,000). */
export const LOG_CHUNK = 2000
/**
 * With no archive for a spoke, how far behind its chain's head a page looks:
 * about 2 hours of Base Sepolia (0.2 s blocks), 3 of Arbitrum Sepolia, 6 of Arc.
 */
export const CATCH_UP_BLOCKS = 40_000

/**
 * Blocks a page reads from one chain in one round, at most; it goes on from
 * there at once. The hosted agents rebuild the archive every 15 minutes and
 * Pages every hour (about 18,000 blocks on Base Sepolia), but a late or failed
 * run can leave it hours behind.
 */
export const ROUND_BLOCKS = 20_000

/**
 * The first block a page reads from a spoke's chain this round. It goes back
 * to the last block read (or the archive's last), however far, so no payment
 * between them is missed, even after a tab was hidden for a while; and it
 * always re-reads the newest LOG_CHUNK blocks, where a lagging node may have
 * left a log out. With nothing read and no archive, it starts CATCH_UP_BLOCKS
 * back.
 */
export function readFrom(archived: number, last: number, head: number): number {
  if (archived <= 0 && last <= 0) return Math.max(1, head - CATCH_UP_BLOCKS + 1)
  return Math.max(archived + 1, Math.min(last + 1, head - LOG_CHUNK + 1))
}

/** The last block of this round's read: ROUND_BLOCKS after `from` at most. */
export const readTo = (from: number, head: number) => Math.min(head, from + ROUND_BLOCKS - 1)

/** [from, to] in spans of at most `size` blocks, oldest first. */
export function spans(from: number, to: number, size = LOG_CHUNK): [number, number][] {
  const out: [number, number][] = []
  for (let lo = from; lo <= to; lo += size) out.push([lo, Math.min(lo + size - 1, to)])
  return out
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

/**
 * A reference as text: UTF-8 without its zero padding. A reference that
 * could pass for something it is not comes back undefined, to be shown as
 * hex: bytes that are not UTF-8, control or format characters (right-to-left
 * overrides, zero-width spaces), spaces other than U+0020, or spaces at
 * either end. An all-zero reference is the empty string.
 */
export function refText(ref: string): string | undefined {
  const hex = ref.replace(/^0x/, '').replace(/(00)+$/, '')
  if (hex.length % 2 || /[^0-9a-f]/i.test(hex)) return undefined
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  let text: string
  try {
    text = utf8.decode(bytes)
  } catch {
    return undefined
  }
  if (/[\p{C}\p{Zl}\p{Zp}]|[^\S ]/u.test(text) || text !== text.trim()) return undefined
  return text
}

/**
 * Why a reference cannot go on a payment link, or undefined if it can: the
 * spoke logs 32 bytes, and the treasury page shows the reference as typed
 * only if refText accepts it.
 */
export function refProblem(ref: string): string | undefined {
  const bytes = new TextEncoder().encode(ref).length
  if (bytes > 32) return `At most 32 bytes; this is ${bytes}`
  if (refText(ref32(ref)) !== ref) return 'Visible characters and plain spaces only'
  return undefined
}

/** USDC with 6 decimals as a plain decimal, e.g. 0.25. */
const plain6 = (amount6: string) => {
  const v = BigInt(amount6)
  const frac = (v % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '')
  return `${v / 1_000_000n}${frac ? `.${frac}` : ''}`
}

const utc = (at: number) => new Date(at * 1000).toISOString().replace('T', ' ').slice(0, 19)

/**
 * Payments as rows for the books (see csv.ts): newest first, full addresses
 * and hashes, references as the page shows them, and when the hub counted each.
 */
export function paymentRows(payments: Payment[], chainOf: (spoke: string) => string, countedOf: (p: Payment) => { at: number; tx: string } | undefined = () => undefined): string[][] {
  return [
    ['Time (UTC)', 'Chain', 'Reference', 'USDC', 'Payer', 'Transaction', 'Counted by the hub (UTC)', 'Hub transaction'],
    ...[...payments].reverse().map(p => {
      const counted = countedOf(p)
      return [utc(p.at), chainOf(p.spoke), refText(p.ref) ?? p.ref, plain6(p.amount6), p.payer, p.tx, counted ? utc(counted.at) : '', counted?.tx ?? '']
    }),
  ]
}
