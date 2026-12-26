// Reconcile the example on "Split a bill". This never creates an account
// or signs anything. Stellar RPC forgets old transactions, so say exactly
// when the Stellar leg can only be checked against the saved events.

import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { Address, Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { erc20Abi, parseEventLogs, zeroAddress, type Hex } from "viem";
import { ARCHIVE_DIR, type Archive } from "./archive.ts";
import { chainByDomain, explorerTx, loadDeployments, stellar } from "./config.ts";
import { publicClient } from "./evm.ts";
import { server } from "./stellar.ts";
import { deliveryOf, type CircleMessage } from "../web/src/data/cctp.ts";
import { event } from "../web/src/data/events.ts";
import { usdcExact } from "../web/src/data/format.ts";
import { big, payeeFrom, type ChainEvent } from "../web/src/data/model.ts";
import { contractEvent, scval, type Native } from "../web/src/data/xdr.ts";
import recorded from "../demo/bill-delivery.json" with { type: "json" };
import sample from "../demo/bill.json" with { type: "json" };

/** The public envelopes from getTransaction are useful even after RPC
 *  drops them. Match the transaction IDs, signatures and actual call arguments. */
export function signedBy(encoded: string, hash: string, contract: string, method: string, args: Native[]) {
  const tx = TransactionBuilder.fromXDR(encoded, stellar.networkPassphrase);
  assert.equal(Buffer.from(tx.hash()).toString("hex"), hash, "Different transaction ID");
  assert(!("innerTransaction" in tx) && tx.signatures.length === 1 && tx.operations.length === 1);
  assert(Keypair.fromPublicKey(tx.source).verify(tx.hash(), tx.signatures[0].signature.value), "Wrong signer");
  const [op] = tx.operations;
  assert(!op.source && op.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract");
  const call = op.func.invokeContract;
  assert.equal(Address.fromScAddress(call.contractAddress).toString(), contract);
  assert.equal(Buffer.from(call.functionName.bytes).toString(), method);
  const actual = call.args.map(arg => scval(arg.toXDR("base64")));
  if (method === "open") {
    // The random salt is part of the signed call, but absent from the card.
    assert(actual[1] instanceof Uint8Array && actual[1].length === 32);
    actual.splice(1, 1);
  }
  assert.deepEqual(actual, args, "Different call arguments");
  return tx.source;
}

/** Check both records of each gift, but count the USDC only once. */
export function billTrail(desk: string, events: ChainEvent[]) {
  const { treasury, envelopes } = sample;
  const forBill = (e: ChainEvent) => e.topics[0] === 1n;
  const opened = events.find(e => e.name === "opened" && e.topics[0] === treasury);
  const approval = events.find(e => e.name === "obligation" && forBill(e));
  const payments = events.filter(e => e.name === "paid" && forBill(e));
  assert(opened && approval && payments.length === 1, "Expected one paid bill");
  const paid = payments[0];
  assert(opened.ledger <= approval.ledger && approval.ledger <= paid.ledger, "Payout out of order");
  assert(BigInt(Date.parse(paid.closedAt) / 1000) >= big(approval.data.due), "Paid before the due time");
  for (const field of ["payee", "amount", "max_fee", "due"]) {
    assert.deepEqual(paid.data[field], approval.data[field], `Payment changed ${field}`);
  }
  const payee = payeeFrom(paid.data.payee as Native[]);
  assert(payee.tag === "Cctp", "Expected a payout to another network");
  const amount = big(paid.data.amount), fee = big(paid.data.max_fee);
  const gifts = events.slice(0, events.indexOf(paid)).filter(e => e.name === "put_in" && e.topics[0] === treasury);
  assert.equal(new Set(gifts.map(g => g.txHash)).size, gifts.length, "Repeated contribution");
  assert.equal(gifts.length, envelopes.contributions.length, "Missing contribution");
  const sources = gifts.map((gift, i) => {
    const who = payeeFrom(gift.data.who as Native[]);
    assert(who.tag === "Stellar");
    const matches = events.filter(e => e.name === "transfer" && e.txHash === gift.txHash);
    assert.equal(matches.length, 1, "Missing USDC transfer or duplicate");
    assert.deepEqual(matches[0].topics, [who.address, treasury, `USDC:${stellar.usdcIssuer}`], "Wrong USDC transfer");
    assert.equal(matches[0].data.value, gift.data.amount, "Contribution differs from the transfer");
    const args = [who.address, treasury, gift.data.amount, gift.data.name];
    assert.equal(signedBy(envelopes.contributions[i], gift.txHash, desk, "put_in", args), who.address);
    return who.address;
  });
  assert.equal(new Set(sources).size, 2, "Expected two contributing accounts");
  const total = gifts.reduce((n, e) => n + big(e.data.amount), 0n);
  assert.equal(total, opened.data.goal, "Contributions differ from the goal");
  assert.equal(total, amount + fee, "Payout and delivery do not balance");
  const plan = { amount, max_fee: fee, due: paid.data.due, payee: paid.data.payee, label: opened.data.name, every: 0n, count: 1 };
  const owner = signedBy(envelopes.approval, approval.txHash, desk, "plan", [treasury, [plan]]);
  const sender = signedBy(envelopes.payment, paid.txHash, desk, "pay", [treasury, [1n]]);
  const { card } = scval(sample.open.xdr) as { card: Record<string, Native> };
  assert.deepEqual(opened.data, { goal: card.goal, kind: card.kind, name: card.name });
  assert.equal(signedBy(envelopes.opening, opened.txHash, desk, "open", [owner, card]), owner);
  assert.equal(owner, opened.topics[1], "Expected the owner to approve");
  assert.notEqual(sender, owner, "Expected a guest to send");
  assert(sources.includes(sender) && sources.includes(owner), "Expected the owner and guest to contribute");
  return { opened, approval, gifts, paid, payee, amount, fee, total, owner, sender };
}

export async function checkBill(offline = false) {
  const desk = loadDeployments().desk;
  assert(desk?.bill, "This deployment has no example bill");
  const file = path.join(ARCHIVE_DIR, `${desk.bill}.json`);
  const archive: Archive = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(archive.hub, desk.bill);
  const events = archive.events.map(event);
  assert.equal(desk.bill, sample.treasury);
  const { opened, approval, gifts, paid, payee, amount, fee, total, owner, sender } = billTrail(desk.contractId, events);
  assert.equal(paid.txHash, recorded.payment, "Saved receipt belongs to a different payment");
  const saved = deliveryOf(recorded.messages, payee, total / 10n);
  assert(saved?.tx && saved.amount6 * 10n === amount, "Saved receipt does not match the payout");
  console.log(`${opened.data.name} · Stellar testnet · ${desk.bill}`);
  console.log("All five Stellar signatures match the saved calls.");
  console.log(`Owner approved · ${owner}\nGuest sent · ${sender}`);
  if (offline) {
    console.log("Offline. Using saved records only. No live confirmation from Stellar, Circle or Base.");
  } else if ((await server.getHealth()).oldestLedger <= opened.ledger) {
    for (const e of [opened, approval, ...gifts, paid]) {
      const tx = await server.getTransaction(e.txHash);
      assert(tx.status === "SUCCESS" && tx.ledger === e.ledger && tx.createdAt * 1000 === Date.parse(e.closedAt), `Cannot confirm ${e.txHash}`);
      const emitted = tx.events.contractEventsXdr.flat().map(raw => contractEvent(raw.toXDR("base64")));
      for (const row of events.filter(row => row.txHash === e.txHash)) {
        const contract: string = row.name === "transfer" ? stellar.usdc : ["paid", "obligation"].includes(row.name) ? desk.bill : desk.contractId;
        const data = row.name === "transfer" ? row.data.value : row.data;
        const expected = { contract, topics: [row.name, ...row.topics], data };
        assert(emitted.some(actual => isDeepStrictEqual(actual, expected)), `Missing ${row.name} in ${e.txHash}`);
      }
    }
    console.log("Stellar RPC confirms the archived events.");
  } else {
    console.log("Stellar RPC no longer covers this bill. Using archived events and signed transactions for Stellar.");
  }
  console.log(`Opened · ${explorerTx("stellar", opened.txHash)}`);
  console.log(`Approved · ${explorerTx("stellar", approval.txHash)}`);
  for (const g of gifts) console.log(`+ ${usdcExact(big(g.data.amount))} USDC · ${explorerTx("stellar", g.txHash)}`);
  console.log(`− ${usdcExact(total)} USDC · ${explorerTx("stellar", paid.txHash)}`);

  const chain = chainByDomain(payee.domain);
  assert(chain, "Unknown delivery network");
  if (offline) {
    console.log(`Saved receipt · ${usdcExact(amount)} USDC on ${chain.label}, ${usdcExact(fee)} for delivery · ${explorerTx(chain.name, saved.tx)}`);
    return;
  }
  const res = await fetch(`${stellar.iris}/v2/messages/${stellar.domain}?transactionHash=${paid.txHash}`, { signal: AbortSignal.timeout(20_000) });
  assert(res.ok, `Circle returned HTTP ${res.status}`);
  const { messages } = await res.json() as { messages: CircleMessage[] };
  const delivery = deliveryOf(messages, payee, total / 10n);
  assert(delivery?.tx && delivery.amount6 * 10n === amount, "Circle did not confirm the expected payout");
  assert.deepEqual(delivery, saved, "Circle does not match the saved receipt");
  const receipt = await publicClient(chain).getTransactionReceipt({ hash: delivery.tx as Hex });
  assert.equal(receipt.status, "success");
  const logs = parseEventLogs({ abi: erc20Abi, logs: receipt.logs, eventName: "Transfer" });
  const recipient = `0x${payee.address.slice(-40)}`;
  assert(logs.some(log => log.address.toLowerCase() === chain.usdc.toLowerCase() && log.args.from === zeroAddress &&
    log.args.to.toLowerCase() === recipient && log.args.value === delivery.amount6), "No matching USDC mint");
  console.log(`${usdcExact(amount)} USDC minted to ${recipient} on ${chain.label}, ${usdcExact(fee)} for delivery · ${explorerTx(chain.name, delivery.tx)}`);
}
