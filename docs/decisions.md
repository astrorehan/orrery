# Design decisions

Each entry says what was decided and why. Entries marked **found by a test**
changed the design after a property test or model check failed on the
earlier version. The experiments these build on are in the hackathon
workspace (`experiments/`); the numbers quoted come from there.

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
while frozen.

**`PocketView.book` is a plain `Book`**, all zero for the vault. An
`Option<Book>` field inside a `contracttype` struct did not convert under the
SDK's test utilities.

## Spoke details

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

- **Ledger entries are kept alive on purpose.** Soroban archives an entry
  whose TTL runs out. The hub extends what it writes to 30 days, but a
  pocket's record is written only when the mandate changes, so a quiet
  treasury would lose its pockets to the archive a month after the last
  mandate. `npm run ttl -- 120` extends every entry the hub, the venue and
  the owner's account read (28 entries, no contract code runs), and
  `npm run ttl -- check` lists the days each has left. One transaction may
  pay at most about 429 XLM, and extending the hub's 76 KB of code by
  months costs more than that on testnet, so the script splits the batch
  and extends a costly entry halfway first. It ran on hub v4 on
  22 December: the testnet treasury stays readable until April 2027.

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
