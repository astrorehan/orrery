// The relayer watches only the hub transactions that sent a CCTP message.

import { test } from "node:test";
import assert from "node:assert/strict";
import { sendingTxs } from "../relayer.ts";
import type { ChainEvent } from "../stellar.ts";

const ev = (txHash: string, name: string, topics: unknown[], data: Record<string, unknown>): ChainEvent => ({
  id: `${txHash}-${name}`,
  ledger: 1,
  closedAt: "",
  txHash,
  contractId: "",
  name,
  topics,
  data,
});

test("venue moves and venue evacuations send no CCTP message", () => {
  const txs = sendingTxs([
    ev("push", "moved", ["G..."], { id: 5n }),
    ev("venue", "moved", ["G..."], { id: 6n }),
    ev("venue", "landed", [6n], { pocket: "yield" }),
    ev("settle", "landed", [7n], { pocket: "vault" }),
    ev("evac", "evacuated", ["yield"], { id: 0n }),
    ev("evac", "evacuated", ["arc"], { id: 8n }),
    ev("venue-evac-only", "evacuated", ["yield"], { id: 0n }),
  ]);
  assert.deepEqual([...txs.keys()], ["push", "evac"]);
});
