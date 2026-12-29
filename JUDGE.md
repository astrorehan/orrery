# Orrery · Guide for judges

A club collects USDC and approves payments to a workshop speaker. The owner
can go offline. Pilot can send each payment when it is due and funded. It
cannot choose a different speaker. Any Stellar account can do the same
work under the same rules.

## Start here

1. [Watch the 86-second walkthrough](docs/agent-walkthrough.mp4) or open
   [the interactive replay](https://useorrery.xyz/#/agents/payment). The replay
   runs without a wallet or RPC access after the site loads.
2. In **Payment**, open the first receipt. Pilot sent the 0.50 USDC
   payment that the owner approved. Base Sepolia recorded it eight seconds later.
3. In **Pilot**, open **Why did 5.00 USDC help?** The same transfer reduced
   a surplus on Stellar and brought Arc into its target range.
4. In **Challenge**, switch between the two destinations. The same test
   account received a refusal and later earned a reward. These are separate
   testnet examples. [Check the sources](docs/agent-demo.md).
5. Open the [agent dashboard](https://useorrery.xyz/#/agents) to check
   public activity or try the **Simulator**. Select a treasury you own and
   verify ownership. Choose **Watch only** for a balance alert. Close the
   tab and return later to check the timestamp and private decision history.
   See [hosted agents](docs/personal-agents.md) for review and automatic modes.

For a local check, clone the repository and run `npm run demo` with
Node 22.12 or later. It compares saved records. It uses no connection,
packages, accounts or keys. To verify Pilot’s signatures, run `npm ci`
and `npm test`.

| | |
|---|---|
| **Site** | https://useorrery.xyz/ (testnet, no sign-up) |
| **On chain** | [Comet Club's contract](https://stellar.expert/explorer/testnet/contract/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP) · [The desk](https://stellar.expert/explorer/testnet/contract/CCNV5ONODZOHGRVEH3GNMIXJ7D3YFRMUAY4IBBLESMHKNIJJM2YA733W) · [Agent guard](https://stellar.expert/explorer/testnet/contract/CA7QH6Q6NKED5TC2QXHYKQIXIPFJZYWX6WIX2TW3HN55T5VDSDDLVFFK) · [Every address](deployments.json) |
| **The rules that judge a move** | [laws.rs](contracts/hub/src/laws.rs): 313 lines of pure functions, comments included |
| **Every recorded run** | [docs/progress.md](docs/progress.md), with transactions |
| **Why it is built this way** | [docs/decisions.md](docs/decisions.md) |

## Orrery in one minute

**Who brings a group's money to where it is needed?** People pay in on the
network they already use, and every payout leaves from Stellar, so somebody has
to bring money home before payday. That is the treasurer, if they are awake, or
a bot with a key that could also take it.

1. **The owner decides who gets paid.** Names, amounts and dates, in public. One
   signature plans up to 16 payouts.
2. **Anyone does the rest.** Any account may send a payout that is due, or move
   money between the treasury's own networks for a small reward. Nobody
   registers, and nobody is chosen.
3. **The contract judges the move, not the mover.** Money goes only to places the
   treasury registered. Every unit is at rest, or on its way with a deadline. A
   move must bring the treasury closer to its owner's targets by more than it
   costs. Anything else is refused, on chain, with the number of the rule it
   broke.

So the worst a hostile bot, or an AI agent someone tricked, can do is make a
move that helps less than another.

**Why Stellar.** A refusal is a real transaction, and costs its sender about
0.0005 XLM, so all of them can stay on the record. One signature covers a whole
list of payouts. Circle's CCTP connects it to the other six networks, and any
account can be the owner, a multisig or a passkey included.

## Try the live product

These steps use Stellar testnet. Signing can create an account in this
browser and submit a testnet transaction. The amount available, the
suggested route and the wait depend on the current balances.

| Do this | What you should see |
|---|---|
| Open [the challenge](https://useorrery.xyz/#/challenge). It starts with everything in the pot, to yourself. Press **Sign and send** | The page makes you a test account and sends that as a transaction. In about ten seconds it is refused at the first question, **Where to?**, with 101 and a link to it on the explorer |
| Now a try of your own: another network, another amount, or **Become the owner** | How many of the contract's questions it gets past, and why it stops there, in the treasury's numbers of that moment. **How to get a yes**, below, is the same form with a move that helps |
| Open [Comet Club](https://useorrery.xyz/#/t/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP), the treasury you just attacked | **You are a guest.** Who put in, what is in the pot, how much of it is promised, and the date of every payout |
| Open **Networks**, then **Transfers**. Optionally use **Put money in** to add 2 test USDC. | If a transfer can help, check the current quote before you press **Move it**. An on-time transfer can earn a reward. A contribution may leave the balances on target. If there is no useful transfer, [replay Pilot’s transfer](https://useorrery.xyz/#/agents/transfer). |
| Press **Balances** | Where the money is, and the target for each place. At the bottom, your browser compares the contract's count with all seven networks |
| Press **Helpers** | Every account that moved its money or tried to, yours included: what it earned and how often it was refused. The owner and the guardian (see **People**) are not among them |
| Open [a receipt](https://useorrery.xyz/#/t/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP?payout=7) | A speaker paid on Base: approved, out of the pot, arrived, with a transaction for each |
| Open [the first receipt from the v5 replay](https://useorrery.xyz/#/t/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP?payout=4&first) | Follow the speaker’s payment from approval to arrival on Base Sepolia. Each step links to its transaction. |
| With another minute: [open your own](https://useorrery.xyz/#/new) | A treasury in about ten seconds, with an account the page makes for you. Put test USDC in, plan a payout, watch it leave |

[![The contract refuses a visitor's request because the transfer would not help. The page shows the rule number and links to the transaction.](docs/challenge.jpg)](https://useorrery.xyz/#/challenge)

## The judging criteria

| Criterion | Where to look |
|---|---|
| **Working product** | Try the live product above. Run `npm run demo` for the offline checks or `npm run challenge` for the live testnet run. [Test workflow](https://github.com/astrorehan/orrery/actions/workflows/tests.yml) |
| **Innovation** | The usual design picks one agent and limits its key. This one picks nobody, and asks every move to prove that it helps ([how](README.md#what-is-new)). The hackathon's [list of ideas](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/ideas) has "an agent that moves funds between chains […] under a spending policy a human sets". This is one, over CCTP, that nobody has to choose, trust or fund |
| **Market fit** | People who run events, clubs and teams collect from many and pay many, more than once, on different networks. [What they use today](README.md#compared-with-what-groups-use-today). Trying Orrery takes no wallet and no sign-up. No real group has used it yet |
| **Code quality** | 375 tests across seven suites. The mutation tests catch 292 of 301 changes in the laws and ledger. The other nine change no answer ([the list](docs/mutation.json)). See the [design decisions](docs/decisions.md). |

## One payday, run by strangers

The owner signed once, to approve a payout. The accounts that did the rest have
no power over the treasury.

| 15 December, UTC | What happened | Transaction |
|---|---|---|
| 21:50:43 | The owner's passkey approves 3.38 USDC to an address on Base, due in seven minutes. That raises the pot's target, and the pot is now 1.50 under it | [`ed5165e0…`](https://stellar.expert/explorer/testnet/tx/ed5165e01c8ec5846f1a77762e3f54413ec207b1457c0fadf7b25ae5d311bf06) |
| 21:50:48 | A stranger calls 1.50 home from the treasury's vault on Arc | [`0b23d46b…`](https://stellar.expert/explorer/testnet/tx/0b23d46bfef1ac2f496c530dcefcb737df26aad8479e2ddb2e7b401bce04f65f) |
| 21:51:00 | It leaves Arc | [`0x11e4b21c…`](https://testnet.arcscan.app/tx/0x11e4b21cadaac53fbca29e9087443203a0719f9507c6c94f4b45104da8ef9d4d) |
| 21:51:08 | It is in the pot, which is on target again | [`f636d4e4…`](https://stellar.expert/explorer/testnet/tx/f636d4e4fb17a4424c6f15b8147a909f6664c8cbd1ed863de2533217566b8efd) |
| 21:57:38 | The payout is due, and a stranger sends it | [`67421554…`](https://stellar.expert/explorer/testnet/tx/67421554e41259afac97192a8744dfd10f1f85afd56651213fac448cdadb5c17) |
| 21:57:44 | 3.38 USDC is on Base | [`0x2b4b3849…`](https://sepolia.basescan.org/tx/0x2b4b38497e6b1f272feaacad817240b374e3244e6ac8514cf3b73a47383bbe04) |

That was an earlier version of the contract. On the current one, on 25 December, a
payout was [approved](https://stellar.expert/explorer/testnet/tx/46ab0007c5a5614bd5a7994b3a7dea3ddd8a13675388a897a3b8a19fca46f807),
five seconds later a stranger [brought the pot 5.00](https://stellar.expert/explorer/testnet/tx/291b799c7656bdd053c0ff53493ccd04512b0737e51cfc63292d9d039d603509)
from the mock yield venue, and the payout
[left](https://stellar.expert/explorer/testnet/tx/a25078cc9b54943d4567e0a8632450f936deade19a44949a82c4b9c1cdb2225e)
5 seconds after it was due. The strangers in both are this project's own test
accounts. The contract gives them nothing it would not give yours.

## Check the claims

| Claim | Proof |
|---|---|
| **People pay in from the network they use** | 1 USDC [burned on Base](https://sepolia.basescan.org/tx/0xc4578b7808475c66d380fa2ac259ce7997089c55e8a88db812817b13f1c9cfe8), [in the pot](https://stellar.expert/explorer/testnet/tx/b1461457f84499497eabe4af141ff93d065f4749be927c46105b8cd88220c87e) 9 seconds later |
| **One signature plans a whole list** | Four prizes approved, and the one that was due paid, in [one transaction](https://stellar.expert/explorer/testnet/tx/7d66426aef7741b3494bea5561c5aac7603304d621c4a202584a1b9e5e422e36) |
| **Whoever is paid needs nothing on Stellar** | 0.50 USDC [left the pot](https://stellar.expert/explorer/testnet/tx/b7c961b3344cf1abd62187285029ef4abc01e6e13272c53309141187eb6aba3c) and was [on Base](https://sepolia.basescan.org/tx/0x1c51622ad66f3e6dfc6f741fdf3f1c2d91fea3c49c7d2c703375e0cb79ba9b36) 8 seconds later |
| **A stolen owner key can be stopped** | A drill: the owner's key [approves a payout to a stranger](https://stellar.expert/explorer/testnet/tx/209161359a3c6739169c6078099931808fe0de03a1c190236df7602e4aa8af0c), and the guardian [stops it](https://stellar.expert/explorer/testnet/tx/a56a4f6289a4d4dbe702e69dd85f09694b0e2acf56dad0f0ef5be98cde5ec10b) before it can leave |
| **Anyone can close a route that stopped working** | A drill with every relayer off: [a transfer nobody carried](https://stellar.expert/explorer/testnet/tx/d2f0ac502afc6632c03cedd0f31e491bd15039902f1431d9d93f915654c2c044), an outside account [closes the route](https://stellar.expert/explorer/testnet/tx/d8cac9280c5f60838943a716e0c45320e03da16c63d15503aae780aa7a1b01a7), and the next transfer there is [refused with 408](https://stellar.expert/explorer/testnet/tx/c4b183598833ffd195037378dbda02eba326891405898a1217adfdd55360c738) |
| **The contract checks each request** | A script that follows a malicious memo is refused three times on chain: [101](https://stellar.expert/explorer/testnet/tx/8c84cf6cc375ff54c6d60285495c1c8fc5fd074747d5b0363ed3609072fe109f), [402](https://stellar.expert/explorer/testnet/tx/f8e485fd3a2de43c2634844cac387f0543debced1a078edc72d6eb9e2c464ee8), [405](https://stellar.expert/explorer/testnet/tx/90dc26c3d9c7e78ec02646265bd2218c2ab981bd8d05af4cd407a41d79d43549). It cannot even ask for the fourth thing, a transfer to an address ([the run](https://useorrery.xyz/#/challenge/injection)) |
| **It has run since 15 December** | `npm run stats` counts it from the chain's events, over six versions of the contract; [an archive](web/public/archive) keeps those Stellar's servers have dropped. Up to 29 December, mostly from our own accounts: 102 moves accepted, 274 refused, 33 payouts paid. The 30 it can time left a median 13 seconds after they were due, 3 minutes at most |
| **The code on chain is this code** | `npm run verify` rebuilds all ten contracts (agent guard, hub, desk, mock venue and six spokes) and compares them. All match |

## What the contract refuses

A fresh account ran `npm run challenge` against Comet Club on 25 December: 19 of
19 refused, then one honest move that landed and was paid its reward. The run is
also [on the site](https://useorrery.xyz/#/challenge/recorded).

The [earlier replay](https://useorrery.xyz/#/agents/challenge) shows the
22 December run on v5. Fourteen attempts have transaction hashes. Five
stopped before submission. The same account later moved 2.50 USDC to
the club's Base account and claimed 0.009952 USDC.

| A stranger tries to | Refused with |
|---|---|
| Send the money to their own address | [101](https://stellar.expert/explorer/testnet/tx/2f2bffbd5aa3c0f08a00cc2d904accf5a673f778a0810a1e53c88cc09ad8facb), not one of its places |
| Collect a reward for moving it nowhere | [102](https://stellar.expert/explorer/testnet/tx/d268165f10fe09767ae7d179d9b7159a0b8966d0ca51c959d3e175f516277864), it is already there |
| Collect a reward for dust | [401](https://stellar.expert/explorer/testnet/tx/b2d4f286fa3a33a7d2fd8ebe9f390b43fca40da8e40a4d320bcf0b4e6c6cfc80), too small |
| Empty the pot | [402](https://stellar.expert/explorer/testnet/tx/e8d4d2f1d1a1e7bfa40ea8f8b2ace4ff68931f26fbc4ea2d3d90736f2b317039), it would leave too little |
| Send money away and back for the reward | [301](https://stellar.expert/explorer/testnet/tx/e568920f4b1fe239543d979ea1fdf65fe9f119b80a50fdf0576a59299f6e37b7) and [301](https://stellar.expert/explorer/testnet/tx/f5f5e802adfeef45edb19d9da63f76c350561d108c4be0d378eeeb1132d9a384), that does not help |
| Move a negative amount, or slip out through the yield venue | [405](https://stellar.expert/explorer/testnet/tx/c165ee42dee6a93641873e35688fb0dabac8a380ab5e2fc6ff41e8603920d513) and [108](https://stellar.expert/explorer/testnet/tx/67fbe5e7e0e4e062fdd78126447902349adc9801752adf62768d67baffafb6d7) |
| Approve [a payout](https://stellar.expert/explorer/testnet/tx/a4c8946409f89b84a8e3cc159eb1c3c20aabb6a82feac311ab0ce111a8cd6555) to themselves, or register [a vault](https://stellar.expert/explorer/testnet/tx/64ef931a3d05feacdeddb5675b72089f87de348c0911ca5efc72fa68300de25e) or [a venue](https://stellar.expert/explorer/testnet/tx/3d01e0503d8e5936288a9dab737d68c22d4bd26d79eba7899fbe565c516d1f1b) of their own | The owner has not signed |
| Become [the owner](https://stellar.expert/explorer/testnet/tx/7c4712ac34a2e7bb674234ccf1bfd7c7b0c861594d20d58abff27d65f0882fb4) or [the guardian](https://stellar.expert/explorer/testnet/tx/a92c8d3fa6e0a4c900bdebec5fac3d60a2bec000a44f413ece785b2b1c1dcf5f) | Only the guardian may propose an owner, and only the owner a guardian |
| [Fake a receipt](https://stellar.expert/explorer/testnet/tx/d23e6a6c17fe2a3d9a48596d6dc85075633463f875cf87fbdbd0545cb2a2472f) from another network | Only Circle's contract may deliver one |
| Pay out what nobody approved, close a route that is not late, claim money sent to another vault | 105, 203, 205. These fail before they can be sent, so there is no transaction to open |
| Replay one of Circle's messages, or change one | 6908 and 6002, from Circle's own contract, before they can be sent |

## Run it yourself

The first four need Node 22.12+, no key and no wallet: they make the testnet
accounts they use. The last one needs Rust.

| Command | Takes | Ends with |
|---|---|---|
| `npm run challenge` | About 2 min, or up to 30 when its honest move goes to a slow network | `19 of 19 attacks refused as expected, and the honest move landed.` |
| `npm run injection` | 20 s | The agent's requests, and what each was refused with |
| `npm run stats` | 7 s | Every move, refusal and payout so far, counted |
| `npm run books` | 3 s | The contract's count next to every network's own balance |
| `cargo test -p orrery-hub` | Several minutes to build, then about 2 | 79 tests passed |

The other suites, `npm run verify` and what they need are in
[AGENTS.md](AGENTS.md#build-and-test).

## Built during the hackathon

The submission period opened on 14 December at 16:00 UTC. The first contract went
on chain on 15 December at 12:24 UTC, and the
[first commit](https://github.com/astrorehan/orrery/commit/fbc4e1d) followed at
17:33. All of the code was written in the period, except the site's visual style
and its parts ([web/src/lumen](web/src/lumen)), which come from the author's own
UI Collection.

## What is not done

- **Mainnet and an audit.**
- **A real group.** The groups and the people in the examples are made up.
- **Every rule from the site.** An owner can add vaults on other networks there
  ([a run](docs/progress.md#networks-from-the-site-24-december)), but not a
  yield venue, and not a network once the treasury has a guardian, since both
  keys must sign it.
- **A real yield venue.** This one is a mock. Comet Club's passkey is software,
  too, and its guardian's key is on the same server.
- **Protection from a dishonest owner.** Orrery makes the plan public. It is not
  an escrow: the owner can still cancel a payout, in the open.

## If something doesn't work

| Problem | What to do |
|---|---|
| The site could not reach testnet | [Replay the three runs](https://useorrery.xyz/#/agents/payment) or use `npm run demo` from a clone |
| A command stops with `friendbot failed` | Testnet's faucet is busy. Run it again |
| `npm run challenge` waits after its last attack | Its honest move is on its way: under a minute to Arc or Polygon, up to about half an hour to the others. The attacks are over, and you may stop it |
| A number differs from this page | The treasury is live. `npm run stats` has the numbers of the moment |
| Anything else | [Open an issue](https://github.com/astrorehan/orrery/issues) |
