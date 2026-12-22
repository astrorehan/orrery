#![no_std]
//! # Orrery desk
//!
//! The front desk: what people need around a treasury, kept outside it. The
//! hub knows amounts, addresses and dates. The desk adds the words, and saves
//! signatures:
//!
//! - `open` creates a treasury (a new hub) and writes its card: a name, what
//!   the money is for, and a goal.
//! - `put_in` takes a contribution to a treasury and writes down who gave it;
//!   `settle` does the same for USDC burned to it on another chain.
//! - `plan` approves a whole list of payouts, each with a label, with one
//!   signature, and pays at once the ones that are for now.
//! - `pay` sends several due payouts at once. Anyone may call it, as anyone
//!   may send each of them on the hub.
//!
//! **It handles no money, and no treasury trusts it.** A contribution goes from
//! the giver to the treasury in one transfer. A payout is approved by the hub,
//! which asks for its owner's signature as it always does: the desk can only
//! pass on what the owner signed. Without the desk a treasury works the same,
//! only without names. (USDC sent to the desk's own address is lost: nothing
//! here can send it on.)
//!
//! The desk speaks only to treasuries it opened itself (and to those named
//! when it was deployed). Each is the hub's one wasm, and a hub cannot change
//! its code, so nobody is lured into signing for a look-alike.

mod errors;
mod events;
mod hub;
mod types;

#[cfg(test)]
extern crate std;
#[cfg(test)]
mod test;

pub use errors::Error;
pub use types::*;

use hub::HubClient;
use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{contract, contractimpl, token, Address, Bytes, BytesN, ContractExecutable, Env, IntoVal, Map, String, Symbol, TryFromVal, Val, Vec};

/// Longest name of a treasury, name of a giver, and label of a payout, in bytes.
pub const NAME_MAX: u32 = 48;
/// Longest sentence about what a treasury is for, in bytes.
pub const ABOUT_MAX: u32 = 160;
/// Payouts one call may approve, or send (a hub holds 32 open ones).
pub const PLAN_MAX: u32 = 16;
/// Givers a treasury's page lists. Past that, the smallest is folded into `others`.
pub const GIVERS_MAX: u32 = 64;
/// Hook data that carries a giver's name on a CCTP burn: this, then the name.
pub const NAME_HOOK: [u8; 4] = *b"name";

/// CCTP V2: the source domain, the burner, and the hook data in a burn message
/// (the same offsets as the hub's cctp.rs).
const SOURCE_DOMAIN_AT: u32 = 4;
const BURNER_AT: u32 = 248;
const HOOK_AT: u32 = 376;

/// The hub's rule (its storage.rs): time is paid for when less than about a
/// day of ledgers is left, and then for two weeks.
const TTL_THRESHOLD: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 241_920;

#[contract]
pub struct Desk;

#[contractimpl]
impl Desk {
    /// `hub` is the wasm every treasury is created from; the other three are
    /// the addresses each hub is built with. `known` are treasuries that were
    /// deployed before this desk, with their cards.
    pub fn __constructor(env: Env, hub: BytesN<32>, usdc: Address, transmitter: Address, messenger: Address, known: Vec<(Address, Card)>) -> Result<(), Error> {
        put(&env, &Key::Hub, &hub);
        put(&env, &Key::Usdc, &usdc);
        put(&env, &Key::Transmitter, &transmitter);
        put(&env, &Key::Messenger, &messenger);
        put(&env, &Key::Count, &0u32);
        for (treasury, card) in known {
            check_card(&card)?;
            add_treasury(&env, &treasury, &card);
        }
        bump(&env);
        Ok(())
    }

    /// Open a treasury owned by `owner`: a new hub with one pocket, the vault
    /// on Stellar, and nobody else in it. The address depends on the owner and
    /// `salt`, so no one can take it first.
    pub fn open(env: Env, owner: Address, salt: BytesN<32>, card: Card) -> Result<Address, Error> {
        owner.require_auth();
        check_card(&card)?;
        let mut seed = owner.clone().to_xdr(&env);
        seed.append(&Bytes::from(salt));
        let hub: BytesN<32> = get(&env, &Key::Hub);
        let args = (
            owner.clone(),
            get::<Address>(&env, &Key::Usdc),
            get::<Address>(&env, &Key::Transmitter),
            get::<Address>(&env, &Key::Messenger),
            hub::vault_band(),
            hub::params(),
        );
        let treasury = env.deployer().with_current_contract(env.crypto().sha256(&seed)).deploy_contract(ContractExecutable::Wasm(hub), args);
        add_treasury(&env, &treasury, &card);
        events::Opened { treasury: treasury.clone(), owner, name: card.name, kind: card.kind, goal: card.goal }.publish(&env);
        bump(&env);
        Ok(treasury)
    }

