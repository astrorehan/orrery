import { Contract, Operation, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { AgentOperation } from "../../web/src/data/agentProtocol.ts";
import { authorization } from "../../web/src/data/xdr.ts";
import { quoteMove } from "../hub.ts";
import { hostOp, localKey, server, sv } from "../stellar.ts";
import { guardAddress } from "./auth.ts";
import { checkVaults } from "./policy.ts";
import type { HubState } from "../hub.ts";

export type Outcome = "sent" | "refused" | "pending";

/** The hub checks the worker's signature on the nested move. Authorize
 * exactly that call from the fee account, without relying on RPC to invent
 * a non-root authorization or consulting the owner's signer. */
export function transferCall(id: string, owner: string, worker: string, from: string, to: string, amount: bigint) {
  const nested = authorization({
    contract: id, fn: "move_funds",
    args: [{ address: worker }, { symbol: from }, { symbol: to }, { i128: amount }],
  });
  return Operation.invokeContractFunction({
    contract: guardAddress(), function: "rebalance",
    args: [sv.address(id), sv.address(owner), sv.address(worker), sv.sym(from), sv.sym(to), sv.i128(amount)],
    auth: [xdr.SorobanAuthorizationEntry.fromXdr(nested)],
  });
}
function outcome(operation: AgentOperation, result: unknown): Outcome {
  if (operation.kind === "payout") return "sent";
  return (result as { accepted?: boolean } | null)?.accepted === true ? "sent" : "refused";
}

/** A rejected move can be a successful Stellar transaction. Check the return
 * value during normal operation and when recovering a submission after a crash. */
export async function confirm(hash: string, operation: AgentOperation): Promise<Outcome> {
  const tx = await server.getTransaction(hash);
  if (tx.status === rpc.Api.GetTransactionStatus.FAILED) return "refused";
  if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) return "pending";
  return outcome(operation, tx.returnValue && scValToNative(tx.returnValue));
}

export async function send(id: string, st: HubState, operation: AgentOperation, record: (hash: string) => void): Promise<Outcome> {
  const fee = await localKey("personal-worker");
  const guard = new Contract(guardAddress());
  const who = [sv.address(id), sv.address(st.owner)];
  if (operation.kind === "payout") {
    const call = guard.call("pay_due", ...who, sv.u64(BigInt(operation.id)), sv.u64(BigInt(operation.due)), sv.i128(BigInt(operation.total)));
    await hostOp(fee, call, record);
    return "sent";
  }
  await checkVaults(id, st, operation);
  const { from, to } = operation;
  const amount = BigInt(operation.total);
  const quote = await quoteMove(from, to, amount, id);
  if (quote.amount !== amount || quote.fee !== BigInt(operation.fee)) throw new Error("Quote changed.");
  const call = transferCall(id, st.owner, fee.publicKey(), from, to, amount);
  const tx = await hostOp(fee, call, record);
  return outcome(operation, tx.result);
}
