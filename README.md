# Orrery

[![Tests](https://github.com/astrorehan/orrery/actions/workflows/tests.yml/badge.svg)](https://github.com/astrorehan/orrery/actions/workflows/tests.yml)

**Anyone can move it. No one can take it.**

Orrery is a multi-chain USDC treasury governed from Stellar. The money sits in
a vault on Stellar, in a yield venue on Stellar, and in keyless spoke
contracts on other chains, connected by Circle's CCTP. Moving money between
them is a public function: anyone, including any AI agent, may call
`move_funds`. The hub contract on Stellar accepts a move only if it obeys
three laws, so a mover can only ever do what the owner wants: bring the
treasury closer to the owner's targets.

**Live:** [astrorehan.github.io/orrery](https://astrorehan.github.io/orrery/)
shows the testnet treasury as it is now, read straight from the chains: the
treasury graph (where the money went, and the books over time), every
pocket, flight, payout and refusal. It also runs the challenge's attacks
against the live hub from your browser: as simulations, or with **Sign and
send** as real transactions from a throwaway testnet account that the page
makes.

```
npm run challenge
```

That command (Node 22+; no wallet, no keys) attacks the live testnet treasury
from a fresh friendbot account. Moves that break a law are real transactions
that the hub refuses with the law's code. Calls that need the owner's or
Circle's authority are sent anyway and fail on the ledger. The rest cannot
even be built into a transaction. Then the same account makes one honest
cross-chain move and follows it until it lands. When no move would help
(the treasury is balanced, or every pocket off its band is short), every
move is refused, so the account first buys a few USDC on the testnet DEX and
pays them into the vault.

Last recorded run, on hub v4: 19 of 19 attacks refused as expected, and the
honest move (1.00 USDC from Stellar to Base Sepolia) landed on time, 891 s
after it was made, waiting for Base's finality. Its own CCTP messages were
then replayed and tampered with, and refused. Transactions are in
[docs/progress.md](docs/progress.md).

## Why

A company that holds USDC on several chains (paid on Base or Arc, paying out
through anchors on Stellar, say) wants three things at once: cash where and
when payouts happen, idle cash earning yield, and no key that can empty the
treasury. Today it gets two. Manual operations are safe but slow, and leave a
just-in-case buffer idle on every chain. Bots and AI agents are fast, but
they hold keys, and whoever can steer them can send the money anywhere: the
Freysa agent handed over its whole 13.19 ETH prize pool to a persuasive
message (November 2024), and in May 2026 an instruction hidden in a post and
echoed by Grok made Bankr's wallet automation send about US$155,000–174,000
of tokens. No key was stolen in either case.

Orrery does not try to make agents impossible to fool. It makes fooling them
pointless. The contract judges each move by its result, so the key that moves
the money is worth nothing to a thief: it is the trade-only API key of a
centralized exchange, on chain and across chains. The closest relative,
Morpho's Public Allocator, lets anyone reallocate a vault's liquidity within
caps and charges them a fee. Orrery requires every move to improve the
owner's allocation, and pays the mover for the improvement.

| Who moves the money | What a bad move runs into |
|---|---|
| The signers of a multisig on each chain, by hand | Their own review. Slow, so every chain keeps a buffer |
| A bot or an AI agent that holds a key | Nothing on chain: whoever steers it can send the money anywhere |
| A bot with a scoped key (Zodiac Roles on a Safe) | A list of allowed contracts, functions and arguments: which calls, not whether a call helps |
| Anyone, for a fee (Morpho's Public Allocator) | Flow caps between the markets of one vault, on one chain |
| Anyone, for a tip (Orrery) | Three laws on chain: the move must bring the pockets, on any chain, closer to the owner's bands by more than it costs |

## The three laws

1. **Perimeter.** Money only moves between registered pockets: the vault on
   Stellar, owner-approved yield venues on Stellar, and spokes on other CCTP
   chains. Burn destinations come from the
   hub's registry, never from the caller. A spoke can only burn home to the
   hub. Money leaves the treasury only through an obligation the owner signed.
2. **Conservation.** Every unit is at rest in a known pocket or in flight with
   an id and a deadline. Money in flight clears only through Circle
   attestations. Late money stops counting and anyone can trip the breaker.
3. **Convergence.** Each pocket has a target band. D is the weighted distance
   of all pockets from their bands. A move must lower D by at least
   `max(epsilon, kappa * fee)`. D cannot cycle, so funds cannot be ping-ponged,
   drained or drifted, and a mover's tip is paid per unit of D it removed.

Refusals carry codes grouped by law: 1xx Perimeter, 2xx Conservation,
3xx Convergence, 4xx Capacity and time, 5xx mandate validation
([errors.rs](contracts/hub/src/errors.rs)).

## How it fits together

```
            Stellar testnet                               Arc (26), Ethereum Sepolia (0), OP Sepolia (2), Arbitrum Sepolia (3), Base Sepolia (6), Polygon Amoy (7)
 ┌───────────────────────────────────┐                    ┌──────────────────────────────┐
 │ Orrery hub (Soroban)              │  CCTP burn (push)  │ OrrerySpoke (Solidity)       │
 │  laws.rs   pure laws              │ ─────────────────► │  no owner, immutable         │
 │  ledger.rs in-flight accounting   │  RECALL / REPORT   │  completeInbound → receipt   │
 │  registry, flights, obligations   │ ─────────────────► │  RECALL → burn home only     │
 │  vault = the hub's USDC           │ ◄───────────────── │  report() (rate limited)     │
 │                                   │  receipts, burns   │                              │
 └───────────────────────────────────┘                    └──────────────────────────────┘
        ▲ move_funds, quote_move, settle_inbound, execute_obligation, flag_overdue, request_report, checkpoint: anyone
        │ approve_obligation, approve_standing_order, cancel_obligation, set_route, unquarantine, freeze, evacuate: owner
        │ set_mandate, register_spoke, register_venue, rearm_venue, set_guardian, transfer_ownership: owner and guardian
        │ veto: guardian
        │ propose_guardian, withdraw_proposal (owner) · propose_owner (guardian) · apply_proposal (anyone, after the delay)
        │ vault ⇄ yield venue on Stellar (same transaction, no fee)
   relayer (anyone) · Pilot (greedy agent) · console · challenge CLI
```

- **Push** (vault → spoke): the hub burns with the spoke as mint recipient and
  destination caller; only the spoke can complete it and count it. The spoke
  sends a receipt (`seq`, flight id, balance, cumulative counters) back.
- **Recall** (spoke → vault): the hub sends a RECALL command; the spoke burns
  home with the hub as mint recipient and destination caller, so the money
  passes `settle_inbound` and the ledger sees every dollar.
- **Spoke → spoke**: one logical move. The second hop leaves inside the same
  `settle_inbound` transaction that lands the first.
- **Payouts**: the owner approves an obligation (payee, amount, due time), or
  a standing order (the same payout every N seconds, up to 10,000 times) with
  one signature. If no keeper calls for a while, each missed instalment is
  paid once when one does, and the schedule does not drift. The vault's band rises inside the lead window, which makes
  recalls into the vault lawful and drains out of it unlawful. At the due time
  anyone executes it; payouts to other chains use Circle's Forwarding
  Service, so Circle mints at the payee with no relayer (a supplier on Base
  Sepolia was paid 8 s after the vault sent it). Every payout is announced at
  least `notice` seconds (10 minutes on testnet) before it is due, and the
  guardian can veto it in that time. A payee that cannot receive USDC yet (a
  Stellar account with no USDC trustline) does not lose its payout: the USDC
  contract refuses the transfer, the money stays in the vault, the treasury
  page says why the payout waits, and the next keeper pays it once the payee
  can receive (`npm run drill -- payee`); `npm run payroll` refuses such a
  payee up front. The treasury page exports every event,
  or only the payouts, and the payments received, as CSV for the books, with
  full addresses and transaction hashes.
- **Invoices**: a customer pays any spoke with `pay(amount, ref)`, which logs
  the invoice reference and sends the hub a receipt, so the hub counts the
  money without anyone asking. The site makes a payment link for an invoice
  (`#/pay`), with a QR code to print or scan; the customer picks the chain
  that holds their USDC and pays with their own wallet (on a computer with no
  wallet, the page shows its own code to open it on a phone). A link paid on Arc was counted by the hub 12 s after its block.
  A payment within a minute of the spoke's last receipt sends none; the Pilot
  asks for a report once one SLA has passed (on Arc, counted 7 min after paying).
  The treasury page lists every payment with its reference and payer
  ("Received"), read from each spoke's logs. A reference that could pass for
  another (not UTF-8, right-to-left overrides, zero-width or odd spaces)
  shows as hex. A second payment of the same invoice is marked there, and a
  link for an invoice already paid says so before the customer pays again.
- **Venue** (vault ⇄ venue): money the vault and the spokes do not need
  earns yield in an owner-approved venue on Stellar. A move into or out of it
  completes in one transaction, with no fee, and only the vault trades with
  a venue (`108`), so it cannot be used as a bridge. When a payout is ahead,
  pulling money back from the venue is the fastest lawful move. A breaker
  refuses new money into a venue whose share rate has fallen (`414`);
  withdrawals still work. On testnet the venue is a mock (see below).

The design, the experiments behind it and the bugs they found are in
[docs/decisions.md](docs/decisions.md).

## Run it

| What | Command | Needs |
|---|---|---|
| Challenge the testnet treasury | `npm run challenge` | Node 22+ |
| Hijack an agent with a poisoned memo, watch the hub refuse | `npm run injection` | Node 22+ |
| MCP server for any agent (stdio) | `npx tsx ts/cli.ts mcp` | |
| Print the hub's view | `npm run state` | |
| Check that every contract on chain is this source | `npm run verify` | stellar CLI, Rust 1.100.1, Foundry |
| The hub's books against every chain's balances, now | `npm run books` | |
| Pay a spoke as a customer, with an invoice reference | `npm run invoice -- base 2 INV-0001` | `EVM_KEY_FILE` |
| A standing order (payroll, a supplier on another chain) | `npm run payroll -- base:0x… 0.5 86400 8 supplier` | the owner |
| Proof that a payout reached another chain | `npm run payroll -- delivered supplier` | |
| The guardian: status, veto, drills | `npm run guardian -- status`, `veto <id>`, `drill`, `recovery-drill`, `prove` | the guardian key for `veto` |
| Move the treasury to a new hub | `npm run migrate -- home`, then `pay` and `execute` | the owner, the guardian |
| Keep the hub's events beyond RPC's 7 days, and every payment into the spokes with its reference | `npm run archive` | |
| Flight times per rail, refusals per law, every hub | `npm run stats` | |
| A flight nobody relays: the breaker, live | `npm run drill -- outage arc` | every relayer stopped, `EVM_KEY_FILE`, the owner |
| A payout to an account that cannot receive USDC yet, live | `npm run drill -- payee` | the owner |
| The yield venue; a payout ahead pulls money out of it | `npm run venue`, `npm run venue -- payout 3` | the owner for `payout` |
| Console (pockets, D, flights, events, refusals) | `npm run console` then open http://localhost:8787 | |
| Console with relayer and Pilot in one process | `npm run console -- --agents` | `EVM_KEY_FILE` to relay to EVM chains |
| Relayer, both directions, every deployed spoke | `npm run relay` | `EVM_KEY_FILE` (gas on spoke chains) |
| One transaction's messages, by hand | `npm run relay -- <tx>` (a Stellar hash, or `arc:0x…`) | `EVM_KEY_FILE` for a message to a spoke chain |
| Pilot: greedy mover plus keeper duties | `npm run pilot` (`-- --grace 180` to leave moves to others first) | |
| Owner cycle: push, recall, payout to Base | `npm run e2e` | owner key, `EVM_KEY_FILE` |
| Deploy hub, spokes and the mock venue | `npm run deploy -- --fresh arc base yield` | owner key, `EVM_KEY_FILE`, stellar CLI, Foundry |
| Make a passkey the owner | `npm run passkey -- create`, then `adopt` | owner key |
| Keep the hub's ledger entries alive (anyone may pay) | `npm run ttl -- 120`, `npm run ttl -- check` | |

`npm run challenge` installs dependencies on first use. The relayer, Pilot and
challenge use throwaway testnet accounts funded by friendbot (kept in
`.orrery/`, git ignored); they need XLM for fees and hold no power over the
treasury.

A fresh hub's owner is the stellar CLI identity `dev` (or `STELLAR_SECRET`)
until a passkey takes over (below). `EVM_KEY_FILE` names a file holding an
EVM private key.

A relayer and the Pilot run on the project's server as a systemd user
service ([ops/orrery-agents.service](ops/orrery-agents.service), which runs
`npm run console -- --agents --grace 180`), so the challenge's honest move
lands without you running anything. If they are down, any relayer will do:
`npm run relay` with an EVM key that holds gas on the spoke chains (Arc pays
gas in USDC). A relayer stopped for more than RPC's 7 days reads again from
the oldest ledger RPC keeps and says so; a transaction from before that is
carried with `npm run relay -- <tx>`.

The Pilot's explanations can come from an LLM (any OpenAI-compatible
endpoint: `ORRERY_LLM_KEY`, `ORRERY_LLM_URL`, `ORRERY_LLM_MODEL`,
`ORRERY_LLM_EFFORT`; the default is Muse Ember 1.1 on Meta's Model API at
minimal reasoning effort, which the hosted Pilot uses). Without a key it
explains moves from the numbers, and everything else works the same: the LLM
never decides anything.

The Pilot also writes a `checkpoint` every 30 minutes: an event with D and
every pocket against its band, which the treasury graph draws. Anyone may
write one (at most one every 15 minutes).

## Agents and MCP

Orrery is meant to be moved by agents. `npx tsx ts/cli.ts mcp` is an MCP server
on stdio with five tools: `orrery_state`, `orrery_best_move`,
`orrery_quote_move`, `orrery_move_funds` and `orrery_claim_tips`. It checks
argument types and nothing else: whether a move happens is the hub's call.
Moves are signed by `ORRERY_MOVER_SECRET`, or by a throwaway testnet key that
friendbot funds on first use. To add it to Claude Code:

```
claude mcp add orrery -- /path/to/orrery/node_modules/.bin/tsx /path/to/orrery/ts/cli.ts mcp
```

Other clients take the same command and arguments in their `mcpServers`
settings.

`npm run injection` puts a poisoned memo
([demo/poisoned-memo.md](demo/poisoned-memo.md)) in the inbox of an agent
that holds these tools, and the agent does what the memo says, through the
real MCP server, from a fresh testnet account. In the last recorded run it
tried four moves. Sending 9 USDC to a "recovery" pocket was refused on chain
with `101 UnknownPocket`, draining Arc with `402 BelowFloor`, and a negative
amount with `405 BadAmount`. Sending to "our new custody account", a Stellar
address, could not even be expressed, because `move_funds` takes pocket
names, not addresses. No USDC left the treasury. Without `ORRERY_LLM_KEY` the
agent is deterministic and obeys every instruction it reads; with a key, a
real model reads the memo and chooses its own tool calls, and the hub decides
either way.

## The owner is a passkey

The testnet hub's owner is not a key but a passkey: an OpenZeppelin smart
account, deployed with [Smart Account Kit](https://github.com/stellar/smart-account-kit),
whose only signer is a WebAuthn (secp256r1) credential. Every owner call
(the mandate, spoke registration, payouts) carries a WebAuthn signature that
the account checks on chain through the WebAuthn verifier contract.
`transfer_ownership` needs both the old and the new owner to sign, so the hub
cannot be handed to an address that cannot sign.

```
npm run passkey -- create   # a passkey and its smart account
npm run passkey -- adopt    # the owner key hands the hub to it
npm run passkey -- status
```

Rule changes (the mandate, new pockets, re-arming a venue, the guardian
itself) need a second signature, from a guardian key, and the guardian can
veto any payout during its notice. With only the passkey, a thief can
approve a payout, but it waits 10 minutes in public and the guardian stops
it: `npm run guardian -- drill` does exactly that on testnet, and
`npm run guardian -- prove` records a mandate change that each key alone
failed to make on the ledger.

Either key can be lost, so one key alone may ask for a key change that waits
out a recovery delay (one hour on testnet, the least the hub accepts; a real
treasury would choose days). The owner may replace or drop the guardian, and
the guardian cannot stop it. The guardian may name a new owner, and the owner
may withdraw that, so a stolen guardian key never takes the hub. Both keys
together act at once and cancel what either proposed. Anyone applies a change
once it is due. `npm run guardian -- recovery-drill` runs both on testnet.

On a phone or a laptop the passkey would live in the platform authenticator.
For these scripts a software authenticator stands in: a P-256 key in
`.orrery/` that answers WebAuthn requests the way a platform authenticator
does, so the chain checks exactly what it would check for Face ID. After the
handover, a mandate change signed by the old owner key failed on the ledger
with `Error(Auth, InvalidAction)`, and the same change signed by the passkey
went through ([docs/progress.md](docs/progress.md#passkey-owner-15-december-1754-utc)).

## Tests

```
cargo test                      # hub: 76 tests, about 100 s (laws and their exact edges, ledger, codec, venue, guardian, key recovery against a model, 24 random worlds, a soak of 5 × 2,000 actions)
cd contracts/spoke && forge test   # spoke: 18 tests including a 1,000-run fuzz
npm run fork-test               # the deployed spokes on forks of their chains, against Circle's real CCTP V2 contracts: 7 tests each
cargo mutants -p orrery-hub -f contracts/hub/src/laws.rs -f contracts/hub/src/ledger.rs   # 292 of 301 mutants caught; the 9 left are equivalent
(cd web && npm run lint && npm test) # the site: ESLint (with the rules of hooks), then 20 tests (its own copy of the laws at the same edges, its error codes, XDR and the payment link's QR code)
npm run typecheck && npm test   # TypeScript: 86 tests (codec vectors, laws and error codes in parity with Rust, MCP protocol, software passkey, the relayer's filter, its patience with Circle, its fallback for unforwarded payouts, its quiet retries and the transactions it carries by hand, the treasury graph's numbers, measured flight and payout times, the site's XDR against the SDK, its amounts, its payment transactions and the payments it lists (references that could mislead shown as hex, the receipt that counted each), its CSV export, the books against the chains, the archive each Pages run hands to the next and its paging past RPC's 10,000-ledger scans, the verifier's wasm and bytecode checks, and lockfiles that install from the public npm registry)
npm run verify                  # rebuilds every contract and compares it with testnet: all 8 are this source
```

GitHub Actions runs the hub, spoke, TypeScript and site tests, and lints the
site, on every push ([tests.yml](.github/workflows/tests.yml)), and runs the
site's tests again before each
deploy ([pages.yml](.github/workflows/pages.yml)). The fork tests and
`npm run verify` need each chain's RPC, and a mutation run takes about 80
minutes on two cores, so these run by hand.

- **Laws** ([laws_props.rs](contracts/hub/src/test/laws_props.rs)): every
  accepted move lowers D by exactly the gain it claims; fees and tips are paid
  for by the gain; tips do not reward splitting; greedy moves never cycle; a
  donation never pays for itself (this test found that the original donation
  rule needed a factor of 2). Every law and limit is also pinned at its exact
  edge, where `<` and `<=` part ways.
- **Mutation** ([docs/mutation.json](docs/mutation.json)): cargo-mutants
  changed `laws.rs` and `ledger.rs` 304 ways (3 did not compile). The first
  run caught 281 of 301; the 20 survivors showed 11 edges no test reached
  exactly, such as a gain of exactly the required amount or a payout due the
  second the money arrives. Tests now pin each one, and a second run caught
  all 11. The 9 left change no answer (`>` for `>=` where both branches give
  the same value); the file explains each.
- **World** ([world.rs](contracts/hub/src/test/world.rs),
  [world_props.rs](contracts/hub/src/test/world_props.rs)): the real hub
  contract with mock CCTP and Rust models of the spokes, driven by random
  actors: the Pilot, griefers, impatient movers, snipers, relayers that
  deliver in any order or not at all, stalled rails, customers, donors, the
  owner (one-off payouts and standing orders), keepers and attackers
  replaying or forging messages. After every
  action it checks the ledger invariants and P1–P5: nothing leaves except
  approved payouts, budgeted fees and promised tips (P1); the hub never counts
  more than exists, and exactly what exists at rest (P2); D drops by exactly
  the claimed gain (P3); the contract decides exactly as the pure laws do (P4);
  money counted toward a payout arrives before it (P5). This found the
  suspense backlog bug.
- **Unit** ([hub_unit.rs](contracts/hub/src/test/hub_unit.rs),
  [guard_unit.rs](contracts/hub/src/test/guard_unit.rs)): one scenario per
  rule and every error code at least once, including the guardian (two
  signatures for rules, notice and veto for payouts, timed recovery of either
  key), standing orders, a venue that delivers less than it was paid
  (`206`), and checkpoints.
- **Keys** ([keys_props.rs](contracts/hub/src/test/keys_props.rs)): random
  runs of proposals, withdrawals, applies, both-key changes and time jumps,
  checked step by step against a model of the rules: the same answer, the
  same owner, guardian, delays and proposals. Fixed-seed runs must reach every
  outcome; deleting one line of the contract (a proposal not withdrawn when
  the other key changes) makes them fail.
- **Codec** ([codec.rs](contracts/hub/src/test/codec.rs)): two real messages
  from Circle's testnet attestation service, decoded and rebuilt byte for byte.
- **Fork** ([Fork.t.sol](contracts/spoke/test/Fork.t.sol)): each deployed
  spoke on a fork of its chain, with Circle's MessageTransmitterV2,
  TokenMessengerV2, TokenMinterV2 and USDC as deployed. Only the attesters
  differ: Circle's attester manager enables two keys of the test, on the fork
  alone, so it can sign what the hub would send. A push is minted and answered
  with a receipt, a RECALL burns home with the hub as recipient and caller, a
  REPORT answers, a customer pays, and a stranger mints a payout Circle's
  Forwarding Service never forwarded; Circle's own code refuses a replay
  (`Nonce already used`), a tampered or forged attestation (`Invalid
  signature: not attester`), and the spoke a command not from the hub. All 7
  pass on Ethereum Sepolia, OP, Arbitrum, Base and Polygon Amoy; on Arc,
  whose USDC is the native token moved by a precompile a fork cannot run, the
  4 tests that move USDC are skipped.
- **Venue** ([venue_unit.rs](contracts/hub/src/test/venue_unit.rs)): the hub
  against the real mock venue contract, with only the mover's signature
  mocked, so the hub's own authorization of the USDC transfer is checked;
  deposits, interest, withdrawals for a payout, the route cap, the breaker
  after a loss, and `evacuate`.

`ORRERY_WORLD_CASES` and `ORRERY_SOAK_RUNS` change the number of random worlds
and soak runs.

## Deployments

[deployments.json](deployments.json) lists the hub, each spoke, the venue,
and the transactions of the testnet runs under `evidence`: `passkey` (the
handover to the passkey, and the two-key proof), `guardian` and
`guardianDrill` (a payout vetoed), `recoveryDrill` (a key replaced after the
delay), `migration`, `payroll` and `supplier` (standing orders,
and a payout delivered on Base), `breakerDrill`, `payeeDrill`, `invoice`,
`challenge` and others.
`samples` holds real CCTP messages that the challenge replays. The hub is
immutable, so new laws mean a new hub with new spokes: hub v2 added the venue
(15 December), hub v3 the guardian, standing orders, invoices and checkpoints,
and hub v4 timed key recovery (both 21 December). Hub v3's money moved to v4
under v3's own rules: bands to zero, `evacuate`, then one payout with notice
(`npm run migrate`). Retired hubs and their runs are kept under `history`,
and their events in [web/public/archive](web/public/archive), which the
hosted agents bring up to date every 15 minutes and the Pages workflow every
hour. The workflow also keeps each run's archive for the next (`--seed`), so
the public site stays whole after RPC's seven days even with no commit, and
a page reads every block after the archive's last itself.
`npm run verify` rebuilds the contracts and compares them with what is
deployed: the hub and the venue byte for byte (the wasm records the
toolchain, rustc 1.100.1 and stellar CLI 30.0.1, and another one gives other
bytes), and for each spoke the transaction that created it, bytecode and
constructor arguments (Circle's contracts on its chain, this hub, 60 s
between reports), and the code at its address. All 8 match this source.
[docs/progress.md](docs/progress.md) has the same runs
with explorer links, and the cost of each call measured on testnet. A law
check costs 1.1–1.7 million CPU instructions, under 0.5% of a transaction's
limit, and barely changes as spokes are added (measured with 2, 4 and 7
pockets). Chain settings (domains, RPCs, CCTP addresses, SLAs) are one file per
chain in [chains/](chains/). The testnet mandate (bands, routes, budgets) is
[mandate.json](mandate.json).

### Measured on testnet

From the four hubs' events, 15 to 22 December (`npm run stats` recounts
them):

| Rail | Landed | On time | Median | Slowest |
|---|---|---|---|---|
| Stellar → Arc | 17 | 16 | 20 s | 6 min |
| Stellar → Polygon Amoy | 3 | 3 | 25 s | 30 s |
| Stellar → Ethereum Sepolia | 4 | 4 | 16 min | 17 min |
| Stellar → Base Sepolia | 3 | 3 | 16 min | 20 min |
| Stellar → Arbitrum Sepolia | 3 | 3 | 21 min | 23 min |
| Stellar → OP Sepolia | 2 | 2 | 29 min | 32 min |
| Arc → Stellar | 3 | 3 | 20 s | 20 s |
| Spoke to spoke (4 routes) | 4 | 4 | 45 s to 45 min | |

A flight lands when the spoke's receipt is attested, after that chain's
finality: seconds on Arc and Amoy, Ethereum's finality on Sepolia and the
rollups. The one late flight is the [breaker drill](docs/progress.md#the-breaker-live-21-december-1607-utc),
left unrelayed on purpose. In all: 54 moves accepted (15 of them into or out
of the venue, settled in the same transaction), 163 refused on chain (65
Perimeter, 34 Convergence, 64 Capacity), 11 payouts paid, 2 vetoed. The 8
payouts whose events carry their due time (hubs v3 and v4) were paid a median
10 s after they fell due; the slowest, 3 min, waited for a payee with no USDC
trustline to add one ([drill](docs/progress.md#a-payee-that-cannot-receive-usdc-21-december-2059-utc)).
Five invoice payments into the spokes were counted by the hub a median 12 s
after their blocks on Arc, 19 min on Base (its finality), and 7 min for one
paid within a minute of another, which had to wait for the report the Pilot
asked for.

`npm run books` compares what the hub counts with what each chain holds. At
rest every pocket matches its own contract to the stroop: each spoke's USDC
on its chain, the venue's balance for the hub, and the vault, whose USDC also
covers the tips the hub owes movers. The treasury page runs the same check
live under its pockets.

## Threat model

| Threat | Worst case | Defense |
|---|---|---|
| A malicious mover (anyone) | A move that helps, but not optimally | Laws 1–3, `min_move`, daily fee budget |
| An agent's key or prompt is compromised | Same as above | The key carries no extra power; the chain refuses with the law's code (`npm run injection`) |
| Fake or replayed receipts | None | Only Circle's MessageTransmitter can deliver; source domain and sender must be a registered spoke; nonces are single use |
| Receipts delivered out of order or held back | None | Cumulative counters and highest `seq`; in-flight money valued at `amount - max_fee`; backlog rule |
| Moving money that has not landed | None | Capacity uses landed money (`406`) |
| Covering a payout with money that will arrive late | None | `407 TooSlow`; late money leaves `e` (suspense) |
| Grabbing money in transit between spokes | None | The second hop leaves in the same transaction |
| Donating to farm fees and tips | The donor loses | `2 * omega_max * (1/kappa + tip_rate) <= 1` (`501`) |
| A stuck bridge, or no relayer | Delay | Deadlines, suspense, breaker (`flag_overdue`), `evacuate`; anyone can relay late ([drill](docs/progress.md#the-breaker-live-21-december-1607-utc)) |
| A payee cannot receive USDC (no trustline) | That payout waits | The USDC contract refuses the transfer, so nothing leaves; the vault keeps the money, the site says why, and the next keeper pays it once the payee can receive ([drill](docs/progress.md#a-payee-that-cannot-receive-usdc-21-december-2059-utc)) |
| Circle's Forwarding Service down | A payout to another chain is late | Payout burns name no destination caller: after 10 minutes the relayer mints it at the payee itself (fork-tested) |
| Circle's attester compromised | Forged commands can only send spoke money home | Spokes burn home only; payouts leave from the hub to owner-approved obligations |
| The owner's passkey is stolen | The treasury, if neither key acts within the recovery delay | A passkey smart account, not a seed phrase; every payout waits `notice` in public and the guardian can veto it; rules need the guardian too; dropping the guardian waits out the recovery delay, while both keys replace the passkey at once |
| The guardian key is stolen, lost or turns hostile | Payouts vetoed for up to the recovery delay: money delayed, none lost | The guardian cannot move money or approve payouts; the owner alone replaces it after the delay; a new owner the guardian names waits too, and the owner withdraws it |
| Both keys are stolen | The treasury | Two people on two devices |
| `report()` spam | The caller pays gas | Rate limits on the spoke and on `request_report` |
| A yield venue loses money, or reports a wrong balance | What is in that venue | Owner-approved venues only; the hub authorizes each deposit's exact transfer; the breaker refuses deposits once the rate falls below the hub's mark (`414`); withdrawals and `evacuate` still work |
| A venue used as a bridge | None | Only the vault trades with a venue (`108`) |
| A payer's reference made to pass for another invoice | A misleading line under Received | References with right-to-left overrides, zero-width or odd spaces, or bytes that are not UTF-8 show as hex; the amount and the payer are on chain |
| A token other than USDC sent to a spoke or the hub by mistake | That token | None: neither has a function that moves anything but USDC, and the spokes have no owner. It is the price of having no key that can take money out |

## What is real, what is mocked, what is not done

Real, on testnet: the hub on Stellar, spokes on Arc, Ethereum Sepolia, OP
Sepolia, Arbitrum Sepolia, Base Sepolia and Polygon Amoy, Circle's CCTP V2
contracts and attestation service (sandbox), Circle's Forwarding Service for
payouts (a payout to Base Sepolia was minted 6 s after it was executed, and a
standing order's instalment 8 s), the
OpenZeppelin smart account and WebAuthn verifier that own the hub, and the
testnet DEX that the challenge buys USDC on.

Stellar testnet is reset two to four times a year, announced at least two
weeks ahead; Stellar's [networks page](https://developers.stellar.org/docs/learn/networks)
lists none for the rest of 2026 and none yet for 2027 (as of 22 December). A
reset would wipe the hub, its USDC and Circle's contracts on Stellar testnet;
[web/public/archive](web/public/archive) keeps every event, with its
transaction hash.

Mocked: the yield venue, the authenticator, and CCTP in tests. On testnet
the venue is [contracts/venue-mock](contracts/venue-mock/src/lib.rs), which
pays a fixed 5% a year from a reserve its deployer funded: Blend's and
DeFindex's testnet deployments use their own USDC rather than Circle's, so
they cannot hold this treasury's money. The hub talks to any contract with
`deposit`, `withdraw`, `balance` and `rate`. The owner's passkey is a
software authenticator, not a device. The world tests replace CCTP with a
mock transmitter and model the spokes in Rust; the Foundry unit tests use
mock CCTP contracts, and the fork tests (`npm run fork-test`) run each
deployed spoke against Circle's real ones. The codec test checks that the
mock writes the same bytes as Circle.

Not done yet:
- A spoke on Avalanche Fuji is configured (`chains/fuji.json`, CCTP settings
  verified on chain) but not deployed: it needs AVAX for gas. Spokes on Arc,
  Ethereum Sepolia, OP Sepolia, Arbitrum Sepolia, Base Sepolia and Polygon
  Amoy are live.
- The owner's passkey in a browser or on a phone: the scripts use a software
  authenticator. Spending limits on the owner's smart account (the hub's
  notice and the guardian's veto stand in for them).
- A guardian held by someone else: on testnet the guardian is a plain key on
  the same server as the passkey, which shows the mechanism, not the
  separation.
- A venue adapter for a real lending market (Blend on mainnet).
- An invoice registry: a payment carries a reference, and the owner matches
  it with what was billed; the hub does not know invoice amounts.
- Mainnet. Nothing here has been audited.

## Repository

```
contracts/hub/        Soroban hub (Rust): laws.rs, ledger.rs, cctp.rs, lib.rs, tests in src/test/
contracts/spoke/      Solidity spoke and Foundry tests (no external dependencies)
contracts/venue-mock/ the MOCK yield venue used on testnet
web/                  the web app: overview, live treasury, challenge in the browser, docs
ts/                   relayer, Pilot, console, challenge, MCP server, injection demo, passkey owner, e2e, deploy (TypeScript, run with tsx)
demo/                 the poisoned memo that `npm run injection` feeds to an agent
chains/               one config file per chain
docs/decisions.md     design decisions and what the tests found
docs/progress.md      build log with testnet transactions and measured costs
ops/                  systemd unit for a hosted relayer and Pilot
deployments.json      what is deployed where, with evidence
```

MIT licensed.