    /// Rewrite a treasury's card. Only its owner may, as the hub names it now.
    pub fn describe(env: Env, treasury: Address, card: Card) -> Result<(), Error> {
        owner_of(&known(&env, &treasury)?).require_auth();
        check_card(&card)?;
        put_long(&env, &Key::Card(treasury.clone()), &card);
        events::Described { treasury, name: card.name, kind: card.kind, goal: card.goal }.publish(&env);
        Ok(())
    }

    /// Put `amount` USDC into a treasury, in the giver's name. The money goes
    /// from `from` to the treasury in one transfer and never rests here.
    pub fn put_in(env: Env, from: Address, treasury: Address, amount: i128, name: String) -> Result<(), Error> {
        from.require_auth();
        known(&env, &treasury)?;
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        check_text(&name, NAME_MAX)?;
        token::Client::new(&env, &get(&env, &Key::Usdc)).transfer(&from, &treasury, &amount);
        write_down(&env, &treasury, Party::Stellar(from), name, amount);
        Ok(())
    }

    /// The owner blanks the name a giver chose, for a page open to anyone's
    /// words. What they gave stays.
    pub fn unname(env: Env, treasury: Address, who: Party) -> Result<(), Error> {
        owner_of(&known(&env, &treasury)?).require_auth();
        let mut g = givers_of(&env, &treasury);
        if let Some(i) = g.list.iter().position(|x| x.who == who) {
            let mut giver = g.list.get_unchecked(i as u32);
            giver.name = String::from_str(&env, "");
            g.list.set(i as u32, giver);
            put_long(&env, &Key::Givers(treasury), &g);
        }
        Ok(())
    }

    /// Complete a CCTP burn addressed to a treasury, in the name its hook data
    /// carries (`NAME_HOOK`, then the name). The hub checks the message and
    /// Circle's attestation; anyone may bring them. A burn from one of the
    /// treasury's own spokes is its own money coming home, not a gift.
    pub fn settle(env: Env, treasury: Address, message: Bytes, attestation: Bytes) -> Result<i128, Error> {
        let hub = known(&env, &treasury)?;
        if message.len() < HOOK_AT {
            return Err(Error::BadMessage);
        }
        let amount = hub.settle_inbound(&message, &attestation);
        let mut domain = [0u8; 4];
        message.slice(SOURCE_DOMAIN_AT..SOURCE_DOMAIN_AT + 4).copy_into_slice(&mut domain);
        let mut burner = [0u8; 32];
        message.slice(BURNER_AT..BURNER_AT + 32).copy_into_slice(&mut burner);
        let from = SpokeAddr { domain: u32::from_be_bytes(domain), address: BytesN::from_array(&env, &burner) };
        if !is_spoke(&env, &hub, &from) {
            write_down(&env, &treasury, Party::Cctp(from), name_in(&message.slice(HOOK_AT..)), amount);
        }
        Ok(amount)
    }

    /// Approve a list of payouts with one signature, the owner's. The hub asks
    /// for it on each of them, and refuses the lot if one is refused. A payout
    /// with `due` 0 is for now: due as soon as the treasury's notice allows, and
    /// paid right here if it asks for none.
    pub fn plan(env: Env, treasury: Address, payouts: Vec<Payout>) -> Result<Vec<u64>, Error> {
        let hub = known(&env, &treasury)?;
        let state = hub.state();
        field::<Address>(&env, &state, "owner").unwrap().require_auth();
        let notice: u64 = field(&env, &state, "notice").unwrap();
        if payouts.is_empty() || payouts.len() > PLAN_MAX {
            return Err(Error::BadPlan);
        }
        let mut ids = Vec::new(&env);
        for p in payouts {
            check_text(&p.label, NAME_MAX)?;
            let id = match p.count {
                0 => return Err(Error::BadPlan),
                1 => hub.approve_obligation(&p.payee, &p.amount, &p.max_fee, &p.due),
                _ => hub.approve_standing_order(&p.payee, &p.amount, &p.max_fee, &p.due, &p.every, &p.count),
            };
            set_label(&env, &treasury, id, p.label);
            if p.due == 0 && notice == 0 {
                hub.execute_obligation(&id);
            }
            ids.push_back(id);
        }
        Ok(ids)
    }

