// The relayer watches only the hub transactions that sent a CCTP message.

import { test } from "node:test";
import assert from "node:assert/strict";
import { toEventSelector } from "viem";
import { sendingTxs, sendsMessage } from "../relayer.ts";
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

test("only spoke logs that come with a CCTP message become jobs", () => {
  const log = (sig: string) => ({ topics: [toEventSelector(sig)] });
  assert.ok(sendsMessage(log("Receipt(uint64,uint64,uint256,uint256,uint256)")));
  assert.ok(sendsMessage(log("Recalled(uint64,uint256,uint256)")));
  // A payment inside the report interval, and an inbound's own log (its receipt is logged too), need no job.
  assert.ok(!sendsMessage(log("Payment(address,bytes32,uint256)")));
  assert.ok(!sendsMessage(log("Inbound(uint64,bool,uint256,uint256,uint256)")));
  assert.ok(!sendsMessage({ topics: [] }));
});
