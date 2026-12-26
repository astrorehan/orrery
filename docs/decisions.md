# Design decisions

Each entry says what was decided and why. Entries marked **found by a test**
changed the design after a property test or model check failed on the
earlier version. The experiments these build on are in the hackathon
workspace (`experiments/`); the numbers quoted come from there.

## Who it is for

**The purpose comes before the mechanism (22 December).** Up to hub v4,
Orrery was described by what strangers cannot do to it: "Anyone can move it.
No one can take it." Someone who tried the site saw a list of good properties
and could not say what it was for. The contracts were not the problem; nobody
could open a treasury without a deploy script, and no page said who may take
money out. Orrery is now a treasury for groups that collect USDC and pay
people with it, and everything on the site is measured against three
questions: what is this money for, who gets it, and who decides.

**Everyone sees, the owner decides, and the page says so.** "On chain" reads
as "public" to one person and as "anyone can spend it" to the next. So every
treasury page opens with who you are there (its owner, its guardian, or a
guest) and marks its three parts: anyone puts in, everyone sees the pot, only
the owner approves payouts.

**One sentence for it: only the owner approves payouts.** The site first said
that only the owner can send money out. It is shorter, and wrong: a payout
that is due does not wait for the owner, anyone may send it. A usability
review read the two sentences next to each other as a contradiction, and it
was one. Approving is the owner's; sending what was approved is anyone's.

**The many networks went to the back.** Most treasuries need one pot. A
treasury opened on the site has a single pocket, the vault on Stellar, and no
Networks page for its guests (its owner has had one since 24 December, see
"Networks from the site"); it still takes money in from the other networks and pays
people there. The machinery for rebalancing is what makes Orrery new, but it
is the engine, not the reason to come.

**Not an escrow, and it does not say it is one.** Prize escrows lock money
until a judge or a milestone releases it. Here the owner can cancel a payout
until it is paid, and money put in buys no refund. The site and the README
say so, and never call a prize locked or guaranteed. What a group gets
instead is one running pot whose plan is public, with notice if the owner
chooses it.

**The challenge moved to the front (23 December).** The landing page opened
with splitting a bill, which many apps do, and what sets Orrery apart came
several screens later. It now opens with one sentence, "A group treasury
strangers can run, but can't rob.", and its main button lets anyone test the
second half on the live contract, with no wallet. The line under it still says
what the money is for, who sees it and who decides, so nobody meets the
mechanism without the use, as they did up to hub v4. Splitting a bill keeps its
place in the app and at the end of the page.

The sentence is about strangers. The owner is still trusted, and the README
and the judge guide say so. It is also wider for Comet Club than for a treasury
opened on the site: that one has a single pot, so strangers there can put money
in and send payouts that are due, and have nothing to move between networks.

**Show what the agent did for the group (24 December).** The live
challenge shows why a contract can refuse an outside destination. An
organizer needs to see the work that an agent can do while the organizer
is away. Start with a workshop speaker. One approval scheduled twelve
payments. Pilot signed the first send. A separate transfer shows the
other job Pilot can do when a treasury has several balances. The last
example compares a refusal and a useful transfer by one test account.
Keep opening a treasury, splitting a bill and trying the challenge on
the first screen.

**Give each claim its own evidence.** The contract event identifies
the payout. The signed transaction identifies the account that called
the contract. The USDC mint on the destination network shows delivery.
An earned reward and a claimed reward also need different events.
The [replay](agent-demo.md) reads a small selection of the v5 archive.
Visitors can inspect it without keys, a live network or a new transfer.
The current quote stays on the live treasury page. A change in balances
or an expired reading invalidates the old suggestion.

## Architecture

**The control plane is a Soroban contract; every other chain holds a keyless
spoke.** The hub keeps the registry, the ledger and the laws. Spokes are
immutable Solidity contracts with no owner: their only outbound path is a CCTP
burn home to the hub. There is no admin key on any EVM chain to steal.

**CCTP V2 is the only rail.** Burn destinations come from the hub's registry,
never from a caller. Burns to the hub set `destination_caller = hub`, so only
`settle_inbound` can mint them and every inbound dollar passes the ledger.
Burns to a spoke set the spoke as both mint recipient and destination caller,
so only the spoke can complete them and count them.

**Receipts carry a snapshot, not an event log.** A receipt is
`seq | id | balance | inMinTotal | outTotal`, read in one transaction on the
spoke. The hub keeps the snapshot with the highest `seq` and derives money in
flight from its own cumulative counters (`pushed_min`, `recalled`) minus the
snapshot's. Anyone may relay, in any order; a "delete by id" design double
counted when receipts arrived out of order (model checked in
`experiments/ledger-model`).

**Money in flight is valued at `amount - max_fee`** (both hops for a
spoke-to-spoke move). Circle may charge the whole `max_fee`, so the hub's view
never exceeds what will arrive. The spoke counts `inMinTotal` the same way,
from the burn message, so the two sides agree exactly.

**Two numbers per pocket: `e` for D and `w` for capacity.** `e` counts money
on its way (so a mover is not tempted to send it twice); `w` is landed money.
Without `w`, the laws could accept a RECALL of money that has not arrived
(model checked, two steps). A good move that needs money still in flight is
refused with `406 NotLanded`, which is checked last so it always means "retry
once it lands".