    /// Send several due payouts in one transaction, and return the ones sent.
    /// Anyone may call it: whom and how much was the owner's decision. One that
    /// cannot be paid (not due, not funded, a payee without a USDC trustline)
    /// stays planned and does not hold up the others.
    pub fn pay(env: Env, treasury: Address, ids: Vec<u64>) -> Result<Vec<u64>, Error> {
        let hub = known(&env, &treasury)?;
        if ids.len() > PLAN_MAX {
            return Err(Error::BadPlan);
        }
        let mut paid = Vec::new(&env);
        for id in ids {
            if hub.try_execute_obligation(&id).is_ok() {
                paid.push_back(id);
            }
        }
        Ok(paid)
    }

    /// Label a payout approved without the desk, or change a label. Owner only.
    pub fn label(env: Env, treasury: Address, id: u64, label: String) -> Result<(), Error> {
        owner_of(&known(&env, &treasury)?).require_auth();
        check_text(&label, NAME_MAX)?;
        set_label(&env, &treasury, id, label);
        Ok(())
    }

    /// Everything a treasury's page shows, read at one ledger: the hub's
    /// `state()`, the card, the givers, and the labels of the open payouts.
    pub fn page(env: Env, treasury: Address) -> Result<Page, Error> {
        let hub = known(&env, &treasury)?;
        let state = hub.state();
        let mut labels = Map::new(&env);
        if let Some(open) = field::<Vec<Map<Symbol, Val>>>(&env, &state, "obligations") {
            for o in open {
                if let Some(id) = field::<u64>(&env, &o, "id") {
                    if let Some(label) = env.storage().persistent().get(&Key::Label(treasury.clone(), id)) {
                        labels.set(id, label);
                    }
                }
            }
        }
        Ok(Page { state, card: get_long(&env, &Key::Card(treasury.clone())), givers: givers_of(&env, &treasury), labels })
    }

    /// The labels of these payouts, open or paid ("" for one without).
    pub fn labels(env: Env, treasury: Address, ids: Vec<u64>) -> Vec<String> {
        let mut out = Vec::new(&env);
        for id in ids {
            out.push_back(env.storage().persistent().get(&Key::Label(treasury.clone(), id)).unwrap_or(String::from_str(&env, "")));
        }
        out
    }

    /// The treasuries this desk serves, oldest first: how a keeper finds the
    /// payouts that are due without asking anyone.
    pub fn treasuries(env: Env, from: u32, limit: u32) -> Vec<Address> {
        let count: u32 = get(&env, &Key::Count);
        let mut out = Vec::new(&env);
        for i in from..count.min(from.saturating_add(limit)) {
            out.push_back(get_long(&env, &Key::Nth(i)));
        }
        out
    }

    /// How many treasuries this desk serves.
    pub fn count(env: Env) -> u32 {
        get(&env, &Key::Count)
    }
}

// ----------------------------------------------------------------------
// Treasuries
// ----------------------------------------------------------------------

/// The hub at `treasury`, if this desk serves it. Every call keeps the desk and
/// that treasury's card from expiring.
fn known(env: &Env, treasury: &Address) -> Result<HubClient<'static>, Error> {
    let card = Key::Card(treasury.clone());
    if !env.storage().persistent().has(&card) {
        return Err(Error::UnknownTreasury);
    }
    env.storage().persistent().extend_ttl(&card, TTL_THRESHOLD, TTL_EXTEND_TO);
    bump(env);
    Ok(HubClient::new(env, treasury))
}

fn add_treasury(env: &Env, treasury: &Address, card: &Card) {
    let i: u32 = get(env, &Key::Count);
    put_long(env, &Key::Card(treasury.clone()), card);
    put_long(env, &Key::Nth(i), treasury);
    put(env, &Key::Count, &(i + 1));
}

/// Who owns the treasury now, as its hub says.
fn owner_of(hub: &HubClient) -> Address {
    field(&hub.env, &hub.state(), "owner").unwrap()
}

/// Is this one of the treasury's own pockets on another chain?
fn is_spoke(env: &Env, hub: &HubClient, at: &SpokeAddr) -> bool {
    let pockets: Vec<Map<Symbol, Val>> = field(env, &hub.state(), "pockets").unwrap();
    pockets.iter().any(|view| {
        // A spoke's kind is `["Spoke", { domain, address }]`, as `Party::Cctp` is but for its tag.
        let kind: Vec<Val> = field(env, &field::<Map<Symbol, Val>>(env, &view, "pocket").unwrap(), "kind").unwrap();
        kind.get(1).and_then(|v| SpokeAddr::try_from_val(env, &v).ok()).as_ref() == Some(at)
    })
}

