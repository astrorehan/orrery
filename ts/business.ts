// The treasury's business on testnet: customers pay invoices into spokes
// (`npm run invoice`), and the owner approves standing orders (`npm run payroll`).
// The hub sees each payment at the spoke's next receipt; the Pilot moves the
// money where the bands want it, and anyone pays each instalment when due.

import { parseAbiItem, stringToHex } from "viem";
import { deployedSpokes, evmChain, explorerTx, hubId, loadDeployments, recordEvidence } from "./config.ts";
import { evmTo32, parseUsdc, usdc7 } from "./cctp.ts";
import { erc20Abi, evmAccount, publicClient, spokeAbi, walletClient } from "./evm.ts";
import { approveStandingOrder, state, type Payee } from "./hub.ts";
import { ownerSigner } from "./passkey.ts";
import { cannotReceiveUsdc, ensureUsdcTrust, events, lastPage, latestLedger, localKey, type ChainEvent } from "./stellar.ts";
import { refProblem } from "../web/src/data/payments.ts";

/** What Circle's Forwarding Service may charge to deliver a payout to another chain (it quotes about 0.05). */
const FORWARD_FEE = 1_000_000n;

export function evmPayee(chain: string, address: string): { payee: Payee; maxFee: bigint; label: string } {
  const c = evmChain(chain);
  return { payee: { tag: "Cctp", to: { domain: c.domain, address: Buffer.from(evmTo32(address).slice(2), "hex") } }, maxFee: FORWARD_FEE, label: `${address} on ${c.name}` };
}

/**
 * A payee: a Stellar address, `<chain>:0x…` for an address on an EVM chain
 * (paid through CCTP and Circle's Forwarding Service), or a name for a local
 * demo account in .orrery/ (created with a USDC trustline).
 */
async function payeeOf(text: string): Promise<{ payee: Payee; maxFee: bigint; label: string }> {
  const evm = /^([a-z]+):(0x[0-9a-fA-F]{40})$/.exec(text);
  if (evm) return evmPayee(evm[1], evm[2]);
  if (/^[GC][A-Z2-7]{55}$/.test(text)) {
    // Every instalment would fail on chain, and keep its money waiting in the vault.
    const why = await cannotReceiveUsdc(text, hubId());
    if (why) throw new Error(`${text} cannot receive USDC: ${why}. Approve the order once it can.`);
    return { payee: { tag: "Stellar", address: text }, maxFee: 0n, label: text };
  }
  if (!/^[a-z][a-z0-9-]{1,20}$/.test(text)) throw new Error(`not a payee: ${text}`);
  const kp = await localKey(text);
  await ensureUsdcTrust(kp);
  return { payee: { tag: "Stellar", address: kp.publicKey() }, maxFee: 0n, label: `${text} (${kp.publicKey()}, a demo account)` };
}

/**
 * `npm run invoice -- <spoke> <usdc> [reference] [--record]`: the EVM key pays
 * a spoke, as a customer would. `--record` keeps the payment as this hub's
 * invoice evidence, in place of the one recorded before.
 */
export async function invoice(argv: string[]): Promise<void> {
  const record = argv.includes("--record");
  const args = argv.filter((a) => a !== "--record");
  const [name, amountText, ref = `INV-${new Date().toISOString().slice(0, 10)}-${Math.floor(Math.random() * 9000 + 1000)}`] = args;
  const spoke = deployedSpokes().find((s) => s.name === name);
  if (!spoke || !amountText) throw new Error(`usage: npm run invoice -- <${deployedSpokes().map((s) => s.name).join("|")}> <usdc> [reference] [--record]`);
  const account = evmAccount();
  if (!account) throw new Error("set EVM_KEY_FILE: the customer pays from that account");
  const amount = parseUsdc(amountText) / 10n; // 7 decimals on Stellar, 6 on EVM chains
  const problem = refProblem(ref);
  // Escaped, so a direction override in the reference cannot reorder the message itself.
  const shown = ref.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  if (problem) throw new Error(`reference "${shown}": ${problem.toLowerCase()}, as on the payment page`);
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
  if (record) recordEvidence("invoice", { at: new Date().toISOString(), spoke: name, amount: amountText, ref, tx: hash });
}

/**
 * `npm run payroll -- <payee> <usdc> <every seconds> <count> [evidence key]`: a
 * standing order, signed once by the owner alone (see payeeOf for payees).
 * The first instalment is due once the guardian's notice (plus a minute) has passed.
 */
export async function payroll(args: string[]): Promise<void> {
  if (args[0] === "delivered") return delivered(args[1]);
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

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

/**
 * `npm run payroll -- delivered [evidence key]`: proof that a standing order
 * to another chain reached its payee. It takes the hub's latest `paid` event
 * for the order, finds the USDC that reached the payee on its chain after it,
 * and records both transactions with the time between them.
 */
async function delivered(key = "supplier"): Promise<void> {
  const d = loadDeployments();
  const order = d.evidence[key] as { id: string; payee: string } | undefined;
  const to = order && /^(0x[0-9a-fA-F]{40}) on ([a-z]+)$/.exec(order.payee);
  if (!order || !to || !d.hub) throw new Error(`evidence "${key}" is not a standing order to an EVM chain`);
  const [, address, chainName] = to;

  // The order's instalments, from the hub's events still in RPC's window.
  const latest = await latestLedger();
  let page = await events([d.hub.contractId], { startLedger: Math.max(d.hub.ledger, latest - 100_000) });
  const paid: ChainEvent[] = [];
  let asked: string | undefined;
  for (;;) {
    paid.push(...page.events.filter((e) => e.name === "paid" && String(e.topics[0]) === order.id));
    if (lastPage(page, 200, asked)) break;
    asked = page.cursor;
    page = await events([d.hub.contractId], { cursor: asked });
  }
  const last = paid.at(-1);
  if (!last) throw new Error(`order #${order.id} has no paid instalment in RPC's window yet`);
  const sentAt = Date.parse(last.closedAt) / 1000;

  // The mint to the payee after it, searched backwards from the head.
  const chain = evmChain(chainName);
  const client = publicClient(chain);
  const head = await client.getBlockNumber();
  for (let end = head; end > 0n; end -= 2000n) {
    const fromBlock = end > 1999n ? end - 1999n : 0n;
    const logs = await client.getLogs({ address: chain.usdc as `0x${string}`, event: TRANSFER, args: { to: address as `0x${string}` }, fromBlock, toBlock: end });
    for (const log of logs.reverse()) {
      const at = Number((await client.getBlock({ blockNumber: log.blockNumber })).timestamp);
      if (at < sentAt) continue;
      const received = usdc7((log.args.value ?? 0n) * 10n);
      console.log(`order #${order.id}: paid on Stellar ${last.closedAt}, ${received} USDC reached ${address} on ${chain.label} ${Math.round(at - sentAt)} s later · ${explorerTx(chainName, log.transactionHash)}`);
      recordEvidence(key, { ...order, delivered: { paidTx: last.txHash, tx: log.transactionHash, received, seconds: Math.round(at - sentAt), instalments: paid.length } });
      return;
    }
    const first = Number((await client.getBlock({ blockNumber: fromBlock })).timestamp);
    if (first < sentAt) break;
  }
  throw new Error(`no USDC reached ${address} on ${chain.label} after the payout of ${last.closedAt} yet; CCTP may still be attesting`);
}
