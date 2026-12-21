//! Types shared by the laws, the ledger and the contract.
//!
//! Units: every amount is USDC in stroops (7 decimals) unless a name ends in
//! `6` (CCTP's 6-decimal units). Weights are basis points (10_000 = 1.0).

use soroban_sdk::{contracttype, Address, BytesN, Symbol, Vec};

/// The owner's target for one pocket, plus its rail timing.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Band {
    /// Lower edge of the target band.
    pub lo: i128,
    /// Upper edge of the target band, or `UNBOUNDED` (-1).
    pub hi: i128,
    /// Hard minimum of landed money. Moves may never take the source below it.
    pub floor: i128,
    /// Weight of this pocket's deviation in D, in basis points.
    pub weight_bps: i128,
    /// Payouts due within this many seconds shift the whole band up.
    pub lead_secs: u64,
    /// Time budget for money to travel between this pocket and the hub.
    /// Zero for the vault. A move's deadline is now + sla(from) + sla(to).
    pub sla_secs: u64,
}

/// Global mandate parameters.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Params {
    /// Smallest amount a move may credit to its destination.
    pub min_move: i128,
    /// Smallest improvement of D a move must make, in (unweighted) stroops.
    pub epsilon: i128,
    /// A move must improve D by at least kappa times its worst-case fee.
    pub kappa: i128,
    /// Worst-case CCTP fees movers may spend per UTC day.
    pub fee_budget: i128,
    /// Tips that may be promised per UTC day.
    pub tip_budget: i128,
    /// Tip per unit of improvement, in parts per million of (gain / weight).
    pub tip_rate_ppm: i128,
    /// Largest tip for one move.
    pub tip_cap: i128,
}

/// A spoke contract on another CCTP chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpokeAddr {
    /// CCTP domain of the spoke's chain.
    pub domain: u32,
    /// The spoke contract, left-padded to 32 bytes.
    pub address: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PocketKind {
    /// The hub's own USDC balance on Stellar. Always pocket 0.
    Vault,
    /// A keyless spoke contract on another chain.
    Spoke(SpokeAddr),
    /// A yield venue on Stellar: an owner-approved contract with the venue
    /// interface (`venue.rs`). Money moves in and out in the same
    /// transaction, to and from the vault only.
    Venue(Address),
}

/// CCTP settings of the rail between the hub and one spoke.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Route {
    /// `max_fee` for burns from the hub to the spoke (stroops, multiple of 10).
    pub max_fee_out: i128,
    /// `max_fee` the spoke uses when it burns home (stroops, multiple of 10).
    pub max_fee_home: i128,
    /// Cap on money in flight to or from this spoke at any time.
    pub cap: i128,
}

/// One registered pocket.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pocket {
    pub name: Symbol,
    pub kind: PocketKind,
    pub band: Band,
    pub route: Route,
}

/// The hub's ledger for one spoke: its own cumulative counters plus the
/// spoke's receipt with the highest sequence number. All three snapshot
/// values are read by the spoke in one transaction, so a snapshot is always
/// consistent with itself (checked by experiments/ledger-model).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Default)]
pub struct Book {
    /// Sum of (amount - max_fee) of every burn the hub sent to this spoke.
    pub pushed_min: i128,
    /// Sum of every amount the hub commanded this spoke to send home.
    pub recalled: i128,
    /// Highest receipt sequence accepted so far.
    pub seq: u64,
    /// Spoke balance in that receipt.
    pub bal: i128,
    /// Sum of (amount - max_fee) of hub burns the spoke had completed.
    pub in_min_total: i128,
    /// Sum of amounts the spoke had burned home.
    pub out_total: i128,
    /// Ledger time of the last report the hub requested.
    pub last_report: u64,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Stage {
    /// Vault -> spoke burn, waiting for the spoke's receipt.
    Push,
    /// Spoke -> vault, waiting for `settle_inbound`.
    Recall,
    /// Spoke -> spoke, first hop (home to the hub) not settled yet.
    Hop1,
    /// Spoke -> spoke, second hop sent by `settle_inbound`, waiting for the receipt.
    Hop2,
}

/// Money in flight. Identified by our own id in `hook_data` (CCTP nonces are
/// assigned after the burn, so the contract cannot know them).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Flight {
    pub id: u64,
    pub stage: Stage,
    /// Logical source and final destination pockets.
    pub from: u32,
    pub to: u32,
    /// What left the source; for `Hop2`, what reached the hub and went on.
    pub amount: i128,
    /// Worst-case CCTP fee of the first and second hop.
    pub fee1: i128,
    pub fee2: i128,
    /// Ledger time after which the money stops counting (suspense) and the rail may be quarantined.
    pub deadline: u64,
    pub mover: Address,
    /// Tip promised to the mover if the money lands by the deadline.
    pub tip: i128,
}

