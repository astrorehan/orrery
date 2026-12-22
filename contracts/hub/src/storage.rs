//! Storage layout and typed accessors.
//!
//! Instance storage holds the small, always-read state (config, mandate,
//! budgets, name and spoke indexes, quarantine bits). Persistent storage holds
//! per-pocket records, the bounded flight and obligation lists, and tips.

use crate::types::{Book, Budget, Flight, Obligation, Params, Pocket, Proposal, SpokeAddr};
use soroban_sdk::{contracttype, Address, BytesN, Env, Map, Symbol, Vec};

/// Rent has no fixed price: past the network's state target it can rise a
/// hundredfold in hours (testnet, 22 December 2026). So a call pays for time
/// only when an entry has less than about a day of ledgers left, and then for
/// two weeks. An entry nobody touches for longer is archived, not lost: the
/// next call restores it.
const TTL_THRESHOLD: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 241_920;

#[contracttype]
#[derive(Clone)]
pub enum Key {
    Owner,
    Usdc,
    Transmitter,
    Messenger,
    SelfId,
    Params,
    Budget,
    NextId,
    Count,
    Names,
    Spokes,
    Mask,
    Frozen,
    TipsOwed,
    Pocket(u32),
    Book(u32),
    Flights,
    Obligations,
    Tip(Address),
    /// Highest share rate seen for a venue pocket (the breaker's reference).
    VenueMark(u32),
    /// The second key, absent until the owner names one.
    Guardian,
    /// Seconds a payout must be approved ahead of its due time.
    Notice,
    /// Ledger time of the last checkpoint.
    Checkpoint,
    /// Seconds a key change made by one key alone waits.
    Recovery,
    /// The guardian's proposal of a new owner.
    ProposedOwner,
    /// The owner's proposal of a new guardian (or of none).
    ProposedGuardian,
}

fn inst<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key) -> Option<T> {
    env.storage().instance().get(k)
}

fn put_inst<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().instance().set(k, v);
}

fn pers<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key) -> Option<T> {
    env.storage().persistent().get(k)
}

fn put_pers<T: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().persistent().set(k, v);
    env.storage().persistent().extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// The instance, not the code: the code is one entry for every treasury, and
/// hundreds of times as large, so whoever called last would pay for them all.
/// Anyone can extend it on its own (`npm run ttl`).
pub fn bump_instance(env: &Env) {
    env.deployer().extend_ttl_for_contract_instance(env.current_contract_address(), TTL_THRESHOLD, TTL_EXTEND_TO);
}

pub fn owner(env: &Env) -> Address {
    inst(env, &Key::Owner).unwrap()
}
pub fn set_owner(env: &Env, a: &Address) {
    put_inst(env, &Key::Owner, a)
}
pub fn usdc(env: &Env) -> Address {
    inst(env, &Key::Usdc).unwrap()
}
pub fn transmitter(env: &Env) -> Address {
    inst(env, &Key::Transmitter).unwrap()
}
pub fn messenger(env: &Env) -> Address {
    inst(env, &Key::Messenger).unwrap()
}
pub fn self_id(env: &Env) -> BytesN<32> {
    inst(env, &Key::SelfId).unwrap()
}

pub fn init_config(env: &Env, owner: &Address, usdc: &Address, mt: &Address, tmm: &Address, self_id: &BytesN<32>) {
    put_inst(env, &Key::Owner, owner);
    put_inst(env, &Key::Usdc, usdc);
    put_inst(env, &Key::Transmitter, mt);
    put_inst(env, &Key::Messenger, tmm);
    put_inst(env, &Key::SelfId, self_id);
    put_inst(env, &Key::NextId, &1u64);
    put_inst(env, &Key::Count, &0u32);
    put_inst(env, &Key::Mask, &0u32);
    put_inst(env, &Key::Frozen, &false);
    put_inst(env, &Key::TipsOwed, &0i128);
    put_inst(env, &Key::Names, &Map::<Symbol, u32>::new(env));
    put_inst(env, &Key::Spokes, &Map::<SpokeAddr, u32>::new(env));
}

pub fn params(env: &Env) -> Params {
    inst(env, &Key::Params).unwrap()
}
pub fn set_params(env: &Env, p: &Params) {
    put_inst(env, &Key::Params, p)
}
pub fn budget(env: &Env) -> Option<Budget> {
    inst(env, &Key::Budget)
}
pub fn set_budget(env: &Env, b: &Budget) {
    put_inst(env, &Key::Budget, b)
}

/// Next flight or obligation id (one sequence for both, so ids never collide).
pub fn take_id(env: &Env) -> u64 {
    let id: u64 = inst(env, &Key::NextId).unwrap();
    put_inst(env, &Key::NextId, &(id + 1));
    id
}

pub fn count(env: &Env) -> u32 {
    inst(env, &Key::Count).unwrap()
}