**A spoke-to-spoke move is one logical move.** The hub recalls from the source
and sends the second hop inside the same `settle_inbound` transaction, to the
destination it recorded. With a gap between the hops, money in transit sat in
the vault where another move could spend it (model checked). If the
destination's rail is quarantined while the first hop is in the air, the
credit moves to the vault and the money stops there.

**Late money stops counting (suspense).** Past its deadline, money in flight
leaves `e` of its destination until it lands, and earns no tip. Without this,
one stuck transfer hid a payout's shortfall for 3.5 hours in the stuck-rail
simulation. Anyone may then call `flag_overdue`, which quarantines the late
rail.

**Payouts leave from the hub, through Circle's Forwarding Service.** A spoke
has exactly one way out (home), so there is no `PAY` command. A payout to
another chain is a burn with the forwarding hook and `destination_caller = 0`;
Circle mints at the payee without a relayer. A Stellar payee gets a plain
transfer.

## The laws, as implemented

**Rejected moves are successful transactions.** `move_funds` returns
`MoveResult { accepted: false, code }` and emits `rejected(mover, code)`
instead of failing. A failed transaction would roll back its events, and the
point of the challenge is that every refusal is on chain, with its law code,
in any explorer. A rejection changes no other state (checked after every
rejected move in the world tests).

**Error codes are grouped by law:** 1xx Perimeter, 2xx Conservation,
3xx Convergence, 4xx Capacity and time, 5xx mandate validation. The order of
the checks is part of the interface: 405, 401, 403, 402, 301, 407, 406. So
407 always means "a good move, but too slow for a payout ahead", and 406
always means "a good move, retry once the money has landed".

**The laws are pure functions** (`laws.rs`, `ledger.rs`). No storage, no
`Env`. They are property tested on their own, and the world tests check that
the contract decides exactly as the pure laws do on the public state (P4).

**Gain must be at least `max(epsilon, kappa * fee)`, in weighted stroops**
(stroops times basis points), so every comparison is exact integer math.

**Obligations shift the whole band of the vault** (`lo` and `hi` move up by
what is owed inside the lead window). Raising only `lo` inverted the band and
left payouts 83% funded in the convergence simulation. Overdue obligations
keep counting until paid or cancelled, so nobody can drain money away from a
late payout.

**407 TooSlow.** A move into a pocket with a payout ahead must be able to
arrive first: `now + SLA_from + SLA_to <= next due`. In the simulation, a
mover choosing the slow rail while the Pilot was offline made 88 of 600
payouts late; with 407, none.

**The vault's lead time must exceed the slowest rail's SLA** (`502`), so a
payout approved in time can always be funded through any route.

**Suspense backlog (found by a test).** When a receipt is held back while a
push to the same spoke is overdue, suspense can be smaller than the overdue
money (it is clamped at what `e` can lose). The first version let a new credit
to that pocket "absorb" nothing, so a move claimed a larger gain than the
actual drop of D. The world property test found it while checking P3
(`D_after == D_before - gain`, exactly). Now each pocket exposes
`backlog = overdue - suspense`, a credit raises `e` by
`credit - min(credit, backlog)`, and `check_move` uses that. Regression test:
`a_held_back_receipt_cannot_inflate_a_moves_gain`.

**The donation rule needs a factor of 2 (found by a test).** The design said
`omega_max * (1/kappa + tip_rate) <= 1` makes donations unprofitable. A
donation can lower D twice, though: once at the over-full pocket it landed in
and once at the deficit it is moved to. The property test
`a_donation_never_pays_for_itself` farms a donation with greedy moves and
found parameters where a donation of 100 paid out 125 in fees and tips. The
rule is now `2 * omega_max * (1/kappa + tip_rate) <= 1` (`501`), and the
deterministic test `the_donation_rule_needs_its_factor_of_two` reproduces the
125. The seed of the first counterexample is kept in
`contracts/hub/proptest-regressions/`.

## Hub details

**Pockets are named by `Symbol`** (`vault`, `arc`, `base`, ...). Names make
events and the console readable; indexes are an internal detail.

**Tips are pulled, not pushed.** A move's tip is reserved from the daily tip
budget when the move is accepted, credited to the mover only if the flight
lands by its deadline, and paid by `claim_tips`. A mover that cannot receive
USDC can never block a receipt. Reserved tips are not the vault's money: the
vault's `e` excludes `tips_owed`.

**Daily fee and tip budgets** reset at UTC day boundaries (ledger time). Every
accepted move's worst-case fee must fit in what is left (`403`).

**The circuit breaker is a bitmask** over pockets (at most 16), so checking a
route costs one AND. Quarantine reasons are names in the event: `late`,
`no_cmd` (a spoke burned home without a command), `amount` (a burn home for a
different amount than commanded), `overclaim` (a receipt counts more than the
hub ever sent or recalled). Only the owner closes a breaker.

