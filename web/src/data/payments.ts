// Payments into the treasury. A customer's `pay(amount, ref)` on a spoke logs
// `Payment(payer, ref, amount)`, so the reference (an invoice number) lives
// on the spoke's chain, not on Stellar. `npm run archive` keeps every spoke's
// payments in web/public/archive/payments.json, and the site adds the newest
// blocks from each chain's RPC. ts/test/payments.test.ts checks the decoding
// against viem.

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

const key = (p: Payment) => `${p.spoke}:${p.tx}:${p.log}`

/** Both lists in one, each payment once, oldest first. */
export function mergePayments(a: Payment[], b: Payment[]): Payment[] {
  const seen = new Map<string, Payment>()
  for (const p of [...a, ...b]) seen.set(key(p), p)
  return [...seen.values()].sort((x, y) => x.at - y.at || x.block - y.block || x.log - y.log)
}

/** The last block of this spoke the archive has read; 0 if it has not read this spoke (or a spoke of that name at another address). */
export function archivedTo(archive: PaymentArchive | undefined, name: string, address: string): number {
  const span = archive?.spokes[name]
  return span && span.address === address.toLowerCase() ? span.to : 0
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

/** USDC with 6 decimals as a plain decimal, e.g. 0.25. */
const plain6 = (amount6: string) => {
  const v = BigInt(amount6)
  const frac = (v % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '')
  return `${v / 1_000_000n}${frac ? `.${frac}` : ''}`
}

/** Payments as rows for the books (see csv.ts): newest first, full addresses and hashes, references as the page shows them. */
export function paymentRows(payments: Payment[], chainOf: (spoke: string) => string): string[][] {
  return [
    ['Time (UTC)', 'Chain', 'Reference', 'USDC', 'Payer', 'Transaction'],
    ...[...payments].reverse().map(p => [
      new Date(p.at * 1000).toISOString().replace('T', ' ').slice(0, 19),
      chainOf(p.spoke),
      refText(p.ref) ?? p.ref,
      plain6(p.amount6),
      p.payer,
      p.tx,
    ]),
  ]
}
