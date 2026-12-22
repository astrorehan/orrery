//! The part of the hub's interface the desk uses, and the rules a new treasury
//! starts with. The tests run against the hub's deployed wasm, so a drift from
//! `contracts/hub` fails them.

use crate::types::Party;
use soroban_sdk::{contractclient, contracttype, Bytes, Env, Map, Symbol, Val};

#[allow(dead_code)]
#[contractclient(name = "HubClient")]
pub trait Hub {
    fn approve_obligation(env: Env, payee: Party, amount: i128, max_fee: i128, due: u64) -> u64;
    fn approve_standing_order(env: Env, payee: Party, amount: i128, max_fee: i128, first_due: u64, every: u64, count: u32) -> u64;
    fn execute_obligation(env: Env, id: u64);
    fn settle_inbound(env: Env, message: Bytes, attestation: Bytes) -> i128;
    fn state(env: Env) -> Map<Symbol, Val>;
}

/// The hub's `Band`.
#[contracttype]
#[derive(Clone)]
pub struct Band {
    pub lo: i128,
    pub hi: i128,
    pub floor: i128,
    pub weight_bps: i128,
    pub lead_secs: u64,
    pub sla_secs: u64,
}

/// The hub's `Params`.
#[contracttype]
#[derive(Clone)]
pub struct Params {
    pub min_move: i128,
    pub epsilon: i128,
    pub kappa: i128,
    pub fee_budget: i128,
    pub tip_budget: i128,
    pub tip_rate_ppm: i128,
    pub tip_cap: i128,
}

/// The vault may hold any amount. Its lead time is the longest a hub takes, 30
/// days, so `state().d` is what the treasury still lacks for every payout due
/// in the next 30 days.
pub fn vault_band() -> Band {
    Band { lo: 0, hi: -1, floor: 0, weight_bps: 10_000, lead_secs: 30 * 24 * 3600, sla_secs: 0 }
}

/// With one pocket nothing can be moved, so no fees or tips are budgeted. The
/// owner sets them with `set_mandate` when it registers a second pocket.
pub fn params() -> Params {
    Params { min_move: 1_000_000, epsilon: 100_000, kappa: 10, fee_budget: 0, tip_budget: 0, tip_rate_ppm: 0, tip_cap: 0 }
}
