//! The cross-chain ledger as pure functions: how the hub turns its own
//! counters, the spokes' receipts and the flights in the air into the two
//! numbers the laws need per pocket, `e` (for D) and `w` (for Capacity).
//!
//! The rules come from model checking (experiments/ledger-model), which found a
//! bug in every simpler design:
//! - In-flight money is *counted* from cumulative counters, never deleted per
//!   id: receipts may arrive in any order, and per-id deletion double counts.
//! - In-flight money is valued at amount - max_fee (Circle may take the whole
//!   max fee), so the hub never counts more than will arrive.
//! - Capacity uses landed money only (`w`), so a move never spends money that
//!   is still travelling.
//! - A spoke-to-spoke move is credited to its final destination at
//!   a - fee1 - fee2 from the start; if that route is quarantined while the
//!   money is on its first hop, the credit moves to the vault (a - fee1).
//! - Money past its deadline stops counting in `e` until it lands (suspense),
//!   so a stalled transfer cannot hide a payout's need
//!   (experiments/convergence-sim/stall.py).
//! - Suspense never takes `e` below `w`. The overdue money it could not remove
//!   (the backlog) is removed from the next credits to the pocket, and the
//!   laws value a move's credit after that, so the gain a move claims is the
//!   real change of D (found by the world property tests, see `Balances`).

use crate::types::{Book, Flight, Stage};

pub const VAULT: u32 = 0;

/// The pocket a flight is credited to right now, and at what value.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Credit {
    pub pocket: u32,
    pub value: i128,
    /// True when the value is already inside the destination spoke's counters
    /// (`pushed_min - in_min_total`); the flight then only matters for suspense.
    pub in_counters: bool,
}

/// Where and how much a flight counts, given which pockets are quarantined.
pub fn credit_of(f: &Flight, quarantined: impl Fn(u32) -> bool) -> Credit {
    match f.stage {
        Stage::Push => Credit { pocket: f.to, value: f.amount - f.fee1, in_counters: true },
        Stage::Hop2 => Credit { pocket: f.to, value: f.amount - f.fee2, in_counters: true },
        Stage::Recall => Credit { pocket: VAULT, value: f.amount - f.fee1, in_counters: false },
        Stage::Hop1 => {
            if quarantined(f.to) {
                // The second hop will not leave: the money stops in the vault.
                Credit { pocket: VAULT, value: f.amount - f.fee1, in_counters: false }
            } else {
                Credit { pocket: f.to, value: f.amount - f.fee1 - f.fee2, in_counters: false }
            }
        }
    }
}

/// `(e, w)` of a spoke from its book alone (before routed money and suspense).
///
///   reserved = recalled - out_total            commanded home, not executed yet
///   w        = bal - reserved                  landed and free to move
///   e        = w + (pushed_min - in_min_total) plus hub pushes still in flight
pub fn spoke_base(book: &Book) -> (i128, i128) {
    let reserved = book.recalled - book.out_total;
    let w = book.bal - reserved;
    let e = w + (book.pushed_min - book.in_min_total);
    (e, w)
}

/// A pocket's final numbers.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Default)]
pub struct Balances {
    pub e: i128,
    pub w: i128,
    /// In-flight money past its deadline, removed from `e`.
    pub suspense: i128,
    /// Overdue money not removed from `e` because `e` never goes below `w`.
    ///
    /// This happens when a later receipt already counts a push as landed while
    /// the push's own receipt is held back (anyone may relay, or not relay,
    /// any message). The hub cannot tell which pushes the snapshot includes, so
    /// it removes the overdue value from the next money credited here: a new
    /// credit `c` raises `e` by `c - min(c, backlog)`.
    pub backlog: i128,
}

/// Combine a pocket's base numbers with the flights that touch it.
///
/// `base` is `(e, w)` before flights: for the vault, its USDC balance minus
/// tips owed (both equal); for a spoke, `spoke_base(book)`.
/// Suspense never takes `e` below `w`: if a later receipt already shows money
/// as landed while its own receipt is still on the way, the counters have
/// dropped it from `e` and it must not be removed twice.
pub fn balances<I>(pocket: u32, base: (i128, i128), flights: I, now: u64, quarantined: impl Fn(u32) -> bool + Copy) -> Balances
where
    I: IntoIterator<Item = Flight>,
{
    let (mut e, w) = base;
    let mut overdue = 0i128;
    for f in flights {
        let c = credit_of(&f, quarantined);
        if c.pocket != pocket {
            continue;
        }
        if !c.in_counters {
            e += c.value;
        }
        if now > f.deadline {
            overdue += c.value;
        }
    }
    let room = if e > w { e - w } else { 0 };
    let suspense = if overdue < room { overdue } else { room };
    Balances { e: e - suspense, w, suspense, backlog: overdue - suspense }
}

/// Money currently in flight to or from `pocket` (gross amounts), for the
/// per-route in-flight cap.
pub fn in_flight_through<I>(pocket: u32, flights: I) -> i128
where
    I: IntoIterator<Item = Flight>,
{
    let mut sum = 0i128;
    for f in flights {
        let touches = match f.stage {
            Stage::Push | Stage::Hop2 => f.to == pocket,
            Stage::Recall => f.from == pocket,
            Stage::Hop1 => f.from == pocket || f.to == pocket,
        };
        if touches {
            sum += f.amount;
        }
    }
    sum
}

/// Which rail a late flight indicts: the one the money is waiting on.
pub fn late_rail(f: &Flight) -> u32 {
    match f.stage {
        Stage::Push | Stage::Hop2 => f.to,
        Stage::Recall | Stage::Hop1 => f.from,
    }
}

/// Round an amount down to whole CCTP units: CCTP carries 6 decimals and
/// Stellar USDC has 7, so the 7th decimal stays with the sender.
pub fn whole_units(amount: i128) -> i128 {
    amount - amount.rem_euclid(10)
}
