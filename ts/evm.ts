// EVM side: one viem client per spoke chain, from chains/<name>.json.

import fs from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseAbi,
  type Chain,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { EvmChain } from "./config.ts";

export const spokeAbi = parseAbi([
  "constructor(address transmitter_, address messenger_, address usdc_, bytes32 hub_, uint256 reportInterval_)",
  "function completeInbound(bytes message, bytes attestation)",
  "function report()",
  "function pay(uint256 amount, bytes32 ref)",
  "function seq() view returns (uint64)",
  "function inMinTotal() view returns (uint256)",
  "function outTotal() view returns (uint256)",
  "function lastReport() view returns (uint256)",
  "function reportInterval() view returns (uint256)",
  "function hub() view returns (bytes32)",
  "event Inbound(uint64 indexed id, bool fromHub, uint256 amount, uint256 maxFee, uint256 feeExecuted)",
  "event Recalled(uint64 indexed id, uint256 amount, uint256 maxFee)",
  "event Receipt(uint64 indexed seq, uint64 indexed id, uint256 balance, uint256 inMinTotal, uint256 outTotal)",
  "event Payment(address indexed payer, bytes32 indexed ref, uint256 amount)",
  "error NotTransmitter()",
  "error NotHub()",
  "error NotFinalized()",
  "error BadCommand()",
  "error NotForThisSpoke()",
  "error TooSoon()",
  "error ApproveFailed()",
  "error ReceiveFailed()",
  "error NothingToPay()",
  "error PayFailed()",
]);

export const transmitterAbi = parseAbi([
  "function receiveMessage(bytes message, bytes attestation) returns (bool)",
  "function usedNonces(bytes32 nonce) view returns (uint256)",
  "function localDomain() view returns (uint32)",
]);

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

export function viemChain(c: EvmChain): Chain {
  return defineChain({
    id: c.chainId,
    name: c.label,
    nativeCurrency: { name: c.gas, symbol: c.gas, decimals: 18 },
    rpcUrls: { default: { http: [c.rpc] } },
    blockExplorers: { default: { name: "explorer", url: c.explorer } },
  });
}

const publics = new Map<string, PublicClient>();

export function publicClient(c: EvmChain): PublicClient {
  let p = publics.get(c.name);
  if (!p) {
    p = createPublicClient({ chain: viemChain(c), transport: http(c.rpc, { retryCount: 3, timeout: 30_000 }) }) as PublicClient;
    publics.set(c.name, p);
  }
  return p;
}

/** The relayer's EVM key, from the file named by EVM_KEY_FILE. */
export function evmAccount(): PrivateKeyAccount | undefined {
  const file = process.env.EVM_KEY_FILE;
  if (!file) return undefined;
  const key = fs.readFileSync(file, "utf8").trim();
  return privateKeyToAccount((key.startsWith("0x") ? key : `0x${key}`) as Hex);
}

export function walletClient(c: EvmChain, account: PrivateKeyAccount): WalletClient {
  return createWalletClient({ chain: viemChain(c), transport: http(c.rpc, { retryCount: 3, timeout: 30_000 }), account });
}

export async function usdcBalance6(c: EvmChain, address: `0x${string}`): Promise<bigint> {
  return publicClient(c).readContract({ address: c.usdc, abi: erc20Abi, functionName: "balanceOf", args: [address] });
}

export async function nonceUsed(c: EvmChain, nonce: Hex): Promise<boolean> {
  const used = await publicClient(c).readContract({
    address: c.messageTransmitter,
    abi: transmitterAbi,
    functionName: "usedNonces",
    args: [nonce],
  });
  return used !== 0n;
}
