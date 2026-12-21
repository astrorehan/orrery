// Circle's attestation service (Iris sandbox for testnet).

import { stellar } from "./config.ts";

export interface Attested {
  sourceDomain: number;
  txHash: string;
  message: `0x${string}`;
  attestation: `0x${string}`;
  eventNonce: string;
  /** For burns with the forwarding hook: Circle's mint transaction on the destination chain. */
  forwardTxHash?: string;
}

interface IrisMessage {
  message?: string;
  attestation?: string;
  status?: string;
  eventNonce?: string;
  forwardTxHash?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What Circle says about a transaction: no message known, messages still pending, or all attested. */
export type Lookup = { state: "unknown" } | { state: "pending" } | { state: "attested"; messages: Attested[] };

/**
 * The messages a transaction sent, once Circle has attested all of them.
 * Returns undefined while any is still pending. Stellar transaction hashes
 * are passed without 0x, EVM ones with it.
 */
export async function attested(sourceDomain: number, txHash: string): Promise<Attested[] | undefined> {
  const found = await lookup(sourceDomain, txHash);
  return found.state === "attested" ? found.messages : undefined;
}

/** Ask Circle about a transaction's messages. Throws when Iris does not answer. */
export async function lookup(sourceDomain: number, txHash: string): Promise<Lookup> {
  // A hung request must not stall the caller: Iris answers in well under a second.
  const res = await fetch(`${stellar.iris}/v2/messages/${sourceDomain}?transactionHash=${txHash}`, { signal: AbortSignal.timeout(30_000) });
  if (res.status === 404) return { state: "unknown" };
  if (!res.ok) throw new Error(`iris ${res.status} for ${txHash}`);
  const body = (await res.json()) as { messages?: IrisMessage[] };
  const msgs = body.messages ?? [];
  if (msgs.length === 0) return { state: "unknown" };
  if (msgs.some((m) => m.status !== "complete" || !m.attestation || m.attestation === "PENDING" || !m.message)) return { state: "pending" };
  return { state: "attested", messages: msgs.map((m) => ({
    sourceDomain,
    txHash,
    message: m.message as `0x${string}`,
    attestation: m.attestation as `0x${string}`,
    eventNonce: m.eventNonce ?? "",
    forwardTxHash: m.forwardTxHash ?? undefined,
  })) };
}

/** Poll until every message of the transaction is attested. */
export async function waitAttested(sourceDomain: number, txHash: string, timeoutMs = 3_600_000, pollMs = 2000): Promise<Attested[]> {
  const start = Date.now();
  for (;;) {
    try {
      const a = await attested(sourceDomain, txHash);
      if (a) return a;
    } catch {}
    if (Date.now() - start > timeoutMs) throw new Error(`no attestation for ${txHash} after ${timeoutMs / 1000} s`);
    await sleep(pollMs);
  }
}