/// Where an obligation pays.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Payee {
    /// A Stellar account or contract, paid by a plain transfer.
    Stellar(Address),
    /// An address on another CCTP chain, paid by a burn with Circle's Forwarding
    /// Service hook: Circle mints on the destination, no relayer needed.
    Cctp(SpokeAddr),
}

/// The only way money leaves the perimeter: an owner-approved payout, once or
/// on a schedule (a standing order: payroll, rent, a supplier).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Obligation {
    pub id: u64,
    pub payee: Payee,
    /// What the payee receives per instalment.
    pub amount: i128,
    /// CCTP + forwarding fee on top of `amount` (0 for Stellar payees).
    pub max_fee: i128,
    /// When the next instalment is due.
    pub due: u64,
    /// Seconds between instalments (0 for a one-off payout).
    pub every: u64,
    /// Instalments still to pay, the one due at `due` included (1 for a one-off).
    pub left: u32,
}

/// What is left of today's budgets.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Budget {
    pub day: u64,
    pub fee_left: i128,
    pub tip_left: i128,
}

/// What a move would do, or did.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Default)]
pub struct Quote {
    /// Amount leaving the source (rounded down to whole CCTP units).
    pub amount: i128,
    /// Worst-case fee of all hops.
    pub fee: i128,
    /// Amount credited to the destination: amount - fee.
    pub credit: i128,
    /// D_before - D_after, in weighted stroops.
    pub gain: i128,
    /// What the Convergence law demanded, in weighted stroops.
    pub required: i128,
    /// Tip promised if the money lands by the deadline.
    pub tip: i128,
    pub deadline: u64,
}

/// Result of `move_funds`. A rejected attempt is recorded on-chain (event)
/// and returned here; it changes no state.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MoveResult {
    pub accepted: bool,
    /// 0 when accepted, otherwise the law code that rejected the move.
    pub code: u32,
    /// Flight id (0 when rejected).
    pub id: u64,
    pub quote: Quote,
}

/// One pocket as the hub sees it now (view for console, agents and tests).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PocketView {
    pub index: u32,
    pub pocket: Pocket,
    /// Effective balance used for D.
    pub e: i128,
    /// Landed balance used for Capacity.
    pub w: i128,
    /// Payouts inside the lead window (amount + fee).
    pub owed: i128,
    /// Band shifted by `owed`: L = lo + owed, H = hi + owed (or UNBOUNDED).
    pub lo_eff: i128,
    pub hi_eff: i128,
    /// Weighted deviation from the band (this pocket's share of D).
    pub dev: i128,
    /// In-flight money past its deadline, no longer counted in `e`.
    pub suspense: i128,
    /// Overdue money `e` could not drop yet; the next credits here absorb it.
    pub backlog: i128,
    pub quarantined: bool,
    /// A venue whose share rate fell below the hub's mark, or that does not
    /// answer: the breaker refuses new money into it (414). Always false for
    /// the vault and spokes.
    pub impaired: bool,
    /// The hub's ledger for a spoke (all zero for the vault and venues).
    pub book: Book,
}

/// Full hub state (view).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HubState {
    pub now: u64,
    /// Distance to target, in weighted stroops.
    pub d: i128,
    pub pockets: Vec<PocketView>,
    pub flights: Vec<Flight>,
    pub obligations: Vec<Obligation>,
    pub params: Params,
    pub budget: Budget,
    pub frozen: bool,
    pub tips_owed: i128,
    pub vault_balance: i128,
    pub owner: Address,
    /// The second key, if the owner named one: it co-signs every change to
    /// the rules and the perimeter, and may veto a payout during its notice.
    pub guardian: Option<Address>,
    /// Seconds a payout must be approved ahead of its due time (0 without a guardian).
    pub notice: u64,
    /// Seconds a key change asked for by one key alone waits before it applies.
    pub recovery: u64,
    /// Pending key changes, at most one of each kind: the guardian's proposal
    /// of a new owner (a lost passkey), and the owner's of a new guardian or
    /// of none (a lost or hostile guardian).
    pub proposals: Vec<Proposal>,
}

/// A key change one key asked for alone. It applies at `at`, after the
/// recovery delay, unless it is withdrawn or both keys decide otherwise first.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    /// `owner` or `guardian`: which key it replaces.
    pub change: Symbol,
    /// The new owner, or the new guardian (`None` removes the guardian).
    pub key: Option<Address>,
    pub at: u64,
}

/// One pocket in a checkpoint: what it counts, and its band at that moment.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mark {
    pub pocket: Symbol,
    pub e: i128,
    pub lo: i128,
    pub hi: i128,
}
