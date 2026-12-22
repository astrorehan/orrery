# AGENTS.md

Notes for AI agents, and for people, in two roles:

- **Working on this repository**: building, testing, and the rules a change
  must keep.
- **Moving the treasury**: Orrery's movers are meant to be agents. Any
  Stellar account may call `move_funds`. No key, registration or permission
  is needed, because the hub refuses every move that breaks a law.

## Working on the code

### Build and test

| Part | Command | Notes |
|---|---|---|
| Hub tests | `cargo test -p orrery-hub` | 76 tests. The first build takes several minutes; after that, about two minutes. |
| Hub mutants | `cargo mutants -p orrery-hub -f contracts/hub/src/laws.rs -f contracts/hub/src/ledger.rs` | About 80 minutes on two cores (set `ORRERY_WORLD_CASES=4 ORRERY_SOAK_RUNS=1`, and `--cargo-test-arg=--lib`). Expected: the 9 equivalent mutants in [docs/mutation.json](docs/mutation.json) survive, nothing else. |
| Hub wasm | `stellar contract build --manifest-path contracts/hub/Cargo.toml` | Writes `target/wasm32v1-none/release/orrery_hub.wasm` (about 76 KB) |
| Mock venue tests | `cargo test -p orrery-venue-mock` | 3 tests |
| Spoke tests | `cd contracts/spoke && forge test` | 18 tests, including a 1,000-run fuzz. Needs no network and no git submodules. |
| Spoke fork tests | `npm run fork-test -- [spoke]` | 7 tests per deployed spoke, on a fork of its chain, against Circle's real CCTP V2 contracts. Needs each chain's public RPC; skipped by plain `forge test`. |
| Spoke lint | `cd contracts/spoke && forge lint` | Expected: no findings |
| TypeScript | `npm run typecheck && npm test` | 86 tests: the codec, parity of the laws and the error codes with Rust (venue rules included), the MCP protocol, the relayer's filter, how long it waits for Circle, when it mints a payout Circle did not forward and how often it logs a failure that repeats, the transactions it carries by hand, the treasury graph's numbers, the measured flight and payout times, the site's XDR against the SDK, its amounts, its payment transactions and the payments it lists and the receipt that counted each, its CSV export, the books against the chains, the archive each Pages run hands to the next and its paging past RPC's 10,000-ledger scans, the verifier's checks, and that both lockfiles install from the public npm registry |
| Verify | `npm run verify` | Rebuilds the hub, the venue and the spoke and compares them with what is deployed. Expected: "every contract on chain is this source". The wasm records rustc 1.100.1 and stellar CLI 30.0.1; another toolchain gives other bytes. `-- --no-build` reuses the last build. |
| Site | `cd web && npm run lint && npm test` | ESLint with the rules of hooks (expected: no findings), then 20 tests: the site's own copy of the laws (check order and exact edges), its error codes, its XDR and the payment link's QR code |

GitHub Actions runs the hub, venue, spoke, TypeScript and site tests, and
lints the site, on every push
([.github/workflows/tests.yml](.github/workflows/tests.yml)). Mutants, fork
tests and verify run by hand.

Toolchain: Rust with the `wasm32v1-none` target, the `stellar` CLI (build
and deploy only), Foundry, Node 22.12+, and optionally cargo-mutants.

On some machines `forge` on `PATH` is a different program, Atlassian Forge.
In that case call `~/.foundry/bin/forge` directly, or set `FORGE` for
`npm run deploy`. On a small machine, use `CARGO_INCREMENTAL=0` and
`CARGO_BUILD_JOBS=2`; dev and test builds already have no debug info.

Knobs for the random tests: `ORRERY_WORLD_CASES` sets the number of random
worlds, `ORRERY_SOAK_RUNS` the number of 2,000-action soak runs (5 by default,
10,000 actions in all). Below 5 runs, the soak skips its coverage asserts.

### Map

