// The treasury's business on testnet: customers pay invoices into spokes
// (`npm run invoice`), and the owner approves standing orders (`npm run payroll`).
// The hub sees each payment at the spoke's next receipt; the Pilot moves the
// money where the bands want it, and anyone pays each instalment when due.

import { stringToHex } from "viem";
import { deployedSpokes, explorerTx, recordEvidence } from "./config.ts";
import { parseUsdc, usdc7 } from "./cctp.ts";
import { erc20Abi, evmAccount, publicClient, spokeAbi, walletClient } from "./evm.ts";
import { approveStandingOrder, state, type Payee } from "./hub.ts";
import { ownerSigner } from "./passkey.ts";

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
 * `npm run payroll -- <stellar address> <usdc> <every seconds> <count>`: a
 * standing order, signed once by the owner alone. The first instalment is due
 * when the guardian's notice (plus a minute) has passed.
 */
export async function payroll(args: string[]): Promise<void> {
  const [address, amountText, everyText, countText] = args;
  if (!address || !amountText || !everyText || !countText) throw new Error("usage: npm run payroll -- <stellar address> <usdc> <every seconds> <count>");
  const st = await state();
  const payee: Payee = { tag: "Stellar", address };
  const amount = parseUsdc(amountText);
  const every = BigInt(everyText);
  const count = Number(countText);
  const first = st.now + st.notice + 60n;
  const r = await approveStandingOrder(await ownerSigner(), payee, amount, 0n, first, every, count);
  console.log(`standing order #${r.result}: ${usdc7(amount)} USDC to ${address}, ${count} times, every ${every} s, from ${new Date(Number(first) * 1000).toISOString()} · ${explorerTx("stellar", r.hash)}`);
  recordEvidence("payroll", { at: new Date().toISOString(), id: String(r.result), payee: address, amount: amountText, every: everyText, count, approveTx: r.hash });
}
