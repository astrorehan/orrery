# Orrery

**Anyone can move it. No one can take it.**

Orrery is a multi-chain USDC treasury governed from Stellar. The money sits in
a vault on Stellar and in keyless spoke contracts on other chains, connected
by Circle's CCTP. Moving money between them is a public function: anyone,
including any AI agent, may call `move_funds`. The hub contract on Stellar
accepts a move only if it obeys three laws, so a mover can only ever do what
the owner wants: bring the treasury closer to the owner's targets.

```
npm run challenge
```

That command (Node 20+; no wallet, no keys) attacks the live testnet treasury
from a fresh friendbot account. Moves that break a law are real transactions
that the hub refuses with the law's code. Calls that need the owner's or
Circle's authority are sent anyway and fail on the ledger. The rest cannot
even be built into a transaction. Then the same account makes one honest
cross-chain move and follows it until it lands. If the treasury is already
balanced, every move is refused, so the account first buys about 1 USDC on
the testnet DEX and pays it into the vault.

Last recorded run: 15 of 15 attacks refused as expected, and the honest move
(1.01 USDC from Stellar to Arc) landed 24 s after it was made. Transactions
are in [docs/progress.md](docs/progress.md).

## The three laws

1. **Perimeter.** Money only moves between registered pockets: the vault on
   Stellar and spokes on other CCTP chains. Burn destinations come from the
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
        ▲ move_funds, quote_move, settle_inbound, execute_obligation, flag_overdue: anyone
        │ approve_obligation, set_mandate, register_spoke, freeze, evacuate: owner only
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
- **Payouts**: the owner approves an obligation (payee, amount, due time). The
  vault's band rises inside the lead window, which makes recalls into the
  vault lawful and drains out of it unlawful. At the due time anyone executes
  it; payouts to other chains use Circle's Forwarding Service, so Circle mints
  at the payee with no relayer.

The design, the experiments behind it and the bugs they found are in
[docs/decisions.md](docs/decisions.md).

## Run it

| What | Command | Needs |
|---|---|---|
| Challenge the testnet treasury | `npm run challenge` | Node 20+ |
| Print the hub's view | `npm run state` | |
| Console (pockets, D, flights, events, refusals) | `npm run console` then open http://localhost:8787 | |
| Console with relayer and Pilot in one process | `npm run console -- --agents` | `EVM_KEY_FILE` to relay to EVM chains |
| Relayer, both directions, every deployed spoke | `npm run relay` | `EVM_KEY_FILE` (gas on spoke chains) |
| Pilot: greedy mover plus keeper duties | `npm run pilot` (`-- --grace 180` to leave moves to others first) | |
| Owner cycle: push, recall, payout to Base | `npm run e2e` | owner key, `EVM_KEY_FILE` |
| Deploy hub and spokes | `npm run deploy -- arc base` | owner key, `EVM_KEY_FILE`, stellar CLI, Foundry |

`npm run challenge` installs dependencies on first use. The relayer, Pilot and
challenge use throwaway testnet accounts funded by friendbot (kept in
`.orrery/`, git ignored); they need XLM for fees and hold no power over the
treasury.

The owner key is the stellar CLI identity `dev` (or `STELLAR_SECRET`).
`EVM_KEY_FILE` names a file holding an EVM private key.

A relayer and the Pilot run on the project's server as a systemd user
service ([ops/orrery-agents.service](ops/orrery-agents.service), which runs
`npm run console -- --agents --grace 180`), so the challenge's honest move
lands without you running anything. If they are down, any relayer will do:
`npm run relay` with an EVM key that holds gas on the spoke chains (Arc pays
gas in USDC).

The Pilot's explanations can come from an LLM (any OpenAI-compatible
endpoint: `ORRERY_LLM_KEY`, `ORRERY_LLM_URL`, `ORRERY_LLM_MODEL`; the project
uses Muse Ember 1.1). Without a key it explains moves from the numbers, and
everything else works the same: the LLM never decides anything.

## Tests

```
cargo test                      # hub: 46 tests, about 70 s (laws, ledger, codec, 24 random worlds, 10,000-action soak)
cd contracts/spoke && forge test   # spoke: 15 tests including a 1,000-run fuzz
npm run typecheck && npm test   # TypeScript: 10 tests, codec vectors and laws parity with Rust
```

- **Laws** ([laws_props.rs](contracts/hub/src/test/laws_props.rs)): every
  accepted move lowers D by exactly the gain it claims; fees and tips are paid
  for by the gain; tips do not reward splitting; greedy moves never cycle; a
  donation never pays for itself (this test found that the original donation
  rule needed a factor of 2).