pub fn names(env: &Env) -> Map<Symbol, u32> {
    inst(env, &Key::Names).unwrap()
}
pub fn spokes(env: &Env) -> Map<SpokeAddr, u32> {
    inst(env, &Key::Spokes).unwrap()
}

/// Append a pocket to the registry and index it.
pub fn add_pocket(env: &Env, p: &Pocket) -> u32 {
    let i = count(env);
    let mut n = names(env);
    n.set(p.name.clone(), i);
    put_inst(env, &Key::Names, &n);
    if let crate::types::PocketKind::Spoke(s) = &p.kind {
        let mut sp = spokes(env);
        sp.set(s.clone(), i);
        put_inst(env, &Key::Spokes, &sp);
        set_book(env, i, &Book::default());
    }
    set_pocket(env, i, p);
    put_inst(env, &Key::Count, &(i + 1));
    i
}

pub fn pocket(env: &Env, i: u32) -> Pocket {
    pers(env, &Key::Pocket(i)).unwrap()
}
pub fn set_pocket(env: &Env, i: u32, p: &Pocket) {
    put_pers(env, &Key::Pocket(i), p)
}
pub fn book(env: &Env, i: u32) -> Book {
    pers(env, &Key::Book(i)).unwrap_or_default()
}
pub fn set_book(env: &Env, i: u32, b: &Book) {
    put_pers(env, &Key::Book(i), b)
}

pub fn mask(env: &Env) -> u32 {
    inst(env, &Key::Mask).unwrap()
}
pub fn set_mask(env: &Env, m: u32) {
    put_inst(env, &Key::Mask, &m)
}
pub fn frozen(env: &Env) -> bool {
    inst(env, &Key::Frozen).unwrap()
}
pub fn set_frozen(env: &Env, f: bool) {
    put_inst(env, &Key::Frozen, &f)
}

pub fn flights(env: &Env) -> Vec<Flight> {
    pers(env, &Key::Flights).unwrap_or(Vec::new(env))
}
pub fn set_flights(env: &Env, f: &Vec<Flight>) {
    put_pers(env, &Key::Flights, f)
}
pub fn obligations(env: &Env) -> Vec<Obligation> {
    pers(env, &Key::Obligations).unwrap_or(Vec::new(env))
}
pub fn set_obligations(env: &Env, o: &Vec<Obligation>) {
    put_pers(env, &Key::Obligations, o)
}

pub fn venue_mark(env: &Env, i: u32) -> i128 {
    pers(env, &Key::VenueMark(i)).unwrap_or(0)
}
pub fn set_venue_mark(env: &Env, i: u32, rate: i128) {
    put_pers(env, &Key::VenueMark(i), &rate)
}

pub fn tips_owed_total(env: &Env) -> i128 {
    inst(env, &Key::TipsOwed).unwrap()
}
pub fn tip_of(env: &Env, mover: &Address) -> i128 {
    pers(env, &Key::Tip(mover.clone())).unwrap_or(0)
}
/// Credit (positive) or clear (negative) a mover's tips, keeping the total.
pub fn add_tip(env: &Env, mover: &Address, delta: i128) {
    let total = tips_owed_total(env) + delta;
    put_inst(env, &Key::TipsOwed, &total);
    let mine = tip_of(env, mover) + delta;
    let k = Key::Tip(mover.clone());
    if mine == 0 {
        env.storage().persistent().remove(&k);
    } else {
        put_pers(env, &k, &mine);
    }
}

pub fn guardian(env: &Env) -> Option<Address> {
    inst(env, &Key::Guardian)
}
pub fn set_guardian(env: &Env, g: &Option<Address>) {
    match g {
        Some(a) => put_inst(env, &Key::Guardian, a),
        None => env.storage().instance().remove(&Key::Guardian),
    }
}
pub fn notice(env: &Env) -> u64 {
    inst(env, &Key::Notice).unwrap_or(0)
}
pub fn set_notice(env: &Env, secs: u64) {
    put_inst(env, &Key::Notice, &secs)
}
pub fn recovery(env: &Env) -> u64 {
    inst(env, &Key::Recovery).unwrap_or(0)
}
pub fn set_recovery(env: &Env, secs: u64) {
    put_inst(env, &Key::Recovery, &secs)
}
/// The pending change of the owner (`owner == true`) or of the guardian.
pub fn proposal(env: &Env, owner: bool) -> Option<Proposal> {
    inst(env, if owner { &Key::ProposedOwner } else { &Key::ProposedGuardian })
}
pub fn set_proposal(env: &Env, owner: bool, p: &Option<Proposal>) {
    let k = if owner { Key::ProposedOwner } else { Key::ProposedGuardian };
    match p {
        Some(p) => put_inst(env, &k, p),
        None => env.storage().instance().remove(&k),
    }
}
pub fn last_checkpoint(env: &Env) -> u64 {
    inst(env, &Key::Checkpoint).unwrap_or(0)
}
pub fn set_last_checkpoint(env: &Env, at: u64) {
    put_inst(env, &Key::Checkpoint, &at)
}
