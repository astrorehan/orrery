# Orrery

[![Tests](https://github.com/astrorehan/orrery/actions/workflows/tests.yml/badge.svg)](https://github.com/astrorehan/orrery/actions/workflows/tests.yml)

**The group's money, in plain sight.**

Orrery is a shared USDC treasury on Stellar for groups that collect money and
pay people with it: a hackathon's prizes, a team chipping in, a club's dues.
Anyone can put money in. Everyone sees what is in the pot, who gets paid and
when. Only the owner approves payouts.

![Comet Cup, an example treasury: who put money in, what is in the pot, and who gets paid](docs/treasury.jpg)

**Live on testnet:** [astrorehan.github.io/orrery](https://astrorehan.github.io/orrery/).
No wallet, no sign-up.

## Try it

### Split a bill

Paid 24 USDC for dinner for four? **Split a bill** shows your 6 and the
18 to get back, before you need an account. Name the dinner, approve the
payout to yourself and send one link to your friends. Each sees 6 to put
in. The same link shows how much is left, then the receipt. Once the
money arrives, **Save receipt** keeps a text copy with the amounts,
addresses and transaction links.

Or pay someone else. In a [testnet run](docs/progress.md#splitting-a-bill)
the owner approved a team entry fee. Two accounts put in 0.56 and 0.55.
The guest sent the payout. [1.01 arrived on Base Sepolia](https://sepolia.basescan.org/tx/0xccfe570c3af4eef9dc9e9c6088d5c857ccde65a7ff95210d9646f36581d71295)
and delivery cost 0.10. Choose **See a paid bill** or run
`npm run stats -- --bill` to check it without a wallet.

The owner can cancel before payment. Contributions go into the shared pot.
If two people cover the last share at once, any extra stays there.

### Collect for a group

1. **Open a treasury.** Say what it is for (chipping in, prizes or shared
   cash) and name it. The page makes you a testnet account.
2. **Share the link.** Whoever opens it can put USDC in under their own name,
   from Stellar or, with their own wallet, from six other networks. With no
   USDC, the page gets them some on the testnet exchange first. The link can
   ask each of them for an amount.
3. **Plan the payouts.** Type them, or paste a list: label, address, amount.
   Payees can be on Stellar or on six other networks, today or on a date.
   A payee whose address you do not have gets a link and sends one line back;
   with no wallet, the page makes them an account. One signature plans up to
   16; sending many at once can take more.
4. **They go out when they are due.** Anyone may send a payout the owner
   approved, so nobody has to be awake for it, and this project runs a keeper
   that does. One whose money is not there yet, or whose payee cannot take
   USDC, waits, and the page says why.
5. **Whoever is paid sees it arrive.** Every payout has a link that shows it
   approved, leaving the pot and arriving, on another network too, with a
   transaction for each step. The link that asked a winner for their address
   turns into it ([an example, paid on Base](https://astrorehan.github.io/orrery/#/t/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP?payout=4)).

<img src="docs/receipt.jpg" width="620" alt="A receipt: the owner approved 0.50 USDC, it left the pot on Stellar, and it arrived on Base, each step with its transaction">

A treasury opened this way keeps its money on Stellar, and takes in and pays
out USDC on all seven networks.

Or look at one first. Three examples, kept by this project's own testnet
accounts:

| | |
|---|---|
| [Comet Cup](https://astrorehan.github.io/orrery/#/t/CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK) | Prizes: sponsors put in, three places wait for a date |
| [Team Halley](https://astrorehan.github.io/orrery/#/t/CAM4O6LBMEU47LE2XQGS2TRJ5F3XMMLQ2H6NXBQWL7FIMYO6DTKMQKHV) | Chipping in: the entry fee is paid, the train tickets are still short |
| [Comet Club](https://astrorehan.github.io/orrery/#/t/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP) | Shared cash, some of it kept on each of the seven networks: dues come in, stipends go out |

## Who may do what

| | May | May not |
|---|---|---|
| **Anyone** | Put money in. See everything. Send a payout that is due, to the address the owner approved. Move money between the treasury's own networks, if the contract agrees that it helps | Take money out, or change whom a payout goes to |
| **The owner** | Approve, date and cancel payouts. Make every payout wait, so that people see it coming | Pay anyone without it showing on the page |
| **A guardian** (optional) | Stop a payout while it waits. Name a new owner when the old one lost the key, unless they object in time | Approve or move anything |

The contract enforces this, not the site, and the page marks which of these a
visitor is. An owner names a guardian with two links: one asks, the other
brings back the signature that says yes. What Orrery does not do: putting money
in buys no share, no vote and no right to a refund, and the owner is trusted
to keep the plan. Orrery makes the plan public; it does not make the owner
honest.

## Why

A small group's money usually sits in one person's wallet, and the plan for
it in a chat or a spreadsheet. Everyone else has to ask. When it is time to
pay, one person copies addresses one by one, on whichever network each payee
uses.

| Today | What the group sees |
|---|---|
| One person's wallet and a spreadsheet | A balance, if they know the address. Not what it is promised to |
| A multisig ([Safe](https://safe.global), [Squads](https://squads.xyz)) | Built for the people who hold its keys |
| A payout tool ([Stellar Disbursement Platform](https://developers.stellar.org/docs/platforms/stellar-disbursement-platform)) | A finished payment. The list and the funds stay with the organization |
| An escrow ([Trustless Work](https://docs.trustlesswork.com/trustless-work), [Astrea](https://github.com/Astrea-Payouts/astrea)) | One job or one event, locked until someone releases it. Right for a prize that must not depend on its organizer |
| Orrery | One running pot, its givers, and every payout ahead with its date and whether the money for it is there |

**What is new here:** the money can also sit on other networks, where people
pay in and get paid, and *anyone* may keep each network stocked for a small
reward. They need no key and no permission, because a Stellar contract checks
that each move brings the treasury closer to its owner's targets after fees,
and in time for the payouts ahead. A bot, or an AI agent someone has tricked,
can at worst make a move that helps less than another. The closest relative,
Morpho's [Public Allocator](https://github.com/morpho-org/public-allocator),
lets anyone move one vault's liquidity between markets on one chain, within
caps. Orrery works across chains and asks every move to prove that it helps.

## How it works

```
   givers ── put in ──►┌──────────────────────────┐── payout, on its date ──► payees on Stellar
   (six EVM chains     │ Hub (Soroban)            │── payout, through CCTP ─► payees on six EVM chains
   through CCTP)       │ one per treasury: the    │
   owner ── approves ─►│ USDC, the plan, the laws │◄─ CCTP ─► Spokes (Solidity), optional
   anyone ── moves ───►└──────────────────────────┘           the treasury's vaults on other chains,
   Desk (Soroban): opens treasuries, writes down              with no owner: they send only home,
   who gave, labels payouts. Holds no money                   and only when the hub says so
```

- **The hub** is the treasury: one contract each, holding its own USDC. It has
  no upgrade function. Money leaves it only through a payout its owner signed.
- **The desk** is a helper: it opens hubs, records givers' names, and turns a
  list of payouts into one signature. It has no power over a hub, which still
  asks its owner for every approval.
- **Other networks** go through Circle's CCTP. A giver's wallet burns USDC on
  Base, say, for this one treasury; once Circle has signed for it, anyone may
  have the treasury collect it. The giver's browser does: trips from Base and
  Arc took 9 to 16 s. If they close it, a relayer does after a minute. A
  payout leaves the same way, through Circle's Forwarding Service, so the
  payee needs nothing on Stellar: one to Base arrived 8 s after it was sent.
- **Spokes** hold a treasury's money on other networks. A treasury opened on
  the site has none and still collects and pays on all seven. Comet Club
  was deployed with a spoke on each of the other six, and a mock yield venue.

A stranger's move passes three laws, checked on chain:

1. **Perimeter.** Money moves only between the treasury's own registered
   places. The caller names one of them, never an address.
2. **Conservation.** Every unit is at rest in a known place, or on its way
   with a deadline. Only Circle's attestations mark it as arrived. Late money
   stops counting, and anyone may then stop that route.
3. **Convergence.** Every place has a target range. A move must lower the
   treasury's weighted distance from its targets by more than it costs, so
   money cannot be drained, drifted or sent back and forth for the reward.

A refused move is a successful transaction that changes nothing and records
the law's number, so anyone can look a refusal up. All of them are in
[errors.rs](contracts/hub/src/errors.rs). The design, and the bugs the tests
found, are in [docs/decisions.md](docs/decisions.md).

## On chain

Stellar testnet. Every address is in [deployments.json](deployments.json), and
every run with its transactions in [docs/progress.md](docs/progress.md).

| Contract | |
|---|---|
| Desk | [`CCNV5ONODZOHGRVEH3GNMIXJ7D3YFRMUAY4IBBLESMHKNIJJM2YA733W`](https://stellar.expert/explorer/testnet/contract/CCNV5ONODZOHGRVEH3GNMIXJ7D3YFRMUAY4IBBLESMHKNIJJM2YA733W) |
| Hub of Comet Club | [`CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP`](https://stellar.expert/explorer/testnet/contract/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP) |
| Hub of Comet Cup | [`CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK`](https://stellar.expert/explorer/testnet/contract/CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK) |
| Hub of Team Halley | [`CAM4O6LBMEU47LE2XQGS2TRJ5F3XMMLQ2H6NXBQWL7FIMYO6DTKMQKHV`](https://stellar.expert/explorer/testnet/contract/CAM4O6LBMEU47LE2XQGS2TRJ5F3XMMLQ2H6NXBQWL7FIMYO6DTKMQKHV) |

| What happened | Transaction |
|---|---|
| Comet Cup was opened | [`64cced65…`](https://stellar.expert/explorer/testnet/tx/64cced658192e6b7862f78e327e717e57b996268b24d2fc860d0af63715b3f0d) |
| Someone put 10 USDC in, by name | [`239164c9…`](https://stellar.expert/explorer/testnet/tx/239164c9abed5b6ba3d8c12cc553eec863ddc1beb8092d121f42e91c2f760b19) |
| Someone on Base put 1 USDC in, by name: burned there, in the pot 9 s later | [`0xc4578b78…`](https://sepolia.basescan.org/tx/0xc4578b7808475c66d380fa2ac259ce7997089c55e8a88db812817b13f1c9cfe8) → [`b1461457…`](https://stellar.expert/explorer/testnet/tx/b1461457f84499497eabe4af141ff93d065f4749be927c46105b8cd88220c87e) |
| One signature approved four prizes, and paid the one for now | [`7d66426a…`](https://stellar.expert/explorer/testnet/tx/7d66426aef7741b3494bea5561c5aac7603304d621c4a202584a1b9e5e422e36) |
| Comet Club paid a speaker on Base: sent from Stellar, received 8 s later | [`c7f7af5e…`](https://stellar.expert/explorer/testnet/tx/c7f7af5ebfca3b8da433982835df5df26ab7df36439021b3bb9e18081461de1d) → [`0x8e341225…`](https://sepolia.basescan.org/tx/0x8e341225beb82abcebe4157cea32fec7e63d241f6720a9cedf2606941c60a3ff) |
| A stranger tried to pay themself: refused, the owner had not signed | [`c7add009…`](https://stellar.expert/explorer/testnet/tx/c7add009bef969885fdd1d3e05a281ef55fd9cf69cb724aa7cdda5da5cf0a4b0) |
| A stranger tried to drain the vault below its floor: refused, 402 | [`beb724a5…`](https://stellar.expert/explorer/testnet/tx/beb724a5de2b1de3043a8b691f9f24644f9604ab734f16602ce552bbc613c67e) |
| A payout signed with a "stolen" owner key, stopped by the guardian | [`a95c9e27…`](https://stellar.expert/explorer/testnet/tx/a95c9e27b73919b3809cda741b3e28a51ecddcb341943e886828a005815522c5) → [`12d90585…`](https://stellar.expert/explorer/testnet/tx/12d905857efc2cd54d01b113326d2c0cd633d49cc81565e709de5a6900d0b9fa) |

`npm run verify` rebuilds every contract from this source and compares it with
the chain: the hub, the desk and the venue byte for byte, and each spoke's
code and constructor arguments. All 9 match.

## How to run

Node 22.12+. The first two need no key and no wallet, and install their own
dependencies.

```
git clone https://github.com/astrorehan/orrery && cd orrery
npm run challenge                          # a fresh account tries to rob the live treasury
cd web && npm install && npm run dev       # the site, on http://127.0.0.1:5180
```

`npm run challenge` sends real transactions and prints a link to each. In the
last recorded run the hub refused 19 of 19 attacks. The same account then made
one honest move to Base, which landed on time, 19 minutes later, and it
claimed the reward.

| What | Command | Needs |
|---|---|---|
| A treasury from the command line: open, put in, plan, pay | `npm run desk` lists them | |
| An AI agent obeys a poisoned memo; the hub refuses | `npm run injection` | |
| An MCP server for any agent | `npx tsx ts/cli.ts mcp` | |
| What the hub counts; the same against every chain's balances | `npm run state`, `npm run books` | |
| How long transfers took, and what was refused | `npm run stats` | |
| Check the signed approval, contributions, payment and Base mint of the example bill | `npm run stats -- --bill` | Public testnet services |
| Check that every contract on chain is this source | `npm run verify` | stellar CLI 30.0.1, Rust 1.100.1, Foundry |
| Keeper, relayer and mover in one process, with a console | `npm run console -- --agents` | `EVM_KEY_FILE` to relay to EVM chains |
| Carry one transaction's messages by hand, money put in from another network included | `npm run relay -- <tx>` | `EVM_KEY_FILE` for a message to a spoke |
| Pay into a spoke with a reference | `npm run invoice -- base 2 "January dues"` | `EVM_KEY_FILE` |
| Deploy a treasury with spokes and a venue | `npm run deploy -- --fresh arc base yield` | owner key, `EVM_KEY_FILE`, stellar CLI, Foundry |
| Drills on the live treasury | `npm run drill`, `npm run guardian`, `npm run venue -- payout 3` | the owner, or the guardian |

`EVM_KEY_FILE` names a file that holds an EVM private key with gas on the
spokes' chains. Every other account is a throwaway one, funded by friendbot
and kept in `.orrery/`, which git ignores. `ts/cli.ts` lists every command, and
[AGENTS.md](AGENTS.md) is the guide for agents: how to build, what a change
must keep, and how to move money and earn the reward.

This project's server runs the keeper, a relayer and a mover
([ops/orrery-agents.service](ops/orrery-agents.service)). None of them holds
power over any treasury. If they stop, nothing is lost: anyone can run them.

## Tests

| Suite | Command | |
|---|---|---|
| Hub | `cargo test -p orrery-hub` | 79 tests: every law at its exact edge, random worlds where relayers stall, reorder and forge, a 10,000-action soak |
| Desk | `cargo test -p orrery-desk` | 19, against the deployed hub's wasm |
| Mock venue | `cargo test -p orrery-venue-mock` | 3 |
| Spoke | `cd contracts/spoke && forge test` | 18, with a 1,000-run fuzz |
| Spoke on forks | `npm run fork-test` | 7 per chain, against Circle's real CCTP contracts (3 on Arc, whose native USDC a fork cannot move) |
| Agents and tools | `npm run typecheck && npm test` | 107 tests cover the laws and codes against Rust, messages, the relayer, MCP, the desk, the signed bill and wallet calls against viem |
| Site | `cd web && npm run lint && npm test` | 56 tests cover the laws, plans, bill splits, receipts, pasted lists, links and codes |
| Mutants | `cargo mutants` ([AGENTS.md](AGENTS.md)) | 292 of 301 caught; the other 9 change no answer ([docs/mutation.json](docs/mutation.json)) |

GitHub Actions runs all but the fork tests, the mutants and `npm run verify`
on every push. The random worlds check after every action that nothing leaves
except approved payouts, budgeted fees and promised rewards; that the hub never
counts more than exists; and that it decides exactly as the pure laws do.
[docs/decisions.md](docs/decisions.md) says what each kind of test found.

## What can go wrong

| Threat | Worst case | Why |
|---|---|---|
| The owner breaks a promise, or cancels a payout | The money goes elsewhere, in public | Orrery shows the plan and does not lock it. A notice gives people time to see a change |
| The owner's key is stolen | The treasury | With a notice and a guardian, each payout waits in public and the guardian stops it. Either key can replace the other after a delay |
| Someone gives under a false name | A misleading line in the list | A name is what the giver typed; the address and the amount are on chain. The owner can take a name off |
| A mover is hostile, or an AI agent is tricked | A lawful move that helps less | The three laws and a daily budget for fees. `npm run injection` shows it |
| A CCTP message is forged, replayed or sent to someone else | None | Only Circle's contracts deliver, each message once, and the hub checks sender and recipient |
| A route or the relayer stops | Delay | Money that is late stops counting, anyone may stop the route, and anyone may carry the message later |
| A payee cannot receive USDC yet | That payout waits | It stays in the plan, the page says why, and the keeper tries again |
| Circle's attester is compromised | Forged orders could send a spoke's money home, and nowhere else | A spoke can only send to its hub |
| A yield venue loses money | What is in it | Only the owner adds one. New money stops when its rate falls (414) |
| USDC is sent straight to the desk, or another token to any contract | That money | No contract here has a key that can take money out, for good or for ill |

## Real, mocked, not done

**Real, on testnet:** the hub, the desk, the spokes on Arc, Ethereum Sepolia,
OP Sepolia, Arbitrum Sepolia, Base Sepolia and Polygon Amoy, Circle's CCTP V2
contracts, attestation and Forwarding Service, and the OpenZeppelin smart
account, with an on-chain WebAuthn verifier, that owns Comet Club.

**Mocked:** the yield venue ([venue-mock](contracts/venue-mock/src/lib.rs))
pays a fixed 5% a year from a reserve we filled, because Blend's and
DeFindex's testnet deployments use a different USDC. Comet Club's passkey is a
software one, in a script, not on a phone. Its guardian key is on the same
server, so it shows the mechanism, not the separation. The groups, the bill
and the people in the examples are made up. Their transactions ran on testnet.

**Not done:**
- Mainnet, and an audit.
- Networks of its own or a venue for a treasury opened on the site. The
  contracts take both; the site has no page for them yet.
- Shared ownership in the site. The contract takes any Stellar account as the
  owner, a multisig or a smart account included.
- A real yield venue.

Stellar resets its testnet a few times a year; as of 22 December 2026 no date
is announced ([networks](https://developers.stellar.org/docs/networks)).
The [archive](web/public/archive) keeps the project's hubs and examples,
including the paid bill. A treasury you open relies on the events Stellar
RPC still serves, about seven days. Save the receipt while it is visible.

## Repository

```
contracts/hub/        the treasury (Rust, Soroban): laws.rs, ledger.rs, cctp.rs, lib.rs
contracts/desk/       opens treasuries, givers' names, lists of payouts (Rust, Soroban)
contracts/spoke/      a treasury's vault on another chain (Solidity, Foundry)
contracts/venue-mock/ the mock yield venue
web/                  the site (React, Vite)
ts/                   keeper, relayer, mover, MCP server, challenge, drills, deploy (TypeScript)
demo/                 the examples' payout lists, and the poisoned memo
chains/               one settings file per chain
docs/                 decisions.md, progress.md (every run, with transactions), mutation.json
```

## License

MIT. Third-party notices for the site are in
[web/public/third-party-notices.txt](web/public/third-party-notices.txt).
