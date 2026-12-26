// An event proves the payment. The signed transaction also identifies who
// called the hub. The transfer from the mock venue used a different account.
import test from "node:test";
import assert from "node:assert/strict";
import { signedBy } from "../bill.ts";
import envelopes from "../../demo/pilot-payments.json" with { type: "json" };
import sample from "../../web/src/data/comet-club-v5.json" with { type: "json" };
import { readReplay } from "../../web/src/data/agentReplay.ts";

test("Pilot signed the two execute_obligation calls in Comet Club's v5 replay", () => {
  const { payment, reserve, transfer } = readReplay(sample);
  assert(payment.data?.sent && reserve.data && transfer.data);
  assert.equal(payment.data.sender, transfer.data.actor);
  const saved: Record<string, string> = envelopes;
  for (const e of [payment.data.sent, reserve.data.paid]) {
    assert.equal(signedBy(saved[e.txHash], e.txHash, sample.hub, "execute_obligation", [e.topics[0]]), transfer.data.actor);
  }
  assert.notEqual(transfer.data.actor, reserve.data.move.actor);
});
