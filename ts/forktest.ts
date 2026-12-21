// The deployed spokes on forks of their chains, against Circle's real CCTP V2
// contracts (contracts/spoke/test/Fork.t.sol): a push minted and answered, a
// RECALL burned home, a REPORT, a replay, a tampered and a forged message, a
// customer's payment.
//
//   npm run fork-test -- [spoke...]
//
// Needs Foundry and each chain's public RPC (from chains/). No key: nothing
// is sent, the forks live in memory. FORGE names the binary when `forge` on
// PATH is another program.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT, deployedSpokes, stellar } from "./config.ts";
import { contract32 } from "./stellar.ts";

export async function forkTest(args: string[]): Promise<number> {
  const forge = process.env.FORGE ?? path.join(process.env.HOME ?? "", ".foundry/bin/forge");
  const spokes = deployedSpokes().filter((s) => args.length === 0 || args.includes(s.name));
  if (spokes.length === 0) {
    console.log(`no deployed spoke named ${args.join(", ")}`);
    return 1;
  }
  let failed = 0;
  for (const s of spokes) {
    const run = spawnSync(forge, ["test", "--match-path", "test/Fork.t.sol"], {
      cwd: path.join(ROOT, "contracts", "spoke"),
      env: {
        ...process.env,
        ORRERY_FORK_RPC: s.chain.rpc,
        ORRERY_SPOKE: s.address,
        ORRERY_REMOTE_USDC: contract32(stellar.usdc),
        // Arc's USDC is its gas token, moved by a precompile that a fork cannot run.
        ORRERY_FORK_NATIVE_USDC: String(s.chain.gas === "USDC"),
      },
      encoding: "utf8",
    });
    const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
    const summary = /Suite result: (\w+)\. (\d+) passed; (\d+) failed; (\d+) skipped/.exec(out);
    if (run.status === 0 && summary) {
      const skipped = Number(summary[4]) ? `, ${summary[4]} skipped (${s.chain.gas === "USDC" ? "USDC is the native token: a fork cannot move it" : "see forge"})` : "";
      console.log(`${s.chain.label.padEnd(18)} ${s.address}  ${summary[2]} passed${skipped}`);
    } else {
      failed++;
      console.log(`${s.chain.label.padEnd(18)} ${s.address}  FAILED`);
      console.log(out.split("\n").filter((l) => /FAIL|Error|error|revert/i.test(l)).slice(0, 12).join("\n"));
    }
  }
  return failed ? 1 : 0;
}
