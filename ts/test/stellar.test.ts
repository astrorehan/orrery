// The owner's and the guardian's keys sign what the node says a call needs
// signed. These tests put a node in between that asks for something else.

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { Account, Address, Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import { invoke, refusedOnLedger, server, sv, type AuthSigner, type Signers } from "../stellar.ts";

const HUB = "CBHSE25U6DOWFVEGQ5DF2TVUP5TTW65WMLHKNLKAP575IITVC332T6EX";
const OTHER = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const source = Keypair.random();
const owner = Keypair.random().publicKey();
const guardian = Keypair.random().publicKey();
const args = [sv.u64(7), sv.i128(5_0000000n)];

interface Call { contract?: string; method?: string; args?: xdr.ScVal[]; inside?: xdr.SorobanAuthorizedInvocation[] }

const invocation = ({ contract = HUB, method = "approve", args: given = args, inside = [] }: Call) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: method, args: given }),
    ),
    subInvocations: inside,
  });

const entry = (who: string, call: Call = {}) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(who).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: invocation(call),
  });

const real = { simulateTransaction: server.simulateTransaction, getAccount: server.getAccount };
afterEach(() => { Object.assign(server, real); });

/** A node that answers the first simulation with these entries, and refuses the second, so nothing is ever sent. */
function node(entries: xdr.SorobanAuthorizationEntry[]) {
  let answered = 0;
  server.getAccount = async () => new Account(source.publicKey(), "1");
  server.simulateTransaction = async () =>
    (answered++ === 0
      ? { transactionData: {}, minResourceFee: "0", latestLedger: 1, events: [], result: { auth: entries, retval: xdr.ScVal.scvVoid() } }
      : { error: "Error(Contract, #999)", latestLedger: 1, events: [] }) as unknown as rpc.Api.SimulateTransactionResponse;
}

/** Signers that write down who was asked to sign. */
function signers(): Signers & { asked: string[] } {
  const asked: string[] = [];
  const auth = [owner, guardian].map((address): AuthSigner => ({ address, sign: async (e) => (asked.push(address), e) }));
  return { source, auth, asked };
}

type Send = (s: Signers) => Promise<unknown>;
const byInvoke: Send = (s) => invoke(s, HUB, "approve", args);
const byRefused: Send = (s) => refusedOnLedger(s, HUB, "approve", args, () => true);

async function bothSign(send: Send) {
  node([entry(owner, { inside: [invocation({ contract: OTHER, method: "transfer" })] }), entry(guardian)]);
  const s = signers();
  await assert.rejects(send(s), { name: "Error", code: 999 }); // the second simulation, so both had signed
  assert.deepEqual(s.asked, [owner, guardian]);
}

/** Neither key signs, whichever of them the node lies to. */
async function nobodySigns(send: Send, lie: Call) {
  for (const entries of [[entry(owner, lie), entry(guardian)], [entry(owner), entry(guardian, lie)]]) {
    node(entries);
    const s = signers();
    await assert.rejects(send(s), /something other than approve; nothing was signed/);
    assert.deepEqual(s.asked, []);
  }
}

async function nobodySignsTwice(send: Send) {
  node([entry(owner), entry(owner)]);
  const s = signers();
  await assert.rejects(send(s), /to sign approve twice; nothing was signed/);
  assert.deepEqual(s.asked, []);
}

const otherArgs: Call = { args: [sv.u64(7), sv.i128(500_0000000n)] };
const fewerArgs: Call = { args: args.slice(0, 1) };
const otherFunction: Call = { method: "transfer_ownership" };
const otherContract: Call = { contract: OTHER };
const callAround: Call = { contract: OTHER, method: "batch", inside: [invocation({})] };

// One line for each test: the site's docs count them (web/vite.config.ts).
test("invoke: the keys sign the call that was asked for", () => bothSign(byInvoke));
test("invoke: nobody signs other arguments", () => nobodySigns(byInvoke, otherArgs));
test("invoke: nobody signs fewer arguments", () => nobodySigns(byInvoke, fewerArgs));
test("invoke: nobody signs another function", () => nobodySigns(byInvoke, otherFunction));
test("invoke: nobody signs another contract", () => nobodySigns(byInvoke, otherContract));
test("invoke: nobody signs another call around it", () => nobodySigns(byInvoke, callAround));
test("invoke: nobody signs the same call twice", () => nobodySignsTwice(byInvoke));
test("refusedOnLedger: the keys sign the call that was asked for", () => bothSign(byRefused));
test("refusedOnLedger: nobody signs other arguments", () => nobodySigns(byRefused, otherArgs));
test("refusedOnLedger: nobody signs fewer arguments", () => nobodySigns(byRefused, fewerArgs));
test("refusedOnLedger: nobody signs another function", () => nobodySigns(byRefused, otherFunction));
test("refusedOnLedger: nobody signs another contract", () => nobodySigns(byRefused, otherContract));
test("refusedOnLedger: nobody signs another call around it", () => nobodySigns(byRefused, callAround));
test("refusedOnLedger: nobody signs the same call twice", () => nobodySignsTwice(byRefused));
