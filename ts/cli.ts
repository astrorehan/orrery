// Orrery command line.
//
//   npm run challenge            attack the testnet treasury, then make one real move
//   npm run state                print the hub's view
//   npm run relay -- [tx...]     carry CCTP messages both ways (EVM_KEY_FILE for EVM gas); given txs, only theirs
//   npm run pilot                the greedy agent plus keeper duties (--grace <s>)
//   npm run console              minimal web console on http://localhost:8787
//   npm run e2e                  owner cycle: push, recall, payout (owner key needed)
//   npm run deploy -- [chains]   deploy hub and spokes (owner key, EVM_KEY_FILE)
//   npm run injection            an agent obeys a poisoned memo through MCP; the hub refuses
//   npm run venue [-- payout]    the yield venue; `payout` shows a payout ahead pulling money out of it
//   tsx ts/cli.ts mcp            the MCP server on stdio (for Claude, IDEs, agents)
//   npm run ttl -- [days|check]  keep the hub's ledger entries alive (anyone may pay)
//   npm run passkey -- create    a passkey smart account (Smart Account Kit); `adopt` makes it the owner
//   npm run fork-test -- [spoke] the deployed spokes on forks, against Circle's real CCTP contracts
//   npm run verify               rebuild every contract and compare it with what is deployed
//   npm run books                the hub's books against every chain's balances, now

import { usdc7 } from "./cctp.ts";
import { deployedSpokes, loadDeployments, pinHub } from "./config.ts";
import { state, UNBOUNDED, type HubState } from "./hub.ts";

export function printState(st: HubState, log = console.log): void {
  const hi = (v: bigint) => (v === UNBOUNDED ? "∞" : usdc7(v));
  log(`D = ${usdc7(st.d / 10_000n)} weighted USDC${st.frozen ? " · FROZEN" : ""} · ledger time ${new Date(Number(st.now) * 1000).toISOString()}`);
  for (const p of st.pockets) {
    const flags = [p.quarantined ? "QUARANTINED" : "", p.suspense > 0n ? `suspense ${usdc7(p.suspense)}` : "", p.owed > 0n ? `owed ${usdc7(p.owed)}` : ""].filter(Boolean).join(" · ");
    log(
      `  ${p.name.padEnd(6)} e ${usdc7(p.e).padStart(10)}  w ${usdc7(p.w).padStart(10)}  band [${usdc7(p.lo_eff)}, ${hi(p.hi_eff)}]  dev ${usdc7(p.dev / 10_000n)}${flags ? "  " + flags : ""}`,
    );
  }
  for (const f of st.flights) {
    const left = Number(f.deadline - st.now);
    log(`  flight #${f.id} ${f.stage} ${st.pockets[f.from].name} → ${st.pockets[f.to].name} ${usdc7(f.amount)} USDC, ${left >= 0 ? `${left} s left` : `${-left} s LATE`}`);
  }
  for (const o of st.obligations) {
    const to = o.payee.tag === "Stellar" ? o.payee.address.slice(0, 8) + "…" : `domain ${o.payee.to.domain}`;
    log(`  obligation #${o.id} ${usdc7(o.amount)} USDC to ${to}, due in ${Number(o.due - st.now)} s`);
  }
  log(`  budgets today: fees ${usdc7(st.budget.fee_left)} · tips ${usdc7(st.budget.tip_left)} · tips owed ${usdc7(st.tips_owed, 4)}`);
}

