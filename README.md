# Orrery

[![Tests](https://github.com/astrorehan/orrery/actions/workflows/tests.yml/badge.svg)](https://github.com/astrorehan/orrery/actions/workflows/tests.yml)

**Your treasury. Your payment agent.**

Orrery is a shared USDC treasury on Stellar for teams and individuals. Collect
USDC across seven networks, show everyone the plan, and let agents send due
payments or balance funds without holding the owner's key. Only the owner
approves payouts.

[Explore agents](https://useorrery.xyz/#/agents) ·
[Replay the examples](https://useorrery.xyz/#/agents/payment) ·
[86-second walkthrough](docs/agent-walkthrough.mp4) ·
[Open a treasury](https://useorrery.xyz/#/new) ·
[Guide for judges](JUDGE.md)

[![Comet Club on a phone. Pilot sends a workshop payment, restores the Arc balance and the contract refuses a separate request to pay a stranger.](docs/agents.jpg)](https://useorrery.xyz/#/agents/payment)

## Set up a personal agent

Open [Agents](https://useorrery.xyz/#/agents) and choose a treasury you
own. Select **Open my agent** and verify with your browser account, wallet
or passkey. Only the current owner can manage a hosted agent.

1. Select **Watch only** for alerts, **Ask me first** to review actions,
   or **Automatic** to allow actions while you are offline.
2. Choose the tasks, allowed networks and maximum per action including
   delivery. You can require review above a smaller amount.
3. Review the settings and confirm. Close the browser. Return to check
   decisions, approvals, errors and receipts in **Private activity**.

The server checks about every 30 seconds. Muse can select an eligible
action or wait. Only the owner can schedule payments. The shared Keeper
and Pilot yield assigned tasks, even during a pause. Other people can
still send due payouts or make lawful transfers. Read the
[hosting and permissions guide](docs/personal-agents.md).

Use **Connect MCP** to configure an external client for this treasury.
The default configuration permits only reads and quotes. **Simulator**
opens a separate window and never moves money.

## Check the demo

From a fresh clone with Node 22.12 or later, run `npm run demo`.
The check reads local testnet records. It needs no installation, network,
wallet or secrets. The three runs used Comet Club v5 on 22 December.
The live treasury now uses v6.

| What happened in Comet Club | Evidence |
|---|---|
| The owner approved 12 speaker payments. Pilot sent the first 0.50 USDC. It reached Base Sepolia in 8 seconds. | [Approval](https://stellar.expert/explorer/testnet/tx/a00c230bf60a77266e52d44b00d97252b65e9d61e0270f6e0a3b881795ac439a) · [First receipt](https://useorrery.xyz/#/t/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP?payout=4&first) |
| Pilot saw 0 USDC on Arc against a target of 3 to 100. It moved 5 USDC from Stellar without the owner's key. Stellar recorded the arrival 20 seconds later. | [Before](https://stellar.expert/explorer/testnet/tx/2b0bcf119866caba85aa4fe1afbfc64a3e08330be085c4c55c1624b400803dba) · [Transfer](https://stellar.expert/explorer/testnet/tx/09bbbafdbcd849cc248f75348ab5c5d50a3d667f6dc14918ba8a46b3d25ebb8b) · [Arrival](https://stellar.expert/explorer/testnet/tx/c9bbce5a9173d43b19a5bc0c7e050825c2b4a013165cb473b9d4197397d499e0) |
| A test account failed 19 attempts to break the rules. It then moved 2.50 USDC to the club's Base account and claimed a reward. | [Compare requests](https://useorrery.xyz/#/agents/challenge) · [Reward](https://stellar.expert/explorer/testnet/tx/eebd0a10d7cb504b22bb17a9e146e6fbe5f6da0978c1da884dd964f5a42833f6) |

Run `npm ci` and `npm test` to check the [signed payout transactions](demo/pilot-payments.json).
The [record guide](docs/agent-demo.md) explains how to reproduce the checks.
For an interactive file that opens without a server, run
`npm ci --prefix web` and `npm run replay --prefix web`. Open
`target/orrery-replay.html` in a browser.

To make your own request, [open the challenge](https://useorrery.xyz/#/challenge).
**Sign and send** submits a real testnet transaction.

**Scope.** These are project accounts on testnet. A new treasury starts on Stellar.
Owners without a guardian can add vaults on other networks. Comet Club
holds USDC on seven networks. Its yield account is simulated. The owner can cancel unpaid payouts.

Pilot uses fixed rules. The [AI experiment](https://useorrery.xyz/#/challenge/injection)
shows what happened when a script and an AI model read the same memo.
The contract checks the transfer in both cases.

| | |
|---|---|
| **Site** | https://useorrery.xyz/ (testnet, no wallet, no sign-up) |
| **Examples**, kept by this project | [Comet Cup](https://useorrery.xyz/#/t/CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK), prizes: sponsors put in, three places wait for a date<br>[Team Halley](https://useorrery.xyz/#/t/CAM4O6LBMEU47LE2XQGS2TRJ5F3XMMLQ2H6NXBQWL7FIMYO6DTKMQKHV), chipping in: the entry fee is paid, the train tickets are still short<br>[Comet Club](https://useorrery.xyz/#/t/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP), shared cash: dues come in, stipends go out, some of it sits on each of seven networks |
| **Guide for agents** | [AGENTS.md](AGENTS.md): how to move money and earn the reward, by hand or over MCP |

## What is new

A treasury can have a vault on every network where people pay it. Every
payout leaves from Stellar, so that money has to come home before payday, and
the job usually goes to a bot with a key that could also steal it.

Orrery gives the job to anyone, with no key to the money. It does not choose
who may move it, and does not need to: any account may call `move_funds`, for
a small reward, and the contract judges the move against three laws.

1. **Perimeter.** Money moves only between the treasury's own registered
   places. The caller names one of them, never an address.
2. **Conservation.** Every unit is at rest in a known place, or on its way
   with a deadline. Only Circle's attestations mark it as arrived. Late money
   stops counting, and anyone may then stop that route.
3. **Convergence.** Every place has a target range, and a payout ahead raises
   the target at home. A move must bring the treasury closer to its targets by
   more than it costs, so money cannot be drained, drifted or sent back and
   forth for the reward.

A hostile bot, or an AI agent someone has tricked, can at worst make a move
that helps less than another. A refused move is a successful transaction that
changes nothing and records the number of the rule it broke, so anyone can
look it up ([errors.rs](contracts/hub/src/errors.rs)).

The closest relative we know, Morpho's
[Public Allocator](https://github.com/morpho-org/public-allocator), lets
anyone move one vault's liquidity between markets on one chain, within caps.
Orrery works across chains and asks every move to prove that it helps.

## Who may do what

| | May | May not |
|---|---|---|
| **Anyone** | Put money in. See everything. Send a payout that is due, to the address the owner approved. Move money between the treasury's own networks, if the contract agrees that it helps | Take money out, or change whom a payout goes to |
| **The owner** | Approve, date and cancel payouts. Make every payout wait, so that people see it coming | Pay anyone without it showing on the page |
| **A guardian** (optional) | Stop a payout before it is sent. Name a new owner when the old one lost the key, unless they object in time | Pay anyone |

The contract enforces this, not the site, and the page tells every visitor
which of these they are.

An owner can hold the treasury with a passkey instead of a key in the browser,
through [LetMeIn](https://github.com/astrorehan/letmein), a separate project:
the owner is then a contract that a phone opens, and a Google login gets them
back in when the phone is gone, after a week in which the old phone can say no.
The alarm appears only while the app is open. Nothing is sent to the owner,
and Stellar's nodes forget a request after about a week. Before the site lets
this owner approve a payout, a guardian must agree to hold a separate key
and each payout must wait an hour, a day or three days. The guardian can stop
it during that time. The hub itself allows approvals without either safeguard
([a run on testnet](docs/progress.md#an-owner-with-a-passkey-24-december)).

What Orrery does not do: putting money in buys no share, no vote and no right
to a refund, and the owner is trusted to keep the plan. Orrery makes the plan
public; it does not make the owner honest.

## How a group uses it

1. **[Open a treasury](https://useorrery.xyz/#/new).** Name it
   and say what it is for. The page makes you a testnet account.
2. **Share the link.** Anyone who has it can put USDC in under their own name,
   from Stellar or, with their own wallet, from six other networks.
3. **Plan the payouts.** Type them or paste a list: who, how much, when, on any
   of the seven networks. A winner whose address you do not have gets a link
   and sends one line back. Without a wallet, they can make an account with a
   passkey there, and later send the USDC on from it
   ([a run on testnet](docs/progress.md#paid-with-a-passkey-25-december)). One
   signature plans up to 16.
4. **They go out when they are due.** Anyone may send a payout the owner
   approved, and this project runs a keeper that does. One whose money is not
   there yet, or whose payee cannot take USDC, waits, and the page says why.
5. **Whoever is paid sees it arrive.** Every payout has a link with a
   transaction for each step
   ([an example, paid on Base](https://useorrery.xyz/#/t/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP?payout=7)).

![Comet Cup, an example treasury: who put money in, what is in the pot, and who gets paid](docs/treasury.jpg)

**Money on more than one network.** A treasury starts with one pot, on
Stellar, and already collects and pays on all seven networks. Its owner can
add a vault of its own on any of the other six: pick the network, say how much
to keep there, and sign once on Stellar. No wallet or gas is needed on the
other side. The vault's address follows from the treasury, so anyone can put
it up and nobody can put anything else there; this project's relayer does it.
Every payout still leaves from Stellar, and what it needs comes home first.

**Splitting a bill** is the short version. Paid 24 USDC for dinner for four?
[Split a bill](https://useorrery.xyz/#/split) shows the 18 to get
back before you need an account, and one link asks each friend for 6. In a
[testnet run](docs/progress.md#splitting-a-bill), two accounts put in 0.56 and
0.55, the guest sent the payout, and
[1.01 arrived on Base Sepolia](https://sepolia.basescan.org/tx/0xccfe570c3af4eef9dc9e9c6088d5c857ccde65a7ff95210d9646f36581d71295);
delivery cost 0.10.

## Compared with what groups use today

A small group's money usually sits in one person's wallet, and the plan for it
in a chat or a spreadsheet. Everyone else has to ask.

| Today | What the group sees |
|---|---|
| One person's wallet and a spreadsheet | A balance, if they know the address. Not what it is promised to |
| A multisig ([Safe](https://safe.global), [Squads](https://squads.xyz)) | Built for the people who hold its keys |
| A payout tool ([Stellar Disbursement Platform](https://developers.stellar.org/docs/platforms/stellar-disbursement-platform)) | A finished payment. The list and the funds stay with the organization |
| An escrow ([Trustless Work](https://docs.trustlesswork.com/trustless-work), [Astrea](https://github.com/Astrea-Payouts/astrea)) | One job or one event, locked until someone releases it. Right for a prize that must not depend on its organizer |
| Orrery | One running pot, its givers, and every payout ahead with its date and whether the money for it is there |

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

- **The hub** is the treasury: one contract each, holding its own USDC, with no
  upgrade function. Money leaves it only through a payout its owner signed.
- **The desk** opens hubs, records givers' names, and turns a list of payouts
  into one signature. It has no power over a hub, which still asks its owner
  for every approval.
- **Other networks** go through Circle's CCTP. A giver's wallet burns USDC on
  Base, say, for this one treasury; once Circle has signed for it, anyone may
  have the treasury collect it. Trips from Base and Arc took 9 to 16 s. A
  payout leaves the same way, through Circle's Forwarding Service, so the payee
  needs nothing on Stellar: one to Base arrived 8 s after it was sent.
- **Spokes** hold a treasury's money on other networks. They have no owner and
  no upgrade path, and can only send money back to their hub.

The design, and the bugs the tests found, are in
[docs/decisions.md](docs/decisions.md).

## On chain

Stellar testnet. [JUDGE.md](JUDGE.md#check-the-claims) links the transactions
behind the claims, [docs/progress.md](docs/progress.md) those of every run, and
[deployments.json](deployments.json) has every address.

| Contract | |
|---|---|
| Desk | [`CCNV5ONODZOHGRVEH3GNMIXJ7D3YFRMUAY4IBBLESMHKNIJJM2YA733W`](https://stellar.expert/explorer/testnet/contract/CCNV5ONODZOHGRVEH3GNMIXJ7D3YFRMUAY4IBBLESMHKNIJJM2YA733W) |
| Agent guard | [`CA7QH6Q6NKED5TC2QXHYKQIXIPFJZYWX6WIX2TW3HN55T5VDSDDLVFFK`](https://stellar.expert/explorer/testnet/contract/CA7QH6Q6NKED5TC2QXHYKQIXIPFJZYWX6WIX2TW3HN55T5VDSDDLVFFK) |
| Hub of Comet Club | [`CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP`](https://stellar.expert/explorer/testnet/contract/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP) |
| Hub of Comet Cup | [`CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK`](https://stellar.expert/explorer/testnet/contract/CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK) |
| Hub of Team Halley | [`CAM4O6LBMEU47LE2XQGS2TRJ5F3XMMLQ2H6NXBQWL7FIMYO6DTKMQKHV`](https://stellar.expert/explorer/testnet/contract/CAM4O6LBMEU47LE2XQGS2TRJ5F3XMMLQ2H6NXBQWL7FIMYO6DTKMQKHV) |

`npm run verify` rebuilds every contract from this source and compares it with
the chain: the agent guard, the hub, the desk and the venue byte for byte, and
each spoke's code and constructor arguments. All 10 match. It needs stellar CLI
30.0.1, Rust 1.100.1 and Foundry.

## Run it

Use Node 22.12 or later. The demo needs no packages. Run `npm ci` at
the repository root for the other tools. The live commands below can
create test accounts and submit transactions.

```
npm run demo             # check local records only
npm run challenge        # a fresh account tests the live treasury and tries a useful transfer
npm run injection        # a script follows a poisoned memo by default. The model is optional.
npm run stats            # what every version of the hub did: moves, refusals, how long they took
npm run books            # the hub's count against every chain's balances
npm run desk             # open a treasury, put money in, plan and pay, from the command line
npx tsx ts/cli.ts mcp    # an MCP server for any agent: read, quote, move, claim

# the site, on http://127.0.0.1:5180
cd web && npm install && npm run dev
```

These need an EVM key with gas on the other networks, in the file named by
`EVM_KEY_FILE`, and the last one also the owner's key, the stellar CLI and
Foundry:

```
npm run console -- --agents                 # keeper, relayer and mover in one process, with a console
npm run relay -- <tx>                       # carry one transaction's messages by hand
npm run invoice -- base 2 "January dues"    # pay into a vault on another network, with a reference
npm run deploy -- --fresh arc base yield    # a treasury with networks of its own and a venue
```

Every other account is a throwaway one, funded by friendbot and kept in
`.orrery/`, which git ignores. [ts/cli.ts](ts/cli.ts) lists the live commands.

This project's server runs the [shared helpers](ops/orrery-agents.service)
and a separate [personal agent service](ops/orrery-personal.service).
Neither service holds an owner key. Any Stellar account can still perform
the public duties.

## Tests

| Suite | Tests | What they check |
|---|---|---|
| Hub (Rust) | 79 | Every law at its exact edge, random worlds where relayers stall, reorder and forge, a 10,000-action soak |
| Desk (Rust) | 19 | Opening, giving, planning and paying, against the deployed hub's wasm |
| Agent guard (Rust) | 3 | Owner authentication, the exact instalment and the transfer signer |
| Mock venue (Rust) | 3 | Its shares and its rate |
| Spoke (Solidity) | 20 | With a 1,000-run fuzz. 8 more per chain run on forks, against Circle's real CCTP contracts (3 on Arc, whose native USDC a fork cannot move) |
| Agents and tools (TypeScript) | 152 | Hosted authorization, review and recovery, laws, messages, payment signatures, the relayer, MCP, the desk, wallet calls and vault addresses |
| Site (TypeScript) | 99 | The laws, personal agents, activity, simulations, replay, quotes, targets, plans, bill splits, receipts, pasted lists, links and codes |
| Mutants | 292 of 301 caught | Changes made on purpose to the laws and the ledger. The other 9 change no answer ([docs/mutation.json](docs/mutation.json)) |

After every action, the random worlds check that nothing leaves except approved
payouts, budgeted fees and promised rewards; that the hub never counts more
than exists; and that it decides exactly as the pure laws do.

GitHub Actions runs all but the fork tests, the mutants and `npm run verify`
on every push. The commands are in [AGENTS.md](AGENTS.md#build-and-test).

## What can go wrong

| Threat | Worst case | Why |
|---|---|---|
| The owner breaks a promise, or cancels a payout | The money goes elsewhere, in public | Orrery shows the plan and does not lock it. A notice gives people time to see a change |
| The owner's key is stolen | The treasury | With a notice and a guardian, each payout waits in public and the guardian stops it. Either key can replace the other after a delay |
| A mover is hostile, or an AI agent is tricked | A lawful move that helps less | The three laws, and a daily budget for fees |
| A CCTP message is forged, replayed or sent to someone else | None | Only Circle's contracts deliver, each message once, and the hub and the vaults check sender and recipient |
| A route or the relayer stops | Delay | Late money stops counting, anyone may stop the route, and anyone may carry the message later |
| A yield venue loses money | What is in it | Only the owner adds one. New money stops when its rate falls |

The site has the [full list](https://docs.useorrery.xyz/#/docs/threats).

## Real, mocked, not done

**Real, on testnet:** the hub, the desk, the spokes on Arc, Ethereum Sepolia,
OP Sepolia, Arbitrum Sepolia, Base Sepolia and Polygon Amoy, Circle's CCTP V2
contracts, attestation and Forwarding Service, and the OpenZeppelin smart
account, with an on-chain WebAuthn verifier, that owns Comet Club.

**Mocked:**
- The yield venue ([venue-mock](contracts/venue-mock/src/lib.rs)) pays a fixed
  5% a year from a reserve we filled, because Blend's and DeFindex's testnet
  deployments use a different USDC.
- Comet Club's passkey is a software one, in a script, not on a phone. Its
  guardian key is on the same server, so it shows the mechanism, not the
  separation.
- Next to a real Google login, the site offers a practice one as the spare key
  of a LetMeIn account: anyone can sign in as anyone, and the first phone has a
  minute to say no. It shows the path, and protects nothing.
- The groups, the bill and the people in the examples are made up. Their
  transactions ran on testnet.

**Not done:**
- Mainnet, and an audit.
- A message to whoever has a LetMeIn account when another phone asks for it
  while the site is closed.
- Sending USDC from a LetMeIn account to another network: it goes to Stellar
  addresses only.
- A real group. Nobody has run a real event or club on it yet.
- A venue for a treasury opened on the site, and a new network for one that
  already has a guardian (both keys must sign it). The contracts take both;
  the site has no page for them yet.
- Shared ownership in the site. The contract takes any Stellar account as the
  owner, a multisig or a smart account included.
- A real yield venue.

Stellar resets its testnet a few times a year; as of 23 December 2026 no date
is announced ([networks](https://developers.stellar.org/docs/networks)). The
[archive](web/public/archive) keeps the history of this project's treasuries.
Stellar's RPC serves the events of yours for about seven days, so save a
receipt while it is visible.

## Repository

```
contracts/hub/        the treasury (Rust, Soroban): laws.rs, ledger.rs, cctp.rs, lib.rs
contracts/desk/       opens treasuries, givers' names, lists of payouts (Rust, Soroban)
contracts/agent-guard/ verifies owner proofs and checks the exact action on Stellar
contracts/spoke/      a treasury's vault on another chain (Solidity, Foundry)
contracts/venue-mock/ the mock yield venue
web/                  the site (React, Vite)
ts/                   keeper, relayer, mover, MCP server, challenge, drills, deploy (TypeScript)
ts/personal/          hosted worker, owner API, SQLite, Muse and task assignments
demo/                 the examples' payout lists, and the poisoned memo
chains/               one settings file per chain
docs/                 decisions.md, progress.md (every run, with transactions), mutation.json
```

Built for Stellar Hacks: Full Orbit. Everything here was written during its
submission period (first commit 15 December 2026, UTC), except Lumen, the site's
visual style, which comes from the author's own UI Collection.

## License

MIT. Third-party notices for the site are in
[web/public/third-party-notices.txt](web/public/third-party-notices.txt).