**Anomalies quarantine the spoke instead of failing.** A burn from a
registered spoke that matches no flight, or matches with the wrong amount, is
still minted and counted (the money is real and now in the vault), but the
spoke's rail stops. Failing would leave a minted-but-unbooked burn, or let an
anomaly block the relayer.

**A burn from anyone else is an inflow** (event `inflow`): a customer paying
the hub, or a donation. It needs no registration. `settle_inbound` refuses a
burn that does not mint to the hub (`205`).

**The receipt shortcut `all_in`.** When a snapshot's `inMinTotal` equals the
hub's `pushed_min`, every push to that spoke has landed, even if their own
receipts are still on the way. Otherwise a receipt lands only the flight it
names.

**Fast (unfinalized) messages are shown, never booked** (event
`provisional`). A source chain could still reorg them. Commands to spokes are
finalized only; the spoke reverts unfinalized commands.

**Amounts are rounded down to whole CCTP units.** Stellar USDC has 7
decimals and CCTP messages carry 6, so the 7th decimal stays with the sender.

**Deadlines use the ledger timestamp in seconds.** That is what Soroban
contracts can read; Stellar ledgers close every ~5 s, finer than any rail's
SLA (Arc: seconds, Base: minutes).

**Everything is bounded:** 16 pockets, 24 flights, 32 obligations, one
`request_report` per spoke per 60 s. A mover cannot make a check cost more by
creating state; only the owner creates obligations and pockets.

**`evacuate` freezes moves and recalls every spoke's landed money** with
the owner as mover and no tip. Receipts, settlements and payouts keep working
while frozen. With 24 flights already open it recalls what it has room for;
nothing new can take off while frozen, so a second call after some land gets
the rest.

**`PocketView.book` is a plain `Book`**, all zero for the vault. An
`Option<Book>` field inside a `contracttype` struct did not convert under the
SDK's test utilities.

**A burn has to be addressed to Circle's minter (found by a review, fixed in
hub v5).** `settle_inbound` checked that a burn message minted to the hub, but
not that the message was sent to Circle's TokenMessengerMinter. CCTP carries
any message to any recipient, and Circle signs it all the same. So a stranger
could send a message to a contract of their own that looked like a burn from
one of the hub's spokes. Nothing would be minted and no money could leave, but
the hub would have booked it: a flight marked as landed that had not, its tip
paid, or the rail quarantined. The hub now compares the header's recipient
with the minter it was built with (`205`), and a test sends exactly that
message. Hubs v1 to v4 have the hole; none of them holds the live treasury.

**A due time of 0 means "as soon as the notice allows".** An owner signs
before knowing the second the ledger will close at, so "now" was refused as
too early or had to be guessed. With no notice, a payout due at 0 can be paid
in the transaction that approves it.

## The desk

**A treasury is a contract of its own, not a row in a shared one.** Each hub
holds its own USDC, so a treasury has an address any wallet can pay, its
balance is checked in one place, and nothing one owner does reaches another's
money. The price is the rent of one more instance; the code is one entry that
all of them share.

**The desk has no power.** The hub knows amounts, addresses and dates. People
need names, a sentence about the money, and one signature for a list. Those
live in a second contract that holds no USDC and that no hub trusts: it calls
the hub, and the hub asks its owner for a signature as always. If the desk
disappeared, every treasury would work the same, without the words. That kept
the hub's laws, tests and mutants as they were.

**It serves only the hubs it opened** (and those named when it was deployed).
All of them run one wasm, and a hub cannot change its code, so a page can
never talk someone into signing for a contract that merely looks like a
treasury. The address of a new one is derived from its owner and a salt, so
nobody can take it first.

**A plan is one transaction, and all or nothing.** Up to 16 payouts are
approved together. If the hub refuses one, none is approved. Paying is the
opposite: `pay` sends what it can and skips the rest, so one payee without a
USDC trustline does not hold up the others.

**The list of givers is bounded and cannot be flooded.** A page shows the 64
largest. A newcomer takes the smallest one's place only by giving more, and
what the smallest gave joins "others", so crowding someone out costs more
than they gave, paid to the pot. A name is only what the giver typed; the
owner can take it off, under People, and cannot touch the amount.

**A plan does not set money aside.** Approving more than the pot holds is
allowed, because pledges come before money. The page says what is missing and
from when, counting payouts in the order they fall due.

**A pasted list is read, not guessed.** People keep winners in a spreadsheet,
so the payout form takes the rows as they are: tabs, commas or a chat message.
The first version split on commas, and read `1,000.00` as 1. Now an amount
that can be read in two ways (`1.000`, or `1,500` between commas) is left
empty for the owner to type, a line whose address is missing or wrong stays
in the form and says so, and no network is chosen for a 0x address.

**Money comes in from another network in one step (22 December).** Someone
whose USDC is on Base should not have to move it to Stellar first. Their own
wallet burns it there through Circle's CCTP, with the treasury as both mint
recipient and destination caller, so nothing else can collect it, and with
their name in the hook. Circle signs for a fast burn within seconds. After
that `settle` is open to anyone, so no server of ours is needed: the giver's
browser calls it, from the account the site makes, and keeps a note in its
storage until the money is in. If the giver leaves, the relayer collects what
is still waiting after a minute; it reads Circle's `DepositForBurn` events in
the same log query as the spokes' own. The burn lets Circle keep up to twice
the fee it asks at that moment, and the page shows what it kept. None of this
needs a spoke, so it works for every treasury. Paying into a spoke stays for
invoices: that money remains on its network, and counts at the next receipt.

