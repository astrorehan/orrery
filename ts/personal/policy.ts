import { createHash } from "node:crypto";
import { duePayouts, limitOf, STELLAR_DOMAIN, type AgentOperation, type AgentPolicy } from "../../web/src/data/agentProtocol.ts";
import { evmFrom32, hex, plainUsdc } from "../cctp.ts";
import { chainByDomain, evmChains, loadDeployments } from "../config.ts";
import { Fleet, isUp, vaultsOf, type Vault } from "../fleet.ts";
import type { HubState } from "../hub.ts";
import { bestMove } from "../laws.ts";

export interface Reading {
  balance: string;
  low: boolean;
  due: number;
  blocked: number;
  options: AgentOperation[];
  message: string;
}

export const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const operationKey = (op: AgentOperation) => JSON.stringify(op);
const domainLabel = (domain: number) => domain === STELLAR_DOMAIN ? "Stellar" : chainByDomain(domain)?.label ?? "another network";
const networkLabel = (name: string) => name === "vault" ? "Stellar" : evmChains.find(c => c.name === name)?.label ?? name;

export function describeOperation(op: AgentOperation) {
  const amount = plainUsdc(BigInt(op.total));
  return op.kind === "payout"
    ? `Payout #${op.id} on ${domainLabel(op.domain)} · ${amount} USDC including delivery`
    : `Transfer from ${networkLabel(op.from)} to ${networkLabel(op.to)} · ${amount} USDC`;
}

/** The public relayer accepts only the vaults whose addresses follow from
 * Orrery's bytecode. A new vault must be deployed before funds go to it. */
export function trustedVaults(id: string, st: HubState): Vault[] {
  if (id === loadDeployments().hub?.contractId) return new Fleet(id).of(id);
  const registered = st.pockets.flatMap(p => p.kind.tag === "Spoke" ? [{
    name: p.name, domain: p.kind.spoke.domain, address: evmFrom32(hex(p.kind.spoke.address)),
  }] : []);
  return vaultsOf(id, registered);
}

export async function checkVaults(id: string, st: HubState, operation: AgentOperation) {
  if (operation.kind === "payout") return;
  const vaults = trustedVaults(id, st);
  for (const name of [operation.from, operation.to]) {
    if (st.pockets.some(p => p.kind.tag === "Vault" && p.name === name)) continue;
    const vault = vaults.find(v => v.name === name);
    if (!vault || !(await isUp(vault))) throw new Error("Vault unavailable.");
  }
}

/** Only a live hub can pay. Reserve money for earlier instalments first,
 * even when a rule excludes them from this particular agent's list. */
export function inspect(id: string, st: HubState, policy: AgentPolicy, declined: readonly string[] = []): Reading {
  const maximum = limitOf(policy.maximum)!;
  const balance = st.pockets.reduce((sum, p) => sum + p.e, 0n);
  const low = balance < limitOf(policy.minimum)!;
  let due = 0;
  let blocked = 0;
  const options: AgentOperation[] = [];
  const eligible = (op: AgentOperation) => !declined.includes(operationKey(op));
  if (policy.payouts) {
    for (const { o, need: total, funded } of duePayouts(st)) {
      const domain = o.payee.tag === "Stellar" ? STELLAR_DOMAIN : o.payee.to.domain;
      due++;
      if (!funded || total > maximum || !policy.networks.includes(domain)) {
        blocked++;
        continue;
      }
      const op: AgentOperation = {
        kind: "payout", id: String(o.id), due: String(o.due), total: String(total), fee: String(o.max_fee), domain,
        recipient: o.payee.tag === "Stellar" ? o.payee.address : evmFrom32(hex(o.payee.to.address)),
      };
      if (eligible(op)) options.push(op);
    }
  }
  if (policy.transfers && !st.frozen && st.pockets.length > 1) {
    const vaults = trustedVaults(id, st);
    const enabled = st.pockets.map(p => {
      if (p.kind.tag === "Vault") return policy.networks.includes(STELLAR_DOMAIN);
      if (p.kind.tag !== "Spoke") return false;
      const spoke = p.kind.spoke;
      return policy.networks.includes(spoke.domain) && vaults.some(v => v.name === p.name &&
        v.chain.domain === spoke.domain && v.address.toLowerCase() === evmFrom32(hex(spoke.address)));
    });
    const move = bestMove(st, (from, to) => enabled[from] && enabled[to], maximum);
    if (move && move.quote.amount <= maximum) {
      const op: AgentOperation = {
        kind: "transfer", from: st.pockets[move.from].name, to: st.pockets[move.to].name,
        total: String(move.quote.amount), fee: String(move.quote.fee),
      };
      if (eligible(op)) options.push(op);
    }
  }
  const summary = [];
  if (low) summary.push(`Low balance. The treasury has ${plainUsdc(balance)} USDC.`);
  if (blocked) summary.push(`${blocked} due but outside the rules or short of funds.`);
  if (options.length) summary.push(`${options.length} action${options.length === 1 ? "" : "s"} within your rules.`);
  return { balance: plainUsdc(balance), low, due, blocked, options, message: summary.join(" ") || "No action needed." };
}
