# AGENTS.md

Orrery is a shared USDC treasury on Stellar for groups that collect money and
pay people with it. Anyone puts money in, everyone sees the pot and the plan,
only the owner approves payouts ([README](README.md)). These are notes for AI
agents, and for people, in two roles:

- **Working on this repository**: building, testing, and the rules a change
  must keep.
- **Helping a treasury**: a treasury may keep money on several networks, and
  any Stellar account may even them out with `move_funds`, for a small reward.
  No key, registration or permission is needed, because the hub refuses every
  move that breaks a law.

## Working on the code

### Build and test

| Part | Command | Notes |
|---|---|---|
| Hub tests | `cargo test -p orrery-hub` | 79 tests. The first build takes several minutes; after that, about two minutes. |
| Hub mutants | `cargo mutants -p orrery-hub -f contracts/hub/src/laws.rs -f contracts/hub/src/ledger.rs` | About 80 minutes on two cores (set `ORRERY_WORLD_CASES=4 ORRERY_SOAK_RUNS=1`, and `--cargo-test-arg=--lib`). Expected: the 9 equivalent mutants in [docs/mutation.json](docs/mutation.json) survive, nothing else. |
| Hub wasm | `stellar contract build --manifest-path contracts/hub/Cargo.toml` | Writes `target/wasm32v1-none/release/orrery_hub.wasm` (about 76 KB) |
| Desk tests | `cargo test -p orrery-desk` | 19 tests against the deployed hub's wasm |
| Agent guard | `cargo test -p orrery-agent-guard` | 3 tests for owner proofs, exact instalments and transfer authorization |
| Mock venue tests | `cargo test -p orrery-venue-mock` | 3 tests |
| Spoke tests | `cd contracts/spoke && forge test` | 20 tests, including a 1,000-run fuzz. Needs no network and no git submodules. |
| Spoke fork tests | `npm run fork-test -- [spoke]` | 8 tests per deployed spoke (3 on Arc), on a fork of its chain, against Circle's real CCTP V2 contracts. Needs each chain's public RPC; skipped by plain `forge test`. |
| Spoke lint | `cd contracts/spoke && forge lint` | Expected: no findings |
| Replay | `npm run demo` | Checks three recorded examples and a reserve transfer against the local testnet records. Needs only Node 22.12+. See [the replay guide](docs/agent-demo.md). |
| Offline file | `npm run replay --prefix web` | After installing the site packages, export the three recorded examples to `target/orrery-replay.html`. Check it with `node web/bench/agents.mjs --file` and Playwright. |
| TypeScript | `npm run typecheck && npm test` | 152 tests including hosted agents, owner authorization, recovery and the two signed Pilot payments. They fail if the laws or error codes drift from Rust, or if a lockfile points at anything but the public npm registry. |
| Verify | `npm run verify` | Rebuilds the agent guard, hub, desk, venue and spoke and compares them with what is deployed. Expected: "every contract on chain is this source". The wasm records rustc 1.100.1 and stellar CLI 30.0.1; another toolchain gives other bytes. `-- --no-build` reuses the last build. |
| Site | `cd web && npm run lint && npm test` | ESLint with the rules of hooks (expected: no findings), then 99 tests covering personal agents, activity, simulations, replay, quotes, event filters and recorded runs, the site's own copy of the laws (check order and exact edges), how far a try on the challenge gets and why it is refused, what a plan promises and lacks, the targets an owner sets for a network, splitting a bill, a payout from first to last, pasted lists, the links that hand out a key, its addresses, error codes, XDR and QR codes, what the browser remembers of a LetMeIn account and where it may send USDC, and what a passkey's treasury lacks before a payout |
| An owner with a passkey | `node web/bench/letmein.mjs <url>` | On testnet, about six minutes on a built site at `localhost`. A LetMeIn owner opens a treasury, names a guardian and approves a payout. The owner refuses a stranger with the spare key, recovers on a new phone and removes the lost one. Needs Playwright as below |
| Paid with a passkey | `node web/bench/paid.mjs <url>` | On testnet, about a minute on a built site at `localhost`. Somebody without a wallet opens a payout link, makes a passkey and replies; the owner pays; they send part of it on. Needs Playwright as below |
| Landing page cost | `node web/bench/landing.mjs <url>` | CPU and frames by section on a built site. Needs Playwright (`PLAYWRIGHT` names its folder). Results: [docs/performance.md](docs/performance.md) |