- **World** ([world.rs](contracts/hub/src/test/world.rs),
  [world_props.rs](contracts/hub/src/test/world_props.rs)): the real hub
  contract with mock CCTP and Rust models of the spokes, driven by random
  actors: the Pilot, griefers, impatient movers, snipers, relayers that
  deliver in any order or not at all, stalled rails, customers, donors, the
  owner, keepers and attackers replaying or forging messages. After every
  action it checks the ledger invariants and P1–P5: nothing leaves except
  approved payouts, budgeted fees and promised tips (P1); the hub never counts
  more than exists, and exactly what exists at rest (P2); D drops by exactly
  the claimed gain (P3); the contract decides exactly as the pure laws do (P4);
  money counted toward a payout arrives before it (P5). This found the
  suspense backlog bug.
- **Unit** ([hub_unit.rs](contracts/hub/src/test/hub_unit.rs)): one scenario
  per rule and every error code at least once.
- **Codec** ([codec.rs](contracts/hub/src/test/codec.rs)): two real messages
  from Circle's testnet attestation service, decoded and rebuilt byte for byte.

`ORRERY_WORLD_CASES` and `ORRERY_SOAK_RUNS` change the number of random worlds
and soak runs.

## Deployments

[deployments.json](deployments.json) lists the hub, each spoke, and the
transactions of the testnet runs under `evidence`: `firstPush` (the Pilot and
relayer, unattended), `e2e` (push, recall and a payout to Base Sepolia),
`challenge` (the last recorded run), and `samples` (real CCTP messages the
challenge replays). [docs/progress.md](docs/progress.md) has the same runs
with explorer links, and the cost of each call measured on testnet. A law
check costs 1.1–1.7 million CPU instructions, under 0.5% of a transaction's
limit, and barely changes as spokes are added (measured with 2, 4 and 7
pockets). Chain settings (domains, RPCs, CCTP addresses, SLAs) are one file per
chain in [chains/](chains/). The testnet mandate (bands, routes, budgets) is
[mandate.json](mandate.json).

## Threat model

| Threat | Worst case | Defense |
|---|---|---|
| A malicious mover (anyone) | A move that helps, but not optimally | Laws 1–3, `min_move`, daily fee budget |
| An agent's key or prompt is compromised | Same as above | The key carries no extra power; the chain refuses with the law's code |
| Fake or replayed receipts | None | Only Circle's MessageTransmitter can deliver; source domain and sender must be a registered spoke; nonces are single use |
| Receipts delivered out of order or held back | None | Cumulative counters and highest `seq`; in-flight money valued at `amount - max_fee`; backlog rule |
| Moving money that has not landed | None | Capacity uses landed money (`406`) |
| Covering a payout with money that will arrive late | None | `407 TooSlow`; late money leaves `e` (suspense) |
| Grabbing money in transit between spokes | None | The second hop leaves in the same transaction |
| Donating to farm fees and tips | The donor loses | `2 * omega_max * (1/kappa + tip_rate) <= 1` (`501`) |
| A stuck bridge | Delay | Deadlines, suspense, breaker (`flag_overdue`), `evacuate` |
| Circle's attester compromised | Forged commands can only send spoke money home | Spokes burn home only; payouts leave from the hub to owner-approved obligations |
| The owner key | Fake obligations | Out of scope for the core; see "not done" |
| `report()` spam | The caller pays gas | Rate limits on the spoke and on `request_report` |

## What is real, what is mocked, what is not done

Real, on testnet: the hub on Stellar, spokes on Arc, Ethereum Sepolia, OP
Sepolia, Arbitrum Sepolia, Base Sepolia and Polygon Amoy, Circle's CCTP V2
contracts and attestation service (sandbox), Circle's Forwarding Service for
payouts (a payout to Base Sepolia was minted 11 s after it was executed), and
the testnet DEX that the challenge buys USDC on.

Mocked: only in tests. The world tests replace CCTP with a mock transmitter
and model the spokes in Rust; the Foundry tests use mock CCTP contracts. The
codec test checks that the mock writes the same bytes as Circle.

Not done yet:
- A spoke on Avalanche Fuji is configured (`chains/fuji.json`, CCTP settings
  verified on chain) but not deployed: it needs AVAX for gas. Spokes on Arc,
  Ethereum Sepolia, OP Sepolia, Arbitrum Sepolia, Base Sepolia and Polygon
  Amoy are live.
- The Pilot's LLM explanations are implemented but have not been run against
  Muse Ember: no API key was set in the runs above, which is also the point
  (the LLM never decides anything).
- Owner by passkey (Smart Account Kit). Today the owner is a plain Stellar
  account; `transfer_ownership` can hand it to a smart account.
- A yield venue pocket, the MCP server and the prompt-injection demo.
- Mainnet. Nothing here has been audited.

## Repository

```
contracts/hub/        Soroban hub (Rust): laws.rs, ledger.rs, cctp.rs, lib.rs, tests in src/test/
contracts/spoke/      Solidity spoke and Foundry tests (no external dependencies)
ts/                   relayer, Pilot, console, challenge, e2e, deploy (TypeScript, run with tsx)
chains/               one config file per chain
docs/decisions.md     design decisions and what the tests found
docs/progress.md      build log with testnet transactions and measured costs
ops/                  systemd unit for a hosted relayer and Pilot
deployments.json      what is deployed where, with evidence
```

MIT licensed.