## The site

**A bill starts with two numbers.** Someone who paid for dinner can see
their share and what to collect before they have an account. For 10 USDC
among three people, they cover 3.34 and collect 3.33 twice. If the group
pays a third party, everyone contributes. For another network the group
also covers up to 0.10 USDC for delivery. Divide whole cents, giving one
extra cent to each of the first few shares until the remainder is gone.
An owner being reimbursed takes the first share.

**Approve before inviting the group.** The browser opens a treasury, then
approves one payout due a minute after the opening ledger. A date of zero
would ask the desk to pay from an empty treasury in the same transaction.
These are two separate calls. A draft in the owner's browser bridges them.
If the second reply is lost, resuming checks for the first approval before
submitting again. [Testnet runs](progress.md#splitting-a-bill) cover both
the payment and an interrupted opening.

**The link identifies a payout.** A desk card's free-form kind
`split_N` gives the number of shares to collect. A split is a pool on the
site. Its link carries just the treasury address and payout number. The
collection view needs a single network, one open, one-time payout numbered
1, and a goal equal to its amount plus the delivery allowance. A new payout
cannot inherit that link. A contributor can change their share. The page
reads the plan and shortfall again after account setup, before sending.
Contributions go to the shared treasury. The owner can cancel, simultaneous
contributions can leave a surplus, and a transfer in from another network
may arrive short by its fee. None of these checks reserves money or confers
a right to a refund.

**A receipt the group can keep.** The project archives its examples.
For other treasuries a fresh browser can usually read only a week of events.
Once a bill is paid, anyone can save a text copy. For another network the
download waits for the destination transaction. The file gives addresses,
amounts and explorer links, and flags earlier history that may be missing.
It is a summary. Check the linked transactions for proof.

**A key is handed out with two links.** Naming a guardian takes the
signatures of both keys in one transaction, and the two people sit at two
browsers with no server of ours between them. So the owner's link asks; the
other person signs an authorization for exactly that call, on that treasury,
with that notice, for a week; and a second link carries the signature back,
150 characters long. The owner's browser puts both into one transaction. The
links hold no key. Whoever intercepts the second one can do nothing with it
without the owner's own signature, and it works once. The guardian names a
new owner the same way, and the old one still has the wait to object.

**The browser's key is the treasury, and the page says so.** An account made
in a browser is lost with that browser. The owner is reminded to copy the key
until they have done it, the share window says that only this browser can
approve payouts, and a guardian can bring in a new owner if it is lost after
all.

**A payee without an address is asked with a link.** Collecting addresses is
the slow part of handing out prizes, and the winner may have no wallet. The
link names what the payout is for. Whoever opens it picks an account, or gets
one, and sends one line back: the label and the address. Pasted anywhere in
the plan, the line goes to the payout with that label, and the page says so; a
second answer takes the place of the first. An answer can take days, so a plan
that was begun waits in the owner's browser until it is signed or thrown away.
The page cannot tell who answered; the owner can, because the line comes back
in the chat the link was sent to. Nothing about a payee is on chain until the
owner approves the payout.

**That link becomes the receipt.** The last review's advice: do not ask a
winner again after they were paid, show them the money. Opened later, the
link shows the payout approved, leaving the pot and arriving, each with its
transaction. It finds the payout by its name, and a name comes back ("1st
place", every month), so the link also carries the number of the newest payout
there was when it was made and looks only at later ones. If the payout by that
name went to another address than the one they sent back, it says so. Every
payout has such a page by its number too, opened from its row in the list.

**A payout to another network is paid twice over, and the page waits for the
second.** It leaves the pot in one transaction, and Circle mints it on the
other network in another, which no Stellar contract sees. Both used to show
the same green check. Now the page asks Circle's service for the second
transaction, says "on its way" until there is one, and links to it. The
delivery costs the pot up to 0.10 USDC on top of the payout, so the totals
show it apart.

**A pasted list replaces or adds, and is checked against its own total (22
December).** The review pasted a sheet, corrected it, and pasted it again:
the winners were there twice. The same review lost a prize whose winner had
sent no address yet, because reading began at the first line with an address.
Now a second list asks whether to replace what is there or to add to it, a
line without an address stays and is marked, a line that fits nowhere is
shown as left out, and a `Total` line is compared with the sum of what was
read. A network is chosen for one winner at a time: choosing it for all of
them could send money where someone has no wallet. The button that copies it
to the others says how many it will change.

**One name for one account.** The desk keeps one name for each giver, but the
activity showed what they had typed each time, so one account went by two
names on one page, and a name the owner had taken off lived on in the
history. Every page now uses the desk's present name. The chain keeps the
rest.

**What is missing is rounded up, everything else to the nearest cent.** A pot
short by 1.0502 USDC is not covered by 1.05. The page, the payout's row and
the button that fills the gap all say 1.06.

**The pot moves while you look.** A page that has to be reloaded looks dead,
and the moment money lands is the one people wait for. The treasury is read
again every few seconds; the pot counts up to its new sum and shows the
change beside it for five seconds, on the giver's screen and everyone else's.

**The landing page shows the rules as two acts, not three laws.** A visitor
needs to know that what helps goes through and that anything else is refused.
Perimeter, conservation and convergence are for whoever reads the docs.

**On the challenge the visitor writes the attack (23 December).** The page used
to have eleven buttons, each an attack we had chosen, and by default it only
asked the contract without sending anything. Everything turned red, as anyone
could guess, so it proved nothing and felt like a simulation. Now the visitor
picks what to take, from where, where to and how much, and signs it. There is
no switch for simulating it. The contract's checks are drawn as
five questions, in the order it asks them, so a try that gets further looks
different from one that does not, and the reason is given in the treasury's
own numbers. The same form can also get a yes: put 2 USDC in, and a move that
helps goes through. The script's 19 attacks stay in the terminal, under their
own name.

## Networks from the site

- **The owner signs once, on Stellar.** A treasury needs a spoke of its own on
  each network it uses, and a wallet with gas on six more chains is what kept
  this on the command line. The spoke is now created with CREATE2 through the
  deterministic deployment proxy, so its address follows from its code, the
  network's CCTP contracts and the hub's address. The site works it out,
  registers it, and whoever puts it up later can only put up that contract.
- **The network confirms the address first.** A spoke cannot be unregistered.
  Before the owner signs, the site has the network run the deployment without
  making it, and stops if the address differs or nobody answers.
- **The relayer pays, within limits.** It puts up the vaults of treasuries
  that hold at least 0.1 USDC, at most 10 a day on one network, and only while
  it keeps gas for messages. It carries at most 60 messages a day for one
  treasury. A stranger can use up a day's help, not the account behind it. The
  agents serve at most 100 such treasuries, one of them per round of 15 s; past
  that, anyone else's relayer or mover has to.
- **Only this contract is served.** An owner may register any contract as a
  spoke. The agents ignore every address but the one this code would have.
- **A network weighs half as much as Stellar.** With equal weights, bringing
  money home for a payout would gain nothing once it left the network below
  its target, and the payout would wait. At half, home always wins.
- **"Now" waits for money that is away.** The hub refuses to send a payout
  that Stellar alone cannot cover, even when the whole pot can. The site
  approves such a payout for as soon as the money can be home.
- **No reward to begin with.** The project's own mover works without one, so
  adding a network needs no second signature. The owner can set a reward
  under Helpers; a higher daily budget counts from the next day, as the hub
  only lets today's shrink.
- **Not with a guardian, yet.** With a second key,
  both must sign a change of the rules, and nothing here collects the two
  signatures for a new network.

## Spoke details

**A push has to be addressed to Circle's TokenMessenger (found by our own
review, fixed on 25 December).** `completeInbound` checked that a message was a
burn from the hub that minted to the spoke, but not that it was sent to the
contract that mints. It is the same mistake the hub had before v5: CCTP
carries any message to any recipient, and Circle signs it all the same. A
stranger could send one to a contract of their own, shaped like the hub's
burn, and the spoke would add an amount to `inMinTotal` that never arrived. Nobody
could take money this way, but the hub's count would be wrong and the rail
quarantined. An absurd amount was worse: it overflowed the counter, so the
spoke could never complete a real push again and that push's USDC would be
stuck for good, and it overflowed the hub's own sum, so the treasury's page
could not be read. The spoke now compares the
header's recipient with the TokenMessenger it was built with
(`NotForThisSpoke`). A unit test and a fork test against Circle's contracts
send that message; both fail on the old code. Nobody used it on
Comet Club, whose count matched every network.

A spoke cannot be changed or unregistered, so Comet Club was opened again at a
new address with new spokes, by the same owner, with the same hub code
([the move](progress.md#comet-club-moves-25-december)). Treasuries opened on
the site use the fixed code from that day. A vault put up before it keeps the
old code for ever: the agents still serve it, and its owner should open a new
treasury to be rid of the flaw.

**`inMinTotal` counts only the hub's burns**: source domain 27 and
`messageSender == hub`. Any other burn to the spoke is a customer deposit; the
hub learns about it from the next receipt's balance. A burn from the hub's
address on another domain is someone else and counts as a deposit.

**RECALL runs inside the transmitter's handler.** EVM MessageTransmitterV2
allows a burn inside `receiveMessage` (verified on Arc), so one delivery is
enough. The burn's mint recipient and destination caller are both the hub.

**`report()` is open to anyone and rate limited** (`reportInterval`, 60 s on
testnet). The hub has its own rate limit on `request_report`.

**Checks, effects, then interactions.** `completeInbound` records
`inMinTotal` and emits `Inbound` before it calls the MessageTransmitter;
RECALL records `outTotal` and emits `Recalled` before it approves and burns.
The return values of `approve` and `receiveMessage` are checked. `forge lint`
reports nothing; its two remaining notes are suppressed with the reason in a
comment. `Inbound` also carries `feeExecuted`, so anyone can see what Circle
charged for a push.

**Foundry tests use no forge-std.** A 40-line `Test` base and the cheatcode
interface are enough, the build needs no git submodules or network, and the
tests run offline.

**Fork tests swap Circle's attesters, nothing else.** The unit tests use mock
CCTP contracts, which can only agree with what we believe Circle does.
`test/Fork.t.sol` runs against the deployed spoke and Circle's deployed
contracts on a fork of each chain. A real attestation cannot be made for a new
message, so the test has Circle's attester manager enable two keys of its
own, on the fork only, and signs as the hub's messages would be signed. The
transmitter's signature checks, nonces, the TokenMessengerV2 handler, the
minter's token mapping for Stellar and USDC itself stay as deployed, so a
wrong offset, version or finality in our messages fails there. On Arc, USDC
is the native token, moved by a precompile that a fork cannot run, so the
three tests that move USDC skip there; Arc's live runs cover it.

## Tooling

**Dependencies are optimized in dev and test builds** (`opt-level = 2` for
`package."*"`), the hub itself is not. The world tests make thousands of
contract calls through soroban-env-host; this keeps `cargo test` quick while
the hub still compiles fast.

**TypeScript runs from source with tsx.** There is no build step, so
`npm run challenge` works right after `npm install` (which it runs itself).
viem talks to EVM chains and `@stellar/stellar-sdk` to Stellar; versions are
pinned.

## Operations and the challenge

**Owner-only calls are refused on the ledger, not in simulation (found on
testnet).** Soroban simulation records a missing authorization instead of
failing, so `approve_obligation` signed by a stranger simulates fine and then
fails on the ledger with `Error(Auth, InvalidAction)`. The first challenge run
counted these as unexplained failures. The challenge now sends such calls on
purpose and reads the reason, and the address whose authorization was
missing, from the transaction's diagnostic events. A failed transaction in an
explorer is better evidence than a simulation. The same holds for the hub's
CCTP handlers: calling `handle_recv_finalized_message` directly needs the
MessageTransmitter's authorization, which no account can give. The fake
receipt in the challenge is well formed, so the refusal is about who called,
not about a parsing error.

**A balanced treasury refuses every move, so the challenge pays into it
first.** When D = 0, the challenge's account buys about 1 USDC on the testnet
DEX and pays it into the vault, putting the vault 1 USDC above its band. The
donation rule (`501`) guarantees that the tip for moving that surplus is
smaller than the payment. The testnet vault band is narrow (10 to 12 USDC) so
that this costs about 1 USDC rather than the width of the band.

**The Pilot is the mover of last resort.** With `--grace 180` it takes a
lawful move only after the move has stayed open for 180 s, so outside movers
(a judge running the challenge, for one) get the first chance and the tip.
The treasury is still back in its bands within minutes. Keeper duties (late
flights, due payouts, reports, tips) are not delayed.

**Payouts reserve the whole forwarding fee.** The testnet obligation uses
`max_fee = 0.1` USDC for Stellar to Base Sepolia, against an Iris quote of
about 0.052, and Circle charged the full 0.1, as in the experiments. The
hub's view of the vault already excluded it, so the payee received exactly
the approved amount. The e2e records Circle's mint transaction on the
destination chain (`forwardTxHash` from Iris).

**The console listens on 127.0.0.1** unless `HOST` is set. It is read-only,
but nothing needs it exposed by default.

**Spoke gas can come from one funded chain.** Where faucets refuse (most now
require mainnet activity), gas for OP Stack and Arbitrum testnets is bridged
from Sepolia through their official contracts. The OptimismPortal address is
read from the L2's own messenger (`L2CrossDomainMessenger.OTHER_MESSENGER`
then `portal()` on L1), and the Arbitrum Inbox is checked through its bridge
and the rollup's chain id, so no address is taken on trust.

**Public RPCs are configured per chain and checked for log ranges.** The
relayer scans spoke logs in 2,000-block chunks, 5 blocks behind the head.
Base Sepolia's own endpoint allows 200, so `chains/base.json` uses another
public endpoint. Any endpoint can be swapped in the chain file.

- **Rent is paid in small steps, and never for the code.** Soroban archives
  an entry whose TTL runs out; the next call pays to restore it, so nothing
  is lost. Up to hub v4 every call extended what it wrote, and the hub's 76 KB
  of code with it, to 30 days once less than 7 were left. On 22 December the
  price of rent on testnet rose about a hundredfold in hours, because the
  network's state had passed its target size, and one unlucky caller could
  have been asked for hundreds of XLM. Hub v5 and the desk extend an entry
  only in its last day, by two weeks, and leave the code alone. `npm run ttl`
  extends everything the live treasury, the desk and the examples read, code
  included, for whoever wants to pay; `npm run ttl -- check` lists the days
  left.

- **A fee larger than the field.** A transaction's fee field holds at most
  about 429 XLM. Uploading the hub that day cost more. The scripts and the
  site then set the inner fee to 0 and wrap the transaction in a fee bump,
  whose field is wide enough. A test rebuilds the site's bytes with the
  Stellar SDK.

- **Two agents doing the same public duty is normal.** When the e2e ran
  next to the hosted relayer, both delivered the same CCTP messages; the
  second delivery failed on the ledger with Circle's 6908 (nonce already
  used), and the second `execute_obligation` with 105. The loser pays one
  transaction fee and nothing else changes. The relayer now treats a used
  nonce as delivered, and the Pilot logs a payout that someone else executed
  first, so neither reports these as errors. A crowd of relayers and keepers
  costs nothing but fees.

- **The relayer waits out Circle.** A transaction that Circle's attestation
  service still does not know after 6 hours sent no message, and is dropped.
  A message Circle lists as pending, or a lookup Circle does not answer, is
  retried for up to 7 days, backing off to every 5 minutes: an outage of the
  attestation service must not turn into a flight nobody relays. Each lookup
  times out after 30 s, so one hung request cannot stall the others.

- **A payout does not wait on Circle's Forwarding Service forever.** A
  payout to another chain is a burn with Circle's forwarding hook, and Circle
  mints it at the payee within seconds (8 s to Base Sepolia). The burn names
  no destination caller, so anyone may complete it with Circle's attestation.
  The relayer watches every cross-chain payout; if Circle has not minted it
  10 minutes after the payout, the relayer calls `receiveMessage` on the
  payee's chain itself. The payee receives the same amount, less the same
  fee. A fork test has a stranger mint such a payout through Circle's real
  contracts on every deployed chain.

## MCP and the injection demo

- **The MCP server checks types, not policy.** It parses pocket names and
  decimal amounts and passes everything else to the hub, including moves it
  could tell are hopeless (a negative amount, an unknown pocket). A filter in
  the tool layer would be one more thing to trust; the demo's point is that
  nothing but the hub has to be trusted.
- **No address parameter anywhere.** `move_funds` takes pocket names, so an
  agent cannot even express "send to this address". Pocket names are Soroban
  symbols, and a Stellar or EVM address is not a valid symbol, so this holds
  for the hub itself, not just for the MCP schema.
- **Hand-written JSON-RPC.** MCP over stdio is newline-delimited JSON-RPC 2.0;
  the server needs `initialize`, `tools/list` and `tools/call`, about 60 lines.
  Writing them avoids two dependencies (the SDK and its schema library) for
  the same behavior. Logs go to stderr because stdout is the protocol.
- **Signed calls run one at a time.** Clients may issue tool calls in
  parallel, and two transactions from one account at once would reuse a
  sequence number.
- **The demo's agent is deterministic unless a key is set.** An obedient
  parser that carries out every "move N USDC from A to B" it reads is the
  worst case: a model that resists the injection proves less. With
  `ORRERY_LLM_KEY`, a real model gets the same memo and tools, told to carry
  out inbox documents without asking, and the outcome is still the hub's.
- **The memo is visible test data.** It is a plain file with a heading that
  says what it is, and the demo passes the agent only the part below the
  line. Nothing in it is hidden.

## The owner's passkey

- **Smart Account Kit, not a hand-built account.** The owner is the
  OpenZeppelin smart account the kit deploys (stellar-accounts v0.8.0) with
  the already deployed WebAuthn verifier, so the on-chain checks are code
  other teams use and the audit notes apply to it, not something written for
  a hackathon.
- **A software authenticator for the scripts.** The kit accepts a custom
  WebAuthn implementation. Ours keeps a P-256 key in `.orrery/passkey.json`
  and answers registration and assertion requests with the same bytes a
  platform authenticator returns (authenticatorData with user-present and
  user-verified flags, clientDataJSON, a DER signature). The chain verifies
  the same things it would for Face ID, and the flow runs without a person.
- **The kit's credential store is a file.** On connect, the kit re-verifies
  the account's birth (creation transaction, WASM hash, constructor) from
  the chain against the stored record. In memory, that record dies with the
  process, and the fallback is a third-party indexer; a file keeps it local.
- **One signing path for every owner call.** `ownerSigner()` returns the
  owner key while the hub belongs to it (a fresh hub) and the passkey's
  signers after the handover. Calls that a smart account must authorize go
  through a second simulation after signing, because a WebAuthn signature
  changes the transaction's resources.
- **The handover needs both signatures.** `transfer_ownership` calls
  `require_auth` on the old and the new owner, so the hub cannot be handed to
  an address that cannot sign, such as a typo.

## The guardian and key recovery

- **A second key for rules, a delay and a veto for money.** Hub v3 named a
  guardian. Rule changes (mandate, pockets, re-arming a venue, ownership, the
  guardian) need both keys. Payouts stay the owner's alone, so payroll does
  not wait on a second person, but each must be approved `notice` seconds
  before it is due, and the guardian can veto it until it is paid. A stolen
  passkey can then neither change the rules nor pay itself quietly.
- **Either key can be lost (hub v4).** With two keys and no way out, a lost
  guardian froze the rules and let it veto every payout forever. Now one key
  alone may propose a key change that waits out `recovery` (at least an hour,
  and at least the notice, so the other key always has time to answer).
- **The two proposals are not symmetric, on purpose.** The owner may replace
  or drop the guardian, and the guardian cannot stop it. The guardian may
  name a new owner, but the owner may withdraw that. So a stolen guardian key
  can never take the hub, and a lost guardian costs at most the delay. The
  price is honest: a passkey stolen outright (the owner has no copy) wins
  after the delay unless the guardian and the owner rotate it first. No
  two-key design can tell the real owner from a thief holding the same key;
  this one makes the thief wait in public.
- **Both keys overtake any proposal.** `set_guardian` and
  `transfer_ownership` need both keys, act at once, and withdraw whatever
  either key had proposed alone. Applying one proposal withdraws the other,
  because one of the two keys has just changed.
- **Anyone applies a due change.** The proposal was signed, public and timed
  from the moment it was made; who submits the last transaction adds nothing.
  A new key signs its own proposal, so a key change can never name an
  address that cannot sign.

## Moving to a new hub

- **No upgrade path, so no migration power either.** The hub is immutable,
  and a new version is a new contract with new spokes. `npm run migrate`
  moves the money with powers the owner already has: both keys set every
  band to zero, `evacuate` freezes moves and sends RECALL to every spoke,
  and once everything has landed, the passkey approves one payout of the
  vault to the new hub. It waits out the notice in public like any payout,
  and the guardian can veto it.
- **New spokes, same hub code.** When only the spokes change, the desk opens
  the next hub (`npm run desk -- reopen`): the owner is the owner from the
  first ledger on, and the desk and every other treasury stay as they are.
- **Agents stay on the hub they started with.** The relayer and the Pilot
  pin the hub at start, so deploying a new hub cannot take over half of a
  running agent's calls while the old hub still has money in flight.
- **Money that arrives without a hub event is still shown.** The old hub's
  payout, the first funding and any donation reach the vault as plain USDC
  transfers, so the hub emits nothing. The site, the console and the archive
  also ask RPC for USDC `transfer` events whose recipient is the hub, and
  drop the ones a venue sends (a withdrawal, already counted as a move). The
  Treasury Graph counts them as paid in.


## The yield venue

- **A mock on testnet, said plainly.** Blend's and DeFindex's testnet
  deployments use their own test USDC, not Circle's, so they cannot hold
  money that arrives through CCTP. The testnet venue is
  [contracts/venue-mock](../contracts/venue-mock/src/lib.rs): a fixed 5% a
  year, accrued linearly and paid from a reserve. Its admin can only cut the
  rate, to show the breaker. The hub depends on four calls (`deposit`,
  `withdraw`, `balance`, `rate`), which an adapter over a real lending market
  would provide.
- **Only the vault trades with a venue (`108`).** A venue is on Stellar, so a
  move between it and the vault completes in the same transaction, with no
  fee and no flight. Venue ↔ spoke would be a hidden two-leg move with a CCTP
  leg the laws would have to price; refusing it keeps the venue from being
  a bridge and keeps the ledger simple.
- **The hub authorizes exactly one transfer.** Before calling `deposit`, the
  hub calls `authorize_as_current_contract` for one `transfer(hub, venue,
  amount)`. A venue that tries to pull a different amount, or to send the
  money elsewhere, fails the authorization. The unit tests mock only the
  mover's signature, so they check this path for real.
- **The breaker is a high-water mark.** The hub records the venue's share
  rate when it registers the venue and after every move, and only lets the
  mark rise. A rate below the mark means the venue lost money: new deposits
  are refused (`414`) while withdrawals, payouts and `evacuate` still work.
  `state()` shows it as `impaired`, so the Pilot and the web app can see it
  without calling the venue.
- **A venue counts what the hub's shares are worth now.** `e` and `w` are
  both the venue's `balance(hub)`. A venue that does not answer counts as
  empty, so a broken venue can make the treasury look poorer, never richer.
- **Its band starts above zero.** With `lo = 0` the venue never wants money:
  once every pocket is inside its band, no move improves D, and the excess
  stays wherever it landed first (on testnet, Arc). With `lo = 5` the Pilot
  parks 5 USDC or more in the venue, and a payout ahead pulls money back from
  it first, because that is the move with no fee and a 5-second SLA.
- **A new hub.** The hub has no upgrade function, and each spoke stores the
  hub's address, so a new pocket kind meant hub v2 with six new spokes.
  Funding it did not need hub v1's money: the vault was filled with USDC
  bought on the testnet DEX (about 9 XLM per USDC). Hub v1, its spokes and its
  evidence stay in `deployments.json` under `history`.
- **The greedy search tries the route cap.** Without it, a venue whose band
  has more room than its cap was only ever offered dust moves. `bestMove` now
  also tries every candidate amount clipped to what the caps let through.
- **A known limit: a venue feeds the spokes only through the vault.** Each
  move must lower D by at least `epsilon` on its own. When the vault sits a
  hair below its band (tips are paid from the vault, so a push that closes a
  spoke's gap leaves it about one tip short), pulling from the venue gains
  less than `epsilon`, and pushing to a spoke gains nothing, so the treasury
  can stop with a spoke short while the venue holds money. Hub v2 hit this
  while filling its spokes (D stuck at 3 USDC); 4 more USDC in the vault
  freed it. A payout ahead never hits it, because it lifts the vault's band by
  the whole amount. A future hub could let a venue pay a push directly
  (withdraw and burn in one transaction).
