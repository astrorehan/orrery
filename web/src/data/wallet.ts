// A customer's own EVM wallet (EIP-1193, injected by the browser), for the
// payment page: two transactions, approve and pay, encoded by hand so the
// site needs no EVM library. ts/test/wallet.test.ts checks them against viem.

/** Function selectors: the first 4 bytes of each signature's keccak-256. */
export const SELECTOR = {
  approve: '0x095ea7b3', // approve(address,uint256)
  allowance: '0xdd62ed3e', // allowance(address,address)
  balanceOf: '0x70a08231', // balanceOf(address)
  pay: '0x8e6bee97', // pay(uint256,bytes32), on the spoke
  seq: '0x6857ab40', // seq(), on the spoke
} as const

/** The spoke's `Receipt(uint64 indexed seq, uint64 indexed id, uint256, uint256, uint256)` event. */
export const RECEIPT_TOPIC = '0xd0ebeedd1048d5b5f5550de57797e5b1891c4ef7017e57cb853d2491756e4d19'

export interface TxReceipt { status?: string; blockNumber?: string; logs?: { address: string; topics: string[] }[] }

/**
 * The sequence number of the first receipt that counts a payment: the one
 * the payment's own transaction sent, or else the spoke's next one (`pay`
 * sends none when a report went out less than a minute before). The spoke's
 * count is read at the payment's block: a node a block behind would give an
 * older count, and a receipt sent before the payment would seem to carry it.
 */
export function receiptSeq(receipt: TxReceipt, spoke: string, seqAt: (block: string) => Promise<bigint>): Promise<bigint> {
  const log = receiptLog(receipt, spoke)
  return log ? Promise.resolve(BigInt(log.topics[1])) : seqAt(receipt.blockNumber ?? 'latest').then(seq => seq + 1n)
}

/** The spoke's receipt in this transaction, if it sent one. */
export const receiptLog = (receipt: TxReceipt, spoke: string) =>
  receipt.logs?.find(l => l.address.toLowerCase() === spoke.toLowerCase() && l.topics[0] === RECEIPT_TOPIC)

const address = (value: string) => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) throw new RangeError(`not an address: ${value}`)
  return value.slice(2).toLowerCase().padStart(64, '0')
}
const uint = (value: bigint) => {
  if (value < 0n || value >= 1n << 256n) throw new RangeError('not a uint256')
  return value.toString(16).padStart(64, '0')
}

/** A reference (an invoice number) as the spoke logs it: UTF-8, right-padded to 32 bytes. */
export function ref32(ref: string): `0x${string}` {
  const bytes = new TextEncoder().encode(ref)
  if (bytes.length > 32) throw new RangeError('a reference is at most 32 bytes')
  return `0x${[...bytes].map(b => b.toString(16).padStart(2, '0')).join('').padEnd(64, '0')}`
}

export const approveData = (spender: string, amount6: bigint) => `${SELECTOR.approve}${address(spender)}${uint(amount6)}`
export const allowanceData = (owner: string, spender: string) => `${SELECTOR.allowance}${address(owner)}${address(spender)}`
export const balanceOfData = (owner: string) => `${SELECTOR.balanceOf}${address(owner)}`
export const payData = (amount6: bigint, ref: string) => `${SELECTOR.pay}${uint(amount6)}${ref32(ref).slice(2)}`

/** `"2.5"` → `2_500_000n`: USDC has 6 decimals on EVM chains. Undefined for anything else, or zero. */
export function parseUsdc6(text: string): bigint | undefined {
  const match = /^\s*(\d{1,12})(?:\.(\d{0,6}))?\s*$/.exec(text)
  if (!match) return undefined
  const value = BigInt(match[1]) * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'))
  return value > 0n ? value : undefined
}

export interface Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
}

export interface WalletChain { chainId: number; label: string; rpc?: string; explorer: string; gas?: string }

/** The wallet the browser injected, if any. */
export const injected = (): Provider | undefined => (window as unknown as { ethereum?: Provider }).ethereum

export async function connect(wallet: Provider): Promise<string> {
  const [account] = (await wallet.request({ method: 'eth_requestAccounts' })) as string[]
  if (!account) throw new Error('The wallet shared no account.')
  return account
}

/** Switch the wallet to `chain`, adding the chain first if the wallet does not know it. */
export async function switchChain(wallet: Provider, chain: WalletChain): Promise<void> {
  const want = `0x${chain.chainId.toString(16)}`
  if (String(await wallet.request({ method: 'eth_chainId' })).toLowerCase() === want) return
  try {
    await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: want }] })
  } catch (error) {
    const code = (error as { code?: number; data?: { originalError?: { code?: number } } })
    if (code.code !== 4902 && code.data?.originalError?.code !== 4902) throw error
    await wallet.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: want,
        chainName: chain.label,
        nativeCurrency: { name: chain.gas ?? 'ETH', symbol: chain.gas ?? 'ETH', decimals: 18 },
        rpcUrls: chain.rpc ? [chain.rpc] : [],
        blockExplorerUrls: [chain.explorer],
      }],
    })
  }
}

/**
 * A view call at a block (hex), or the latest. A node that does not have
 * that block yet is asked again; one that no longer keeps its state answers
 * for the latest.
 */
export async function read(wallet: Provider, to: string, data: string, block = 'latest'): Promise<bigint> {
  const call = (at: string) => wallet.request({ method: 'eth_call', params: [{ to, data }, at] })
  let result: unknown
  try {
    result = await call(block)
  } catch (error) {
    if (block === 'latest') throw error
    await new Promise(resolve => setTimeout(resolve, 2000))
    result = await call(block).catch(() => call('latest'))
  }
  return BigInt(String(result) === '0x' ? 0 : String(result))
}

export async function send(wallet: Provider, from: string, to: string, data: string): Promise<string> {
  return String(await wallet.request({ method: 'eth_sendTransaction', params: [{ from, to, data }] }))
}

/** Wait for a transaction's receipt; throws if it failed. */
export async function mined(wallet: Provider, hash: string, failed: string, timeoutMs = 600_000): Promise<TxReceipt> {
  const start = Date.now()
  for (;;) {
    const receipt = (await wallet.request({ method: 'eth_getTransactionReceipt', params: [hash] })) as TxReceipt | null
    if (receipt) {
      if (receipt.status !== '0x1') throw new Error(failed)
      return receipt
    }
    if (Date.now() - start > timeoutMs) throw new Error('The transaction was not mined in time.')
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
}

/** A user who closed or refused the wallet's prompt (EIP-1193 code 4001). */
export const rejected = (error: unknown) => (error as { code?: number })?.code === 4001
