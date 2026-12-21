// `npm run books`: the hub's books against the chains, read now. At rest the
// hub counts exactly what exists: each spoke's USDC on its own chain, the
// venue's balance for the hub, and the vault as the hub's USDC less the tips
// it owes movers. Money in flight, or paid into a spoke since its last
// receipt, is named. Reads only; exits 1 if a pocket differs for any other
// reason.

import { usdc7 } from "./cctp.ts";
import { deployedSpokes, hubId, loadDeployments } from "./config.ts";
import { usdcBalance6 } from "./evm.ts";
import { state } from "./hub.ts";
import { simulate, sv } from "./stellar.ts";
import { books as reconcile, type BookPocket } from "../web/src/data/books.ts";

export async function books(): Promise<number> {
  const st = await state();
  const hub = hubId();
  const venues = loadDeployments().venues ?? {};
  const spokes = deployedSpokes();
  const chain = new Map<string, bigint | undefined>();
  await Promise.all(
    st.pockets.map(async (p) => {
      if (p.kind.tag === "Vault") return chain.set(p.name, st.vault_balance);
      if (p.kind.tag === "Venue") {
        const v = venues[p.name];
        return chain.set(p.name, v ? BigInt(await simulate<bigint>(v.contractId, "balance", [sv.address(hub)])) : undefined);
      }
      const s = spokes.find((x) => x.name === p.name);
      chain.set(p.name, s ? await usdcBalance6(s.chain, s.address).then((b) => b * 10n, () => undefined) : undefined);
    }),
  );
  const lines = reconcile(st.pockets, st.flights, st.tips_owed, (p: BookPocket) => chain.get(p.name));
  const why: Record<string, string> = {
    match: "same",
    flight: "a flight is open: settles when it lands",
    "paid-in": "paid in since its last receipt: counted at the next one",
    unknown: "its chain did not answer",
    differs: "DIFFERS",
  };
  console.log(`${"pocket".padEnd(8)}${"counted".padStart(14)}${"on chain".padStart(14)}  `);
  lines.forEach((l, i) => {
    const vault = st.pockets[i].kind.tag === "Vault";
    const counted = usdc7(st.pockets[i].e);
    const note = vault && st.tips_owed > 0n && l.state === "match" ? `same, plus ${usdc7(st.tips_owed)} of tips owed to movers` : why[l.state];
    console.log(`${l.name.padEnd(8)}${counted.padStart(14)}${(l.onChain === undefined ? "?" : usdc7(l.onChain)).padStart(14)}  ${note}${l.state === "paid-in" || l.state === "differs" ? ` (${usdc7(l.diff)})` : ""}`);
  });
  const counted = st.pockets.reduce((n, p) => n + p.e, 0n);
  const held = lines.reduce((n, l) => n + (l.onChain ?? 0n), 0n);
  console.log(`${"total".padEnd(8)}${usdc7(counted).padStart(14)}${usdc7(held).padStart(14)}`);
  const off = lines.filter((l) => l.state === "differs");
  console.log(off.length ? `${off.length} pocket(s) differ from their chain` : "every pocket at rest matches its chain, to the stroop");
  return off.length ? 1 : 0;
}
