// The treasury's business on testnet: customers pay invoices into spokes
// (`npm run invoice`), and the owner approves standing orders (`npm run payroll`).
// The hub sees each payment at the spoke's next receipt; the Pilot moves the
// money where the bands want it, and anyone pays each instalment when due.

import { stringToHex } from "viem";
import { deployedSpokes, evmChain, explorerTx, recordEvidence } from "./config.ts";
import { evmTo32, parseUsdc, usdc7 } from "./cctp.ts";
import { erc20Abi, evmAccount, publicClient, spokeAbi, walletClient } from "./evm.ts";
import { approveStandingOrder, state, type Payee } from "./hub.ts";
import { ownerSigner } from "./passkey.ts";
import { ensureUsdcTrust, localKey } from "./stellar.ts";

/** What Circle's Forwarding Service may charge to deliver a payout to another chain (it quotes about 0.05). */
const FORWARD_FEE = 1_000_000n;

/**
 * A payee: a Stellar address, `<chain>:0x…` for an address on an EVM chain
 * (paid through CCTP and Circle's Forwarding Service), or a name for a local
 * demo account in .orrery/ (created with a USDC trustline).
 */
async function payeeOf(text: string): Promise<{ payee: Payee; maxFee: bigint; label: string }> {
  const evm = /^([a-z]+):(0x[0-9a-fA-F]{40})$/.exec(text);
  if (evm) {
    const c = evmChain(evm[1]);
    return { payee: { tag: "Cctp", to: { domain: c.domain, address: Buffer.from(evmTo32(evm[2]).slice(2), "hex") } }, maxFee: FORWARD_FEE, label: `${evm[2]} on ${c.name}` };
  }
  if (/^[GC][A-Z2-7]{55}$/.test(text)) return { payee: { tag: "Stellar", address: text }, maxFee: 0n, label: text };
  if (!/^[a-z][a-z0-9-]{1,20}$/.test(text)) throw new Error(`not a payee: ${text}`);
  const kp = await localKey(text);
  await ensureUsdcTrust(kp);
  return { payee: { tag: "Stellar", address: kp.publicKey() }, maxFee: 0n, label: `${text} (${kp.publicKey()}, a demo account)` };
}

/** `npm run invoice -- <spoke> <usdc> [reference]`: the EVM key pays a spoke, as a customer would. */
export async function invoice(args: string[]): Promise<void> {
  const [name, amountText, ref = `INV-${new Date().toISOString().slice(0, 10)}-${Math.floor(Math.random() * 9000 + 1000)}`] = args;
  const spoke = deployedSpokes().find((s) => s.name === name);
  if (!spoke || !amountText) throw new Error(`usage: npm run invoice -- <${deployedSpokes().map((s) => s.name).join("|")}> <usdc> [reference]`);
  const account = evmAccount();
  if (!account) throw new Error("set EVM_KEY_FILE: the customer pays from that account");
  const amount = parseUsdc(amountText) / 10n; // 7 decimals on Stellar, 6 on EVM chains
  if (ref.length > 32) throw new Error("a reference is at most 32 characters");
  const c = spoke.chain;
  const wallet = walletClient(c, account);
  const client = publicClient(c);
  const allowance = await client.readContract({ address: c.usdc, abi: erc20Abi, functionName: "allowance", args: [account.address, spoke.address] });
  if (allowance < amount) {
    const a = await wallet.writeContract({ address: c.usdc, abi: erc20Abi, functionName: "approve", args: [spoke.address, amount], chain: wallet.chain, account });
    await client.waitForTransactionReceipt({ hash: a, timeout: 180_000 });
    console.log(`approved ${amountText} USDC for the ${name} spoke · ${explorerTx(name, a)}`);
  }
  const hash = await wallet.writeContract({ address: spoke.address, abi: spokeAbi, functionName: "pay", args: [amount, stringToHex(ref, { size: 32 })], chain: wallet.chain, account });
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`payment ${hash} failed`);
  console.log(`paid ${amountText} USDC into the ${name} spoke for ${ref} · ${explorerTx(name, hash)}`);
  recordEvidence("invoice", { at: new Date().toISOString(), spoke: name, amount: amountText, ref, tx: hash });
}

/**
 * `npm run payroll -- <payee> <usdc> <every seconds> <count> [evidence key]`: a
 * standing order, signed once by the owner alone (see payeeOf for payees).
 * The first instalment is due once the guardian's notice (plus a minute) has passed.
 */
export async function payroll(args: string[]): Promise<void> {
  const [who, amountText, everyText, countText, key = "payroll"] = args;
  if (!who || !amountText || !everyText || !countText) throw new Error("usage: npm run payroll -- <G… | chain:0x… | demo name> <usdc> <every seconds> <count> [evidence key]");
  const st = await state();
  const { payee, maxFee, label } = await payeeOf(who);
  const amount = parseUsdc(amountText);
  const every = BigInt(everyText);
  const count = Number(countText);
  const first = st.now + st.notice + 60n;
  const r = await approveStandingOrder(await ownerSigner(), payee, amount, maxFee, first, every, count);
  console.log(`standing order #${r.result}: ${usdc7(amount)} USDC to ${label}, ${count} times, every ${every} s, from ${new Date(Number(first) * 1000).toISOString()} · ${explorerTx("stellar", r.hash)}`);
  recordEvidence(key, { at: new Date().toISOString(), id: String(r.result), payee: label, amount: amountText, maxFee: usdc7(maxFee), every: everyText, count, approveTx: r.hash });
}