GitHub Actions runs the hub, desk, agent guard, venue, spoke, TypeScript and site tests, and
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

`ts/cli.ts` maps the live commands to their files. The local check
`npm run demo` runs `scripts/demo.mjs` with no install step.

```
contracts/hub/src/laws.rs     the three laws as pure functions (no Env, no storage)
contracts/hub/src/ledger.rs   in-flight accounting as pure functions
contracts/hub/src/lib.rs      the contract: registry, flights, obligations, breaker, CCTP in and out
contracts/hub/src/cctp.rs     CCTP V2 message codec and Orrery's command/receipt formats
contracts/hub/src/test/       laws_props, world + world_props (P1–P5), hub_unit, venue_unit, codec, mock CCTP
contracts/desk/src/lib.rs     opens treasuries, records contributions and labels, approves and pays lists of payouts
contracts/agent-guard/       stateless owner proof and conditional personal agent calls
contracts/venue-mock/         the MOCK yield venue deployed on testnet (fixed APR from a reserve)
contracts/spoke/src/          OrrerySpoke.sol (keyless, immutable), CCTP interfaces
ts/config.ts                  chains/*.json, deployments.json, keys; writeAtomic() for state files
ts/cctp.ts, ts/iris.ts        CCTP V2 messages (mirrors cctp.rs and the spoke); Circle's attestation service
ts/laws.ts                    TypeScript copy of laws.rs, used by the Pilot to plan moves
ts/fleet.ts                   which treasuries the agents serve: the live one, and the desk's with vaults on other networks
ts/hub.ts                     typed client for the hub; CODES mirrors the hub's and desk's errors.rs
ts/desk.ts                    typed client, npm run desk and the keeper that pays the other treasuries' due payouts
ts/relayer.ts, ts/pilot.ts    the hub's two off-chain agents; neither holds power over the treasury
ts/console.ts                 serves the site and a read-only JSON API; with --agents, runs the relayer, Pilot and desk keeper
ts/challenge.ts               npm run challenge: a fresh account attacks the live hub, then makes one honest move
ts/injection.ts               the prompt-injection demo: an agent obeys demo/poisoned-memo.md through MCP
ts/passkey.ts                 the owner as a passkey smart account (Smart Account Kit), and ownerSigner()
ts/guardian.ts                the second key: veto, drills, timed recovery (propose, withdraw, apply)
ts/business.ts                invoices, standing orders (payroll), proof that a payout reached another chain
ts/bill.ts                    npm run stats -- --bill checks the example bill on Stellar and Base
ts/migrate.ts                 moves the treasury to a new hub: evacuate, then one payout with notice
ts/archive.ts                 keeps the hub's events beyond RPC's 7-day window, and every spoke's payments (web/public/archive)
ts/drill.ts                   live drills: a flight nobody relays (outage), a payee with no USDC trustline (payee)
ts/ttl.ts                     npm run ttl: pays for every entry the live treasury, the desk and the examples read
ts/books.ts                   the hub's count against every chain's balances (web/src/data/books.ts)
chains/*.json                 one file per chain; deployments.json says what is live
web/src/data/vault.ts         a vault's address before it exists (CREATE2); the site and the relayer share it
web/src/data/                 what the site reads and computes: its copy of the laws, codes, XDR, plans, payments, the graph's flows
web/src/data/letmein-key.ts   an owner's LetMeIn account; the only part of the site that loads Stellar's SDK, and only when used
web/src/pages/treasury/       one file per tab of a treasury
web/src/pages/AgentDashboard.tsx  selected treasury, personal agent setup, activity and simulator
web/src/pages/usePersonalAgent.ts  private dashboard session, owner signatures and status
ts/personal/                 owner API, SQLite, shared worker, Muse decisions and recovery
docs/personal-agents.md      owner controls, hosting, limits and verification
demo/plans/                   the examples' payout lists, as npm run desk -- plan takes them
docs/                         progress.md (every run, with transactions), decisions.md, mutation.json
ops/orrery-agents.service     the systemd unit that hosts the relayer, the Pilot and the console
ops/orrery-personal.service   the separate systemd unit for hosted personal agents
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
6. **Error codes are stable.** Add a new code inside its law's hundred
   (6xx for the desk) and to `CODES` in `ts/hub.ts`.
7. **The spoke has no owner and no upgrade path.** Changing it means
   deploying again. Spokes cannot be unregistered, so a new spoke also means
   a new hub: `npm run desk -- reopen`, then `npm run deploy -- arc`, or
   `npm run deploy -- --fresh arc` when the hub's own code changed. Treasuries
   opened on the site put their vaults up from
   `contracts/spoke/OrrerySpoke.json`, and the agents serve only the addresses
   that follow from it or from an earlier code (`OrrerySpoke.v1.json`). When
   the code changes, keep the old file under the next number and add it to
   `CODES` in `ts/fleet.ts`: without it, every vault already up would stop
   being served.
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
11. **The desk stays powerless.** It holds no money, and nothing in the hub
    trusts it: an owner's call through it needs the owner's signature on the
    hub, as any other does.
12. **The site speaks plainly.** A page a visitor meets says network, target,
    transfer, reward and helper, never pocket, band, flight, tip or mover
    (`web/test/codes.test.ts` checks it for refusals). It never calls a payout
    locked or guaranteed, and it always says who may do what.
13. **The same numbers everywhere.** Test counts, timings and transactions
    stand in README.md, JUDGE.md and this file. Change them together.

## Helping a treasury

Comet Club, the live treasury on seven networks, is the `hub.contractId` field
in [deployments.json](deployments.json). `ORRERY_HUB` points every command
below at another one. A treasury opened on the site starts with a single
pocket, where there is nothing to move, only due payouts to send. Once its
owner adds a network, the same loop works there.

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
   transaction. If a flight lands by its deadline, its tip (at most what the
   vault still holds) is credited to `tips_owed(mover)`. `claim_tips(mover)`
   pays it out; the mover needs a USDC trustline.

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

For a read-only MCP client, use `npx tsx ts/cli.ts mcp --read-only`.
It lists and accepts only state, best move and quote requests.

Through MCP: `npx tsx ts/cli.ts mcp` serves the same loop as five tools
(`orrery_state`, `orrery_best_move`, `orrery_quote_move`, `orrery_move_funds`,
`orrery_claim_tips`) on stdio, with amounts as decimal USDC strings. The
server signs with `ORRERY_MOVER_SECRET`, or a local testnet key it creates.
It does not filter anything: the hub's answer is the answer.

### Other public duties (no permission needed)

| Call | When | Effect |
|---|---|---|
| `settle_inbound(message, attestation)` | A spoke burned home | Mints to the hub, lands the flight, sends a spoke-to-spoke second hop |
| Desk `settle(treasury, message, attestation)` | Someone burned USDC for a treasury on another chain | The treasury collects it, and the desk writes down the giver |
| Stellar MessageTransmitter `receive_message` | A spoke sent a receipt | Delivers the receipt to the hub |
| Spoke `completeInbound(message, attestation)` | The hub pushed to a spoke | Mints to the spoke and answers with a receipt |
| EVM MessageTransmitter `receiveMessage` | The hub sent RECALL or REPORT | The spoke burns home, or reports |
| EVM MessageTransmitter `receiveMessage` | A payout to another chain is not forwarded by Circle in 10 min | Mints it at the payee |
| `execute_obligation(id)` | The obligation is due and funded | Pays the payee; other chains through Circle's Forwarding Service |
| Desk `pay(treasury, ids)` | Payouts are due | Pays those it can and returns their ids |
| `flag_overdue(id)` | A flight is past its deadline | Quarantines that rail (the circuit breaker) |
| `request_report(pocket)` | A spoke's balance looks stale | Asks the spoke for a fresh receipt (at most once per 60 s) |
| `checkpoint()` | Every 30 minutes or so | Writes D and every pocket against its band to the ledger (at most once per 15 min): the treasury graph's history |

`npm run relay` does the first five (`npm run relay -- <tx>` carries one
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