```
contracts/hub/src/laws.rs     the three laws as pure functions (no Env, no storage)
contracts/hub/src/ledger.rs   in-flight accounting as pure functions
contracts/hub/src/lib.rs      the contract: registry, flights, obligations, breaker, CCTP in and out
contracts/hub/src/cctp.rs     CCTP V2 message codec and Orrery's command/receipt formats
contracts/hub/src/venue.rs    the interface the hub expects from a yield venue (deposit, withdraw, balance, rate)
contracts/hub/src/errors.rs   error codes, grouped by law
contracts/hub/src/test/       laws_props, world + world_props (P1–P5), hub_unit, venue_unit, codec, mock CCTP
contracts/venue-mock/         the MOCK yield venue deployed on testnet (fixed APR from a reserve)
contracts/spoke/src/          OrrerySpoke.sol (keyless, immutable), CCTP interfaces
ts/cli.ts                     every npm run command, by name
ts/config.ts                  chains/*.json, deployments.json, keys; writeAtomic() for state files
ts/stellar.ts, ts/evm.ts      Soroban calls, events and classic operations; one viem client per spoke chain
ts/cctp.ts, ts/iris.ts        CCTP V2 messages (mirrors cctp.rs and the spoke); Circle's attestation service
ts/laws.ts                    TypeScript copy of laws.rs, used by the Pilot to plan moves
ts/hub.ts                     typed client for the hub; CODES mirrors errors.rs
ts/relayer.ts, ts/pilot.ts    the two off-chain agents; neither holds power over the treasury
ts/console.ts                 serves the site and a read-only JSON API; with --agents, runs the relayer and the Pilot
ts/mcp.ts                     MCP server (stdio): the mover loop as tools for any agent
ts/challenge.ts               npm run challenge: a fresh account attacks the live hub, then makes one honest move
ts/injection.ts               the prompt-injection demo: an agent obeys demo/poisoned-memo.md through MCP
ts/llm.ts                     the optional OpenAI-compatible LLM client (ORRERY_LLM_KEY)
ts/passkey.ts                 the owner as a passkey smart account (Smart Account Kit), and ownerSigner()
ts/venue.ts                   the yield venue's status, and a payout covered from it
ts/ttl.ts                     extends the TTL of every ledger entry the treasury reads
ts/guardian.ts                the second key: veto, drills, timed recovery (propose, withdraw, apply)
ts/business.ts                invoices, standing orders (payroll), proof that a payout reached another chain
ts/migrate.ts                 moves the treasury to a new hub: evacuate, then one payout with notice
ts/archive.ts                 keeps the hub's events beyond RPC's 7-day window, and every spoke's payments (web/public/archive)
ts/stats.ts                   flight times per rail and refusals per law, measured from every hub's events
ts/drill.ts                   live drills: a flight nobody relays (outage), a payee with no USDC trustline (payee)
ts/forktest.ts                runs contracts/spoke/test/Fork.t.sol against every deployed spoke
ts/verify.ts                  rebuilds every contract and compares it with what is deployed
ts/books.ts                   the hub's count against every chain's balances (web/src/data/books.ts)
ts/deploy.ts, ts/e2e.ts       deploys the hub and the spokes (--fresh for a new hub); the owner's push, recall and payout cycle
chains/*.json                 one file per chain; deployments.json says what is live
web/src/pages/                the site: Home, Treasury, Challenge, Docs, Pay (payment links), Terms
web/src/data/                 what the site reads and computes: its copy of the laws, codes, XDR, payments, the graph's flows
docs/                         progress.md (every run, with transactions), decisions.md, mutation.json
ops/orrery-agents.service     the systemd unit that hosts the relayer, the Pilot and the console
scripts/ensure-deps.mjs       installs dependencies on a fresh clone before a command needs them
```

### Rules a change must keep

1. **The laws stay pure.** `laws.rs` and `ledger.rs` never touch `Env` or
   storage. The world tests check that the contract decides exactly as the
   pure laws do (P4).
2. **The order of the checks is part of the interface:**
   101, 102, 411, 108, 405, 408, 410, 409, 414 in `plan_move`, then the laws:
   405, 401, 403, 402, 301, 407, 406. A 407 means "a good move, too slow for
   a payout ahead". A 406 means "a good move, retry once the money has
   landed". If you change `laws.rs`, change `ts/laws.ts` and the site's copy,
   `web/src/data/laws.ts`, in the same edit. `ts/test/laws.test.ts` and
   `web/test/laws.test.ts` check them against the same numbers, exact edges
   included.
   `ts/laws.ts` mirrors the move laws the Pilot plans with; the `validate_*`
   checks of the owner's parameters (mandate, schedules, keys) are not
   mirrored, because only the hub's answer counts for them.
3. **A rejected move is a successful transaction.** It emits
   `rejected(mover, code)` and changes nothing else. Do not turn a rejection
   into a panic, because the refusal must stay visible on chain.
4. **Destinations never come from the caller.** Mint recipients and
   destination callers come from the registry. Every burn to the hub uses
   `destination_caller = hub`, so it must pass `settle_inbound`.
5. **State stays bounded:** 16 pockets, 24 flights, 32 obligations. A mover
   must never be able to make a check more expensive.
6. **Error codes are stable.** Add a new code inside its law's hundred and
   to `CODES` in `ts/hub.ts`.
7. **The spoke has no owner and no upgrade path.** Changing it means
   deploying again. Spokes cannot be unregistered, so a new spoke also means
   a new hub (`npm run deploy -- --fresh arc`).
8. **After a hub change**, run the full `cargo test`. The soak and the world
   properties are the tests that found real bugs; see
   [docs/decisions.md](docs/decisions.md).
9. **Secrets never enter the repository.** The testnet hub's owner is a
   passkey smart account (`npm run passkey -- status`); its software
   passkey lives in `.orrery/passkey.json`. Owner calls go through
   `ownerSigner()` in `ts/passkey.ts`, which also works while the owner is
   still the stellar CLI identity `dev` (or `STELLAR_SECRET`), as on a fresh
   hub. The EVM key is read from the file named by `EVM_KEY_FILE`.
   Throwaway keys live in `.orrery/`, which git ignores.
