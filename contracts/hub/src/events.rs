//! Events are the hub's public record. The console, the relayer, the Pilot
//! and the challenge leaderboard read them with RPC `getEvents`.

use crate::types::{Params, Payee, PocketKind};
use soroban_sdk::{contractevent, Address, BytesN, Symbol};

/// A move the laws accepted.
#[contractevent(topics = ["moved"], data_format = "map")]
pub struct Moved {
    #[topic]
    pub mover: Address,
    pub id: u64,
    pub from: Symbol,
    pub to: Symbol,
    pub amount: i128,
    pub fee: i128,
    pub credit: i128,
    pub gain: i128,
    pub tip: i128,
    pub deadline: u64,
}

/// A move the laws refused. Recorded on-chain so every failed attempt, and
/// the law that stopped it, is public.
#[contractevent(topics = ["rejected"], data_format = "map")]
pub struct Rejected {
    #[topic]
    pub mover: Address,
    #[topic]
    pub code: u32,
    pub from: Symbol,
    pub to: Symbol,
    pub amount: i128,
}

/// Money in flight arrived where it was going.
#[contractevent(topics = ["landed"], data_format = "map")]
pub struct Landed {
    #[topic]
    pub id: u64,
    pub pocket: Symbol,
    pub on_time: bool,
    pub tip: i128,
}

/// `settle_inbound` sent the second hop of a spoke-to-spoke move, in the same
/// transaction that received the first.
#[contractevent(topics = ["forwarded"], data_format = "map")]
pub struct Forwarded {
    #[topic]
    pub id: u64,
    pub to: Symbol,
    pub amount: i128,
    pub max_fee: i128,
}

/// A spoke-to-spoke move stopped in the vault (route quarantined, or too
/// little arrived to pay the second hop's fee).
#[contractevent(topics = ["redirected"], data_format = "map")]
pub struct Redirected {
    #[topic]
    pub id: u64,
    pub intended: Symbol,
    pub received: i128,
}

/// A spoke receipt was accepted (`fresh` when it became the new snapshot).
#[contractevent(topics = ["receipt"], data_format = "map")]
pub struct ReceiptIn {
    #[topic]
    pub pocket: Symbol,
    pub seq: u64,
    pub id: u64,
    pub bal: i128,
    pub in_min_total: i128,
    pub out_total: i128,
    pub fresh: bool,
}

/// Money minted to the hub that is not a flight of ours: a donation or a
/// customer payment burned straight to the hub.
#[contractevent(topics = ["inflow"], data_format = "map")]
pub struct Inflow {
    pub source_domain: u32,
    pub sender: BytesN<32>,
    pub amount: i128,
}

/// The circuit breaker opened a rail. `reason` is one of:
/// `late` (a flight on this rail missed its deadline, see `flag_overdue`),
/// `no_cmd` (the spoke burned home without a command of ours),
/// `amount` (a burn home differs from the amount commanded),
/// `overclaim` (a receipt counts more than the hub ever sent or recalled).
#[contractevent(topics = ["quarantined"], data_format = "map")]
pub struct Quarantined {
    #[topic]
    pub pocket: Symbol,
    pub reason: Symbol,
    pub flight: u64,
}

#[contractevent(topics = ["unquarantined"], data_format = "map")]
pub struct Unquarantined {
    #[topic]
    pub pocket: Symbol,
}

#[contractevent(topics = ["obligation"], data_format = "map")]
pub struct ObligationApproved {
    #[topic]
    pub id: u64,
    pub payee: Payee,
    pub amount: i128,
    pub max_fee: i128,
    pub due: u64,
}

#[contractevent(topics = ["paid"], data_format = "map")]
pub struct Paid {
    #[topic]
    pub id: u64,
    pub payee: Payee,
    pub amount: i128,
    pub max_fee: i128,
}

#[contractevent(topics = ["cancelled"], data_format = "map")]
pub struct Cancelled {
    #[topic]
    pub id: u64,
}

#[contractevent(topics = ["tip_claimed"], data_format = "map")]
pub struct TipClaimed {
    #[topic]
    pub mover: Address,
    pub amount: i128,
}

#[contractevent(topics = ["mandate"], data_format = "map")]
pub struct MandateSet {
    pub params: Params,
}

#[contractevent(topics = ["pocket"], data_format = "map")]
pub struct PocketRegistered {
    #[topic]
    pub name: Symbol,
    pub index: u32,
    pub kind: PocketKind,
}

#[contractevent(topics = ["report_requested"], data_format = "map")]
pub struct ReportRequested {
    #[topic]
    pub pocket: Symbol,
}

#[contractevent(topics = ["frozen"], data_format = "map")]
pub struct FreezeSet {
    pub frozen: bool,
}

/// The owner pulled a spoke's landed money home, outside the laws.
#[contractevent(topics = ["evacuated"], data_format = "map")]
pub struct Evacuated {
    #[topic]
    pub pocket: Symbol,
    pub id: u64,
    pub amount: i128,
}

/// A fast (unfinalized) message: shown as provisional, never booked.
#[contractevent(topics = ["provisional"], data_format = "map")]
pub struct Provisional {
    #[topic]
    pub pocket: Symbol,
    pub finality: u32,
}

#[contractevent(topics = ["owner"], data_format = "map")]
pub struct OwnerChanged {
    pub owner: Address,
}