/// One field of a contract struct, which the host passes as a map.
fn field<T: TryFromVal<Env, Val>>(env: &Env, map: &Map<Symbol, Val>, name: &str) -> Option<T> {
    map.get(Symbol::new(env, name)).and_then(|v| T::try_from_val(env, &v).ok())
}

// ----------------------------------------------------------------------
// Words
// ----------------------------------------------------------------------

fn check_card(card: &Card) -> Result<(), Error> {
    if card.name.is_empty() || card.goal < 0 {
        return Err(Error::BadCard);
    }
    check_text(&card.name, NAME_MAX)?;
    check_text(&card.about, ABOUT_MAX)
}

/// The host takes any bytes for a string, so what is not UTF-8 is refused here.
fn check_text(text: &String, max: u32) -> Result<(), Error> {
    if text.len() > max {
        return Err(Error::BadText);
    }
    let mut buf = [0u8; ABOUT_MAX as usize];
    let bytes = &mut buf[..text.len() as usize];
    text.copy_into_slice(bytes);
    core::str::from_utf8(bytes).map(|_| ()).map_err(|_| Error::BadText)
}

/// An empty label removes the one before it.
fn set_label(env: &Env, treasury: &Address, id: u64, label: String) {
    let key = Key::Label(treasury.clone(), id);
    if !label.is_empty() {
        put_long(env, &key, &label);
    } else if env.storage().persistent().has(&key) {
        env.storage().persistent().remove(&key);
    } else {
        return;
    }
    events::Labelled { treasury: treasury.clone(), id, label }.publish(env);
}

/// The giver's name in a burn's hook data, or "" when it carries none. A name
/// that is too long, or stops being text, is cut there: the money has arrived
/// either way.
fn name_in(hook: &Bytes) -> String {
    let env = hook.env();
    let mark = NAME_HOOK.len() as u32;
    if hook.len() <= mark || hook.slice(..mark) != Bytes::from_array(env, &NAME_HOOK) {
        return String::from_str(env, "");
    }
    let len = (hook.len() - mark).min(NAME_MAX);
    let mut buf = [0u8; NAME_MAX as usize];
    let bytes = &mut buf[..len as usize];
    hook.slice(mark..mark + len).copy_into_slice(bytes);
    let text = core::str::from_utf8(bytes).map_or_else(|e| e.valid_up_to(), str::len);
    String::from_bytes(env, &bytes[..text])
}

/// Add a contribution to the treasury's list. One line per giver: a second
/// contribution adds to the first, and a name given later replaces the old one.
///
/// The list is bounded, and full lists stay fair: a newcomer takes the place
/// of the smallest giver only by giving more, and the smallest joins `others`.
/// Crowding someone out therefore costs more than they gave, paid to the pot.
fn write_down(env: &Env, treasury: &Address, who: Party, name: String, amount: i128) {
    let mut g = givers_of(env, treasury);
    let at = env.ledger().timestamp();
    let mut total = amount;
    let mut shown = name.clone();
    if let Some(i) = g.list.iter().position(|x| x.who == who) {
        let old = g.list.get_unchecked(i as u32);
        total += old.total;
        if shown.is_empty() {
            shown = old.name;
        }
        g.list.remove(i as u32);
    }
    // Largest first; equal totals keep the order they came in.
    let place = g.list.iter().position(|x| x.total < total).map_or(g.list.len(), |i| i as u32);
    g.list.insert(place, Giver { who: who.clone(), name: shown, total, at });
    if g.list.len() > GIVERS_MAX {
        g.others += g.list.pop_back_unchecked().total;
    }
    put_long(env, &Key::Givers(treasury.clone()), &g);
    events::PutIn { treasury: treasury.clone(), who, name, amount }.publish(env);
}

fn givers_of(env: &Env, treasury: &Address) -> Givers {
    env.storage().persistent().get(&Key::Givers(treasury.clone())).unwrap_or(Givers { list: Vec::new(env), others: 0 })
}

// ----------------------------------------------------------------------
// Storage
// ----------------------------------------------------------------------

fn get<T: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> T {
    env.storage().instance().get(key).unwrap()
}

fn put<T: IntoVal<Env, Val>>(env: &Env, key: &Key, value: &T) {
    env.storage().instance().set(key, value);
}

fn get_long<T: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> T {
    env.storage().persistent().get(key).unwrap()
}

fn put_long<T: IntoVal<Env, Val>>(env: &Env, key: &Key, value: &T) {
    env.storage().persistent().set(key, value);
    env.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// The instance, not the code, as in the hub.
fn bump(env: &Env) {
    env.deployer().extend_ttl_for_contract_instance(env.current_contract_address(), TTL_THRESHOLD, TTL_EXTEND_TO);
}