10. **English everywhere.** Code, comments and docs.

## Moving the treasury

Hub on Stellar testnet: the `hub.contractId` field in
[deployments.json](deployments.json).

### The loop

1. **Read** `state()`. It is free to simulate, and it returns every pocket's
   `e` (counted), `w` (landed), effective band, deviation, quarantine and
   suspense, plus open flights, obligations and today's budgets. A venue
   pocket (`yield`) also says whether its breaker is open (`impaired`).
2. **Pick** a move `(from, to, amount)`. Pocket names are symbols (`vault`,
   `arc`, ...). Amounts are in stroops (1 USDC = 10,000,000) and are rounded
   down to whole CCTP units. `ts/laws.ts` `bestMove()` is the greedy choice
   the Pilot uses.
3. **Quote** with `quote_move(from, to, amount)`, also a free simulation. It
   returns `{ amount, fee, credit, gain, required, tip, deadline }`, or the
   code of the law that would refuse the move.
4. **Move** with `move_funds(mover, from, to, amount)`, signed by `mover`.
   It returns `{ accepted, code, id, quote }`. A refused move costs only the
   transaction fee and leaves a `rejected` event with its code.
5. **Get paid.** A move into or out of a venue lands in the same
   transaction. If a flight lands by its deadline, its tip is credited to
   `tips_owed(mover)`. `claim_tips(mover)` pays it out; the mover needs a
   USDC trustline.

In TypeScript:

```ts
import { quoteMove, moveFunds, state } from "./ts/hub.ts";
import { bestMove } from "./ts/laws.ts";

const st = await state();
const best = bestMove(st);                     // undefined when no lawful move exists
if (best) {
  const from = st.pockets[best.from].name, to = st.pockets[best.to].name;
  const q = await quoteMove(from, to, best.quote.amount);   // throws ContractError with the law's code
  const r = await moveFunds(myKeypair, from, to, q.amount);
  console.log(r.result.accepted, r.result.code, r.hash);
}
```

Through MCP: `npx tsx ts/cli.ts mcp` serves the same loop as five tools
(`orrery_state`, `orrery_best_move`, `orrery_quote_move`, `orrery_move_funds`,
`orrery_claim_tips`) on stdio, with amounts as decimal USDC strings. The
server signs with `ORRERY_MOVER_SECRET`, or a local testnet key it creates.
It does not filter anything: the hub's answer is the answer.

### Other public duties (no permission needed)

| Call | When | Effect |
|---|---|---|
| `settle_inbound(message, attestation)` | A spoke burned home | Mints to the hub, lands the flight, sends a spoke-to-spoke second hop |
| Stellar MessageTransmitter `receive_message` | A spoke sent a receipt | Delivers the receipt to the hub |
| Spoke `completeInbound(message, attestation)` | The hub pushed to a spoke | Mints to the spoke and answers with a receipt |
| EVM MessageTransmitter `receiveMessage` | The hub sent RECALL or REPORT | The spoke burns home, or reports |
| EVM MessageTransmitter `receiveMessage` | A payout to another chain is not forwarded by Circle in 10 min | Mints it at the payee |
| `execute_obligation(id)` | The obligation is due and funded | Pays the payee; other chains through Circle's Forwarding Service |
| `flag_overdue(id)` | A flight is past its deadline | Quarantines that rail (the circuit breaker) |
| `request_report(pocket)` | A spoke's balance looks stale | Asks the spoke for a fresh receipt (at most once per 60 s) |
| `checkpoint()` | Every 30 minutes or so | Writes D and every pocket against its band to the ledger (at most once per 15 min): the treasury graph's history |

`npm run relay` does the first four (`npm run relay -- <tx>` carries one
transaction's messages by hand), and `npm run pilot` does moves and
keeper duties. Both use throwaway friendbot accounts.

### What a mover cannot do

Every code is refused on chain. The full list, with meanings, is in
[contracts/hub/src/errors.rs](contracts/hub/src/errors.rs).

| You try to | Refused with |
|---|---|
| Send money to an address of your choice | `101 UnknownPocket`: destinations come only from the registry |
| Move a pocket into itself | `102 SamePocket` |
| Use the yield venue as a bridge to another chain | `108 VenueRoute`: only the vault trades with a venue |
| Put money into a venue whose share rate has fallen | `414 VenueImpaired` (withdrawals still work) |
| Pay out without an owner-approved obligation | `105 UnknownObligation` |
| Ping-pong, drain, or any move that does not bring pockets closer to their bands | `301 NoImprovement` |
| Dust moves | `401 BelowMinMove` |
| Empty a pocket below its floor | `402 BelowFloor` |
| Burn the daily fee budget | `403 FeeOverBudget` |
| Send money that would arrive after a payout it is counted for | `407 TooSlow` |
| Use a quarantined rail | `408 Quarantined` |
| Replay or forge a CCTP message | Circle's MessageTransmitter (nonce used, bad signature), then `201`/`205` in the hub |

A compromised agent, or an agent talked into something by a prompt
injection, is still just a mover: its worst case is a lawful move that is not
optimal.