/** A numeric flag: `--grace 120`. */
function flag(args: string[], name: string, fallback: number): number {
  const i = args.indexOf(name);
  const v = i >= 0 ? Number(args[i + 1]) : NaN;
  return Number.isFinite(v) ? v : fallback;
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  switch (cmd) {
    case "state": {
      const d = loadDeployments();
      console.log(`hub ${d.hub?.contractId} · spokes ${deployedSpokes().map((s) => `${s.name} ${s.address}`).join(", ")}`);
      printState(await state());
      break;
    }
    case "deploy": {
      const { deploy } = await import("./deploy.ts");
      await deploy(args);
      break;
    }
    case "mandate": {
      const { applyMandate } = await import("./deploy.ts");
      await applyMandate();
      break;
    }
    case "fund": {
      // Owner tops up the vault: `npm run fund -- 25` (buys USDC with XLM on the testnet DEX if short).
      const { ownerKey, usdcBalance, buyUsdc, invoke, sv } = await import("./stellar.ts");
      const { usdc: toStroops } = await import("./deploy.ts");
      const { stellar, hubId } = await import("./config.ts");
      const owner = ownerKey();
      const amount = toStroops(args[0] ?? "10");
      const have = await usdcBalance(owner.publicKey());
      if (have < amount) {
        const buy = (Number(amount - have) / 1e7 + 0.5).toFixed(2);
        const r = await buyUsdc(owner, buy, "2000");
        console.log(`bought ${buy} USDC on the testnet DEX · stellar tx ${r.hash}`);
      }
      const r = await invoke(owner, stellar.usdc, "transfer", [sv.address(owner.publicKey()), sv.address(hubId()), sv.i128(amount)]);
      console.log(`vault funded with ${usdc7(amount)} USDC · stellar tx ${r.hash}`);
      break;
    }
    case "relay": {
      pinHub();
      const { Relayer, byHand } = await import("./relayer.ts");
      const { localKey } = await import("./stellar.ts");
      const txs = args.map((a) => byHand(a, deployedSpokes()));
      if (!txs.length) {
        await new Relayer({ stellarKey: await localKey("relayer") }).start();
        break;
      }
      // By hand: memory only, so a relayer already running keeps its own file.
      const { waiting, unknown } = await new Relayer({ stellarKey: await localKey("relayer"), stateFile: "" }).carry(txs);
      const done = txs.length - waiting - unknown;
      console.log(`relay: ${done} of ${txs.length} delivered${unknown ? `, ${unknown} with no CCTP message` : ""}${waiting ? `, ${waiting} still waiting for Circle (run again later)` : ""}`);
      process.exitCode = done === txs.length ? 0 : 1;
      break;
    }
    case "pilot": {
      pinHub();
      const { Pilot } = await import("./pilot.ts");
      const { localKey } = await import("./stellar.ts");
      const interval = /^\d+$/.test(args[0] ?? "") ? Number(args[0]) : 10;
      await new Pilot(await localKey("pilot"), { graceSecs: flag(args, "--grace", 0) }).run(interval * 1000);
      break;
    }
    case "console": {
      if (args.includes("--agents")) pinHub();
      const { serve } = await import("./console.ts");
      await serve(Number(process.env.PORT ?? 8787), args.includes("--agents"), flag(args, "--grace", 0));
      break;
    }
    case "challenge": {
      const { challenge } = await import("./challenge.ts");
      process.exitCode = await challenge(args);
      break;
    }
    case "mcp": {
      const { serveMcp } = await import("./mcp.ts");
      await serveMcp();
      break;
    }
    case "ttl": {
      const { ttl } = await import("./ttl.ts");
      process.exitCode = await ttl(args);
      break;
    }
    case "venue": {
      const { venue } = await import("./venue.ts");
      process.exitCode = await venue(args);
      break;
    }
    case "injection": {
      const { injection } = await import("./injection.ts");
      process.exitCode = await injection(args);
      break;
    }
    case "passkey": {
      const { passkey } = await import("./passkey.ts");
      await passkey(args);
      break;
    }
    case "archive": {
      const { archive, seedArchive } = await import("./archive.ts");
      // --seed <dir>: first take whatever an earlier copy of the archive read
      // further; --seed-only <dir>: only that, with no network.
      const only = args.indexOf("--seed-only");
      if (only >= 0) {
        if (!args[only + 1]) throw new Error("--seed-only needs a directory");
        seedArchive(args[only + 1]);
        break;
      }
      const at = args.indexOf("--seed");
      if (at >= 0 && !args[at + 1]) throw new Error("--seed needs a directory");
      await archive(console.log, at >= 0 ? args[at + 1] : undefined);
      break;
    }
    case "drill": {
      const { drill } = await import("./drill.ts");
      process.exitCode = await drill(args);
      break;
    }
    case "fork-test": {
      const { forkTest } = await import("./forktest.ts");
      process.exitCode = await forkTest(args);
      break;
    }
    case "books": {
      const { books } = await import("./books.ts");
      process.exitCode = await books();
      break;
    }
    case "verify": {
      const { verify } = await import("./verify.ts");
      process.exitCode = await verify(args);
      break;
    }
    case "stats": {
      const { stats } = await import("./stats.ts");
      await stats(args);
      break;
    }
    case "guardian": {
      const { guardian } = await import("./guardian.ts");
      await guardian(args);
      break;
    }
    case "invoice": {
      const { invoice } = await import("./business.ts");
      await invoice(args);
      break;
    }
    case "payroll": {
      const { payroll } = await import("./business.ts");
      await payroll(args);
      break;
    }
    case "migrate": {
      const { migrate } = await import("./migrate.ts");
      await migrate(args);
      break;
    }
    case "e2e": {
      const { e2e } = await import("./e2e.ts");
      await e2e(args);
      break;
    }
    default:
      console.log("usage: tsx ts/cli.ts <challenge|injection|venue|ttl|mcp|passkey|guardian|migrate|archive|stats|drill|fork-test|verify|books|invoice|payroll|state|relay|pilot|console|e2e|deploy|mandate|fund>");
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
