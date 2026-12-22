//! The desk's types. `Party` and `SpokeAddr` are encoded exactly like the
//! hub's `Payee` and `SpokeAddr`, so a payee passes through unchanged.
//! Amounts are USDC in stroops (7 decimals).

use soroban_sdk::{contracttype, Address, BytesN, Map, String, Symbol, Val, Vec};

/// An address on another CCTP chain, left-padded to 32 bytes.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpokeAddr {
    pub domain: u32,
    pub address: BytesN<32>,
}

/// Someone who gives or is paid: on Stellar, or on another CCTP chain.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Party {
    Stellar(Address),
    Cctp(SpokeAddr),
}

/// What a treasury says about itself.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Card {
    pub name: String,
    /// What the money is for, in a sentence ("" to leave it out).
    pub about: String,
    /// The site knows `pool` (chipping in for something), `prizes` (sponsors
    /// put in, winners are paid) and `cash` (a group's running money).
    pub kind: Symbol,
    /// What it hopes to collect (0 for no goal).
    pub goal: i128,
}

/// One line of a plan: what the hub's `approve_obligation` or
/// `approve_standing_order` takes, and a label.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payout {
    pub label: String,
    pub payee: Party,
    pub amount: i128,
    /// CCTP and forwarding fee on top of `amount` (0 for a payee on Stellar).
    pub max_fee: i128,
    /// When it is due, or 0 for as soon as the treasury's notice allows.
    pub due: u64,
    /// Seconds between instalments, and how many (1 for a one-off payout).
    pub every: u64,
    pub count: u32,
}

/// Someone who put money in, and how much in all.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Giver {
    pub who: Party,
    pub name: String,
    pub total: i128,
    /// When they last gave.
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Givers {
    /// Largest first.
    pub list: Vec<Giver>,
    /// What givers no longer on the list gave.
    pub others: i128,
}

/// A treasury at one ledger.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Page {
    /// The hub's `state()`, as it returned it.
    pub state: Map<Symbol, Val>,
    pub card: Card,
    pub givers: Givers,
    /// Labels of the open payouts, by id.
    pub labels: Map<u64, String>,
}

#[contracttype]
#[derive(Clone)]
pub(crate) enum Key {
    /// The wasm every treasury is created from.
    Hub,
    Usdc,
    Transmitter,
    Messenger,
    /// Treasuries served, and each one by number.
    Count,
    Nth(u32),
    Card(Address),
    Givers(Address),
    Label(Address, u64),
}
