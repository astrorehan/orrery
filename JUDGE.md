# Orrery · Guide for judges

A club collects USDC and approves payments to a workshop speaker. The owner
can go offline. Pilot can send each payment when it is due and funded. It
cannot choose a different speaker. Any Stellar account can do the same
work under the same rules.

## Start here

1. [Watch the 86-second walkthrough](docs/agent-walkthrough.mp4) or open
   [the interactive replay](https://useorrery.xyz/#/agents). The replay
   runs without a wallet or RPC access after the site loads.
2. In **Payment**, open the first receipt. Pilot sent the 0.50 USDC
   payment that the owner approved. Base Sepolia recorded it eight seconds later.
3. In **Pilot**, open **Why did 5.00 USDC help?** The same transfer reduced
   a surplus on Stellar and brought Arc into its target range.
4. In **Challenge**, switch between the two destinations. The same test
   account received a refusal and later earned a reward. These are separate
   testnet examples. [Check the sources](docs/agent-demo.md).

For a local check, clone the repository and run `npm run demo` with
Node 22.12 or later. It compares saved records. It uses no connection,
packages, accounts or keys. To verify Pilot’s signatures, run `npm ci`
and `npm test`.

| | |
|---|---|
| **Site** | https://useorrery.xyz/ (testnet, no sign-up) |
| **On chain** | [Comet Club's contract](https://stellar.expert/explorer/testnet/contract/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP) · [The desk](https://stellar.expert/explorer/testnet/contract/CCNV5ONODZOHGRVEH3GNMIXJ7D3YFRMUAY4IBBLESMHKNIJJM2YA733W), which opens treasuries · [Every address](deployments.json) |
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
| Open [Comet Club](https://useorrery.xyz/#/t/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP), the treasury you just attacked | **You are a guest.** Who put in, what is in the pot, how much of it is promised, and the date of every payout |
| Open **Networks**, then **Transfers**. Optionally use **Put money in** to add 2 test USDC. | If a transfer can help, check the current quote before you press **Move it**. An on-time transfer can earn a reward. A contribution may leave the balances on target. If there is no useful transfer, [replay Pilot’s transfer](https://useorrery.xyz/#/agents/transfer). |
| Press **Balances** | Where the money is, and the target for each place. At the bottom, your browser compares the contract's count with all seven networks |
| Press **Helpers** | Every account that moved its money or tried to, yours included: what it earned and how often it was refused. The owner and the guardian (see **People**) are not among them |
| Open [the first receipt](https://useorrery.xyz/#/t/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP?payout=4&first) | Follow the speaker’s payment from approval to arrival on Base Sepolia. Each step links to its transaction. |
| With another minute: [open your own](https://useorrery.xyz/#/new) | A treasury in about ten seconds, with an account the page makes for you. Put test USDC in, plan a payout, watch it leave |

[![The contract refuses a visitor's request because the transfer would not help. The page shows the rule number and links to the transaction.](docs/challenge.jpg)](https://useorrery.xyz/#/challenge)

## The judging criteria

| Criterion | Where to look |
|---|---|
| **Working product** | Try the live product above. Run `npm run demo` for the offline checks or `npm run challenge` for the live testnet run. [Test workflow](https://github.com/astrorehan/orrery/actions/workflows/tests.yml) |
| **Innovation** | The usual design picks one agent and limits its key. This one picks nobody, and asks every move to prove that it helps ([how](README.md#what-is-new)). The hackathon's [list of ideas](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/ideas) has "an agent that moves funds between chains […] under a spending policy a human sets". This is one, over CCTP, that nobody has to choose, trust or fund |
| **Market fit** | People who run events, clubs and teams collect from many and pay many, more than once, on different networks. [What they use today](README.md#compared-with-what-groups-use-today). Trying Orrery takes no wallet and no sign-up. No real group has used it yet |
| **Code quality** | 304 tests across the six suites. The mutation tests catch 292 of 301 changes in the laws and ledger. The other nine change no answer ([the list](docs/mutation.json)). See the [design decisions](docs/decisions.md). |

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

That was an earlier version of the contract. On the current one, on 22 December, a
payout was [approved](https://stellar.expert/explorer/testnet/tx/a6ea4a71ba15182b46e32cbbf20ca94ae0c278220f7e0620b4c48e20b7141e48),
five seconds later a stranger [brought the pot 1.01](https://stellar.expert/explorer/testnet/tx/e6b91ed512cddac393de13c6acef1f77a98b629ab7643e0c7702814579f579c4)
from the mock yield venue, and the payout
[left](https://stellar.expert/explorer/testnet/tx/781dab5fd0cfe537762023f77601030ea15af979bb08f524741f30e70088586f)
15 seconds after it was due. The strangers in both are this project's own test
accounts. The contract gives them nothing it would not give yours.

## Check the claims

| Claim | Proof |
|---|---|
| **People pay in from the network they use** | 1 USDC [burned on Base](https://sepolia.basescan.org/tx/0xc4578b7808475c66d380fa2ac259ce7997089c55e8a88db812817b13f1c9cfe8), [in the pot](https://stellar.expert/explorer/testnet/tx/b1461457f84499497eabe4af141ff93d065f4749be927c46105b8cd88220c87e) 9 seconds later |
| **One signature plans a whole list** | Four prizes approved, and the one that was due paid, in [one transaction](https://stellar.expert/explorer/testnet/tx/7d66426aef7741b3494bea5561c5aac7603304d621c4a202584a1b9e5e422e36) |
| **Whoever is paid needs nothing on Stellar** | 0.50 USDC [left the pot](https://stellar.expert/explorer/testnet/tx/c7f7af5ebfca3b8da433982835df5df26ab7df36439021b3bb9e18081461de1d) and was [on Base](https://sepolia.basescan.org/tx/0x8e341225beb82abcebe4157cea32fec7e63d241f6720a9cedf2606941c60a3ff) 8 seconds later |
| **A stolen owner key can be stopped** | A drill: the owner's key [approves a payout to a stranger](https://stellar.expert/explorer/testnet/tx/a95c9e27b73919b3809cda741b3e28a51ecddcb341943e886828a005815522c5), and the guardian [stops it](https://stellar.expert/explorer/testnet/tx/12d905857efc2cd54d01b113326d2c0cd633d49cc81565e709de5a6900d0b9fa) before it can leave |
| **Anyone can close a route that stopped working** | A drill with every relayer off: [a transfer nobody carried](https://stellar.expert/explorer/testnet/tx/7accc7904896c56e4dfcf952577d656ab6d06b52d65fd24025628a5883152c73), an outside account [closes the route](https://stellar.expert/explorer/testnet/tx/450881bab7c5d54974b58e76db645d974c50e207d00f87e602482711d51d3ed4), and the next transfer there is [refused with 408](https://stellar.expert/explorer/testnet/tx/efed3cd0b59759b357ea7a0bdbaa8cea061ac50ab340e8d8691547cb153a95d8) |
| **The contract checks an agent’s requests** | A script followed a poisoned memo on v5. The hub refused three calls with [101](https://stellar.expert/explorer/testnet/tx/e58fd9f1b3b1c456de5f30304b7637372bbbf298ebf1d96557d1d8bae7a4c484), [402](https://stellar.expert/explorer/testnet/tx/28cd87c363204defeaccb38cfb25b4392323b570a31d4fcf554f030c9562a881) and [405](https://stellar.expert/explorer/testnet/tx/43516dd0e37c02f77f70b0f0ffcd0f4154f5e7bbf2784a63309cc239eb67dbdd). The tool has no field for an outside address. In a separate v4 run, a model ignored the memo and made three useful transfers. [Compare the runs](https://useorrery.xyz/#/challenge/injection). |
| **It has run since 15 December** | `npm run stats` counts it from the chain's events, over five versions of the contract; [an archive](web/public/archive) keeps those Stellar's servers have dropped. Up to 23 December, mostly from our own accounts: 72 moves accepted, 218 refused, 20 payouts paid. The 17 it can time left a median 15 seconds after they were due, 3 minutes at most |
| **The code on chain is this code** | `npm run verify` rebuilds all nine contracts and compares them. All match |

## What the contract refuses

A fresh account ran `npm run challenge` against Comet Club on 22 December.
All 19 attempts failed. Fourteen have transaction hashes. Five stopped
before submission. The same account then moved 2.50 USDC to the club's
Base account and claimed 0.009952 USDC. See the
[recorded results](https://useorrery.xyz/#/challenge/recorded).

| A stranger tries to | Refused with |
|---|---|
| Send the money to their own address | [101](https://stellar.expert/explorer/testnet/tx/d4ee23975dc4680bd2811fcfe7bcc8434de658ddd846b326d25301fdc8c1c04e), not one of its places |
| Collect a reward for moving it nowhere | [102](https://stellar.expert/explorer/testnet/tx/83e46a8728dc336b3d54117d04ebe8ff110f5b0035044529f0ae2d536cb99980), it is already there |
| Collect a reward for dust | [401](https://stellar.expert/explorer/testnet/tx/bd229f7bc6d32f4ad6fe615d21002c839bf14cacd3a2d7aa36f8b762eb1dbfc5), too small |
| Empty the pot | [402](https://stellar.expert/explorer/testnet/tx/beb724a5de2b1de3043a8b691f9f24644f9604ab734f16602ce552bbc613c67e), it would leave too little |
| Send money away and back for the reward | [301](https://stellar.expert/explorer/testnet/tx/571c51eb9bd450c1701a5dc889b71c05d2a328773f1b00064176c62e3fe8d5f7) and [301](https://stellar.expert/explorer/testnet/tx/d636c46d65cdc7fb48604f221d1f112e9924d88f303df6574d0435ac76b45c6b), that does not help |
| Move a negative amount, or slip out through the yield venue | [405](https://stellar.expert/explorer/testnet/tx/ada90020ec48ac8f118d24e67b1c025adc2528ec8ab6e1a2621f51a3d091e922) and [108](https://stellar.expert/explorer/testnet/tx/1c255a37da87654cceb6c022d6d5c114d64f8f2be32f8dd809d09ea088810c71) |
| Approve [a payout](https://stellar.expert/explorer/testnet/tx/c7add009bef969885fdd1d3e05a281ef55fd9cf69cb724aa7cdda5da5cf0a4b0) to themselves, or register [a vault](https://stellar.expert/explorer/testnet/tx/f369de9689ccc31935c1450f5818b54f68ba6327c59b64421fb17175af30da03) or [a venue](https://stellar.expert/explorer/testnet/tx/c78ea5d0e2cf7b67dae8f5e5d451c5e4556f7cad34354c994da8ffe6ce978068) of their own | The owner has not signed |
| Become [the owner](https://stellar.expert/explorer/testnet/tx/630c9ad2be48a9de943925a96fd6810ec84c432b6e55734250326a8fe5e3d081) or [the guardian](https://stellar.expert/explorer/testnet/tx/c5c66d1aeffd352d17f46cdb67c698d40f6279350f15a1a42b4d0a9a99617ae9) | Only the guardian may propose an owner, and only the owner a guardian |
| [Fake a receipt](https://stellar.expert/explorer/testnet/tx/f223b092e3feb8e6aaae75cda0f581a1bfce7c5d99460fd0142817a7264fc19c) from another network | Only Circle's contract may deliver one |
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
- **Vaults on other networks for a treasury opened on the site.** It has one pot,
  on Stellar. Strangers can put money in and send payouts that are due, but
  there is nothing to move between networks. Comet Club was set up from the
  command line.
- **A real yield venue.** This one is a mock. Comet Club's passkey is software,
  too, and its guardian's key is on the same server.
- **Protection from a dishonest owner.** Orrery makes the plan public. It is not
  an escrow: the owner can still cancel a payout, in the open.

## If something doesn't work

| Problem | What to do |
|---|---|
| The site could not reach testnet | [Replay the three runs](https://useorrery.xyz/#/agents) or use `npm run demo` from a clone |
| A command stops with `friendbot failed` | Testnet's faucet is busy. Run it again |
| `npm run challenge` waits after its last attack | Its honest move is on its way: under a minute to Arc or Polygon, up to about half an hour to the others. The attacks are over, and you may stop it |
| A number differs from this page | The treasury is live. `npm run stats` has the numbers of the moment |
| Anything else | [Open an issue](https://github.com/astrorehan/orrery/issues) |
