//! What the desk writes to the ledger. Each event names the treasury first, so
//! one filter follows one treasury.

use crate::types::Party;
use soroban_sdk::{contractevent, Address, String, Symbol};

#[contractevent(topics = ["opened"], data_format = "map")]
pub struct Opened {
    #[topic]
    pub treasury: Address,
    #[topic]
    pub owner: Address,
    pub name: String,
    pub kind: Symbol,
    pub goal: i128,
}

/// The owner rewrote the card.
#[contractevent(topics = ["described"], data_format = "map")]
pub struct Described {
    #[topic]
    pub treasury: Address,
    pub name: String,
    pub kind: Symbol,
    pub goal: i128,
}

/// A contribution, with the name given with it ("" for none).
#[contractevent(topics = ["put_in"], data_format = "map")]
pub struct PutIn {
    #[topic]
    pub treasury: Address,
    pub who: Party,
    pub name: String,
    pub amount: i128,
}

/// A payout got its label ("" removes one).
#[contractevent(topics = ["labelled"], data_format = "map")]
pub struct Labelled {
    #[topic]
    pub treasury: Address,
    #[topic]
    pub id: u64,
    pub label: String,
}
