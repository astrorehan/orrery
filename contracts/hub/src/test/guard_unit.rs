//! Hub v3: the guardian and its notice, standing orders, checkpoints, and a
//! venue that does not deliver what it promised.
//!
//! The owner's key is the last single point of failure in v2: it can approve a
//! payout to itself and execute it at once, or raise the tip rate and farm the
//! tips. With a guardian, every change to the rules or the perimeter needs
//! both keys, and a payout must be approved `notice` seconds ahead, during
//! which the guardian can veto it.

use super::world::*;
use crate::errors::Error;
use crate::events::Evacuated;
use crate::{Band, Payee, Proposal, Route, BPS, CHECKPOINT_INTERVAL};
use orrery_venue_mock::{MockVenue, MockVenueClient};
use soroban_sdk::testutils::{Address as _, Events as _, MockAuth, MockAuthInvoke};
use soroban_sdk::xdr::ScVal;
use soroban_sdk::{contract, contractimpl, symbol_short, token, Address, Env, Event as _, IntoVal, InvokeError, Symbol, Vec};
use std::string::String;
use std::vec::Vec as StdVec;

fn code<T: core::fmt::Debug>(r: Result<T, Result<Error, InvokeError>>) -> u32 {
    match r {
        Err(Ok(e)) => e as u32,
        other => panic!("expected a law code, got {other:?}"),
    }
}

/// The contract error a failed `move_funds` carried (it has no error type of its own).
fn failed<T: core::fmt::Debug, E: core::fmt::Debug>(r: Result<T, Result<soroban_sdk::Error, E>>) -> soroban_sdk::Error {
    match r {
        Err(Ok(e)) => e,
        other => panic!("expected a contract error, got {other:?}"),
    }
}

fn names(w: &World) -> StdVec<String> {
    hub_events(w).into_iter().map(|(n, _)| n).collect()
}

fn payee(w: &World) -> Address {
    Address::generate(&w.env)
}

fn balance(w: &World, a: &Address) -> i128 {
    token::Client::new(&w.env, &w.usdc).balance(a)
}

/// Only these addresses sign the next call to `fn_name` with `args`.
fn sign_only(w: &World, signers: &[&Address], fn_name: &str, args: soroban_sdk::Vec<soroban_sdk::Val>) {
    let invoke = MockAuthInvoke { contract: &w.hub.address, fn_name, args, sub_invokes: &[] };
    let auths: StdVec<MockAuth> = signers.iter().map(|a| MockAuth { address: a, invoke: &invoke }).collect();
    w.env.mock_auths(&auths);
}

fn bands(w: &World) -> Vec<Band> {
    let mut v = Vec::new(&w.env);
    for p in w.state().pockets.iter() {
        v.push_back(p.pocket.band);
    }
    v
}

// ----------------------------------------------------------------------
// The guardian
// ----------------------------------------------------------------------

#[test]
fn without_a_guardian_nothing_changes() {
    let mut w = World::demo();
    let st = w.state();
    assert_eq!((st.guardian, st.notice), (None, 0));
    // A payout may still be due at once, as in v2.
    let id = w.hub.approve_obligation(&Payee::Stellar(payee(&w)), &(1_000 * U), &0, &w.now());
    assert_eq!(w.execute(id), Ok(()));
    assert_eq!(code(w.hub.try_veto(&1)), Error::NoGuardian as u32);
    w.check();
}

#[test]
fn a_payout_waits_out_the_notice_and_the_guardian_can_veto_it() {
    let mut w = World::demo();
    let guardian = Address::generate(&w.env);
    w.hub.set_guardian(&Some(guardian.clone()), &3600, &3600);
    assert_eq!(names(&w), ["guardian"]);
    let st = w.state();
    assert_eq!((st.guardian, st.notice), (Some(guardian.clone()), 3600));

    let thief = Payee::Stellar(payee(&w));
    // A stolen owner key cannot pay at once any more.
    assert_eq!(code(w.hub.try_approve_obligation(&thief, &(100_000 * U), &0, &w.now())), Error::NoticeTooShort as u32);
    assert_eq!(code(w.hub.try_approve_obligation(&thief, &(100_000 * U), &0, &(w.now() + 3599))), Error::NoticeTooShort as u32);
    assert_eq!(
        code(w.hub.try_approve_standing_order(&thief, &(100_000 * U), &0, &(w.now() + 60), &3600, &5)),
        Error::NoticeTooShort as u32
    );
    let id = w.hub.approve_obligation(&thief, &(100_000 * U), &0, &(w.now() + 3600));

    // Nobody but the guardian may veto.
    w.env.set_auths(&[]);
    assert!(w.hub.try_veto(&id).is_err());
    sign_only(&w, &[&w.owner], "veto", (id,).into_val(&w.env));
    assert!(w.hub.try_veto(&id).is_err(), "the owner cannot veto in the guardian's name");
    sign_only(&w, &[&guardian], "veto", (id,).into_val(&w.env));
    w.hub.veto(&id);
    w.env.mock_all_auths();
    assert_eq!(names(&w), ["vetoed"]);
    assert!(w.state().obligations.is_empty());
    w.advance(3600);
    assert_eq!(w.execute(id), Err(Error::UnknownObligation as u32));
    assert_eq!(code(w.hub.try_veto(&id)), Error::UnknownObligation as u32);
    w.check();
}

/// The owner signs `due` before anyone knows which second the ledger will close
/// at, so 0 stands for the first one the notice allows.
#[test]
fn a_payout_with_no_date_is_due_as_soon_as_the_notice_allows() {
    let mut w = World::demo();
    let to = payee(&w);
    let id = w.hub.approve_obligation(&Payee::Stellar(to.clone()), &(5 * U), &0, &0);
    assert_eq!(w.state().obligations.get_unchecked(0).due, w.now());
    assert_eq!(w.execute(id), Ok(()));

    let guardian = Address::generate(&w.env);
    w.hub.set_guardian(&Some(guardian), &600, &3600);
    let id = w.hub.approve_standing_order(&Payee::Stellar(to.clone()), &(5 * U), &0, &0, &86_400, &3);
    let due = w.now() + 600;
    assert_eq!(w.state().obligations.get_unchecked(0).due, due);
    assert_eq!(w.execute(id), Err(Error::NotDue as u32));
    w.advance(600);
    assert_eq!(w.execute(id), Ok(()));
    assert_eq!(w.state().obligations.get_unchecked(0).due, due + 86_400);
    assert_eq!(soroban_sdk::token::Client::new(&w.env, &w.usdc).balance(&to), 10 * U);
}

#[test]
fn with_a_guardian_the_rules_and_the_perimeter_need_both_keys() {
    let w = World::demo();
    let env = &w.env;
    let guardian = Address::generate(env);
    // Naming a guardian takes its own signature too: no guardian that cannot sign.
    sign_only(&w, &[&w.owner], "set_guardian", (Some(guardian.clone()), 600u64, 3600u64).into_val(env));
    assert!(w.hub.try_set_guardian(&Some(guardian.clone()), &600, &3600).is_err());
    sign_only(&w, &[&w.owner, &guardian], "set_guardian", (Some(guardian.clone()), 600u64, 3600u64).into_val(env));
    w.hub.set_guardian(&Some(guardian.clone()), &600, &3600);

    // The mandate: the owner alone is not enough.
    let b = bands(&w);
    sign_only(&w, &[&w.owner], "set_mandate", (params(), b.clone()).into_val(env));
    assert!(w.hub.try_set_mandate(&params(), &b).is_err());
    sign_only(&w, &[&w.owner, &guardian], "set_mandate", (params(), b.clone()).into_val(env));
    w.hub.set_mandate(&params(), &b);

    // The perimeter: a new spoke or venue.
    let s = sym(env, "x");
    let a = w.spoke_address(100, 9);
    let nb = band(0, 10_000 * U, 0, BPS, LEAD, ARC_SLA);
    let r = route(0, 0);
    sign_only(&w, &[&w.owner], "register_spoke", (s.clone(), 100u32, a.clone(), nb.clone(), r.clone()).into_val(env));
    assert!(w.hub.try_register_spoke(&s, &100, &a, &nb, &r).is_err());
    sign_only(&w, &[&w.owner, &guardian], "register_spoke", (s.clone(), 100u32, a.clone(), nb.clone(), r.clone()).into_val(env));
    w.hub.register_spoke(&s, &100, &a, &nb, &r);

    // Dropping the guardian, or the handover of the treasury.
    sign_only(&w, &[&w.owner], "set_guardian", (Option::<Address>::None, 0u64, 0u64).into_val(env));
    assert!(w.hub.try_set_guardian(&None, &0, &0).is_err(), "a stolen owner key cannot drop the guardian at once");
    let heir = Address::generate(env);
    sign_only(&w, &[&w.owner, &heir], "transfer_ownership", (heir.clone(),).into_val(env));
    assert!(w.hub.try_transfer_ownership(&heir).is_err());
    sign_only(&w, &[&w.owner, &guardian, &heir], "transfer_ownership", (heir.clone(),).into_val(env));
    w.hub.transfer_ownership(&heir);
    assert_eq!(w.state().owner, heir);

    // Payouts, freezing and evacuating stay the owner's alone: they cannot
    // take money out of the perimeter early.
    let id_args = (Payee::Stellar(heir.clone()), U, 0i128, w.now() + 600).into_val(env);
    sign_only(&w, &[&heir], "approve_obligation", id_args);
    w.hub.approve_obligation(&Payee::Stellar(heir.clone()), &U, &0, &(w.now() + 600));
    sign_only(&w, &[&heir], "freeze", (true,).into_val(env));
    w.hub.freeze(&true);
    w.env.mock_all_auths();
}

#[test]
fn the_guardian_is_a_second_key() {
    let w = World::demo();
    let guardian = Address::generate(&w.env);
    assert_eq!(code(w.hub.try_set_guardian(&Some(w.owner.clone()), &600, &3600)), Error::BadParams as u32);
    assert_eq!(code(w.hub.try_set_guardian(&Some(guardian.clone()), &(31 * 24 * 3600), &(31 * 24 * 3600))), Error::BadParams as u32);
    w.hub.set_guardian(&Some(guardian.clone()), &600, &3600);
    assert_eq!(code(w.hub.try_transfer_ownership(&guardian)), Error::BadParams as u32);
    // Both keys may replace the guardian, change the notice, or drop it.
    let other = Address::generate(&w.env);
    w.hub.set_guardian(&Some(other.clone()), &1200, &3600);
    assert_eq!(w.state().notice, 1200);
    w.hub.set_guardian(&None, &0, &0);
    let st = w.state();
    assert_eq!((st.guardian, st.notice), (None, 0));
}

// ----------------------------------------------------------------------
// Recovery: one key alone replaces the other, after a public delay
// ----------------------------------------------------------------------

/// A guardian, a 10-minute notice and a one-hour recovery delay.
fn guarded(w: &World) -> Address {
    let guardian = Address::generate(&w.env);
    w.hub.set_guardian(&Some(guardian.clone()), &600, &3600);
    guardian
}

#[test]
fn the_owner_alone_drops_a_lost_guardian_after_the_delay() {
    let mut w = World::demo();
    let lost = guarded(&w);
    let env = w.env.clone();
    assert_eq!(code(w.hub.try_propose_guardian(&Some(lost.clone()))), Error::BadParams as u32);
    assert_eq!(code(w.hub.try_propose_guardian(&Some(w.owner.clone()))), Error::BadParams as u32);
    // The owner alone signs: the lost guardian cannot sign anything.
    sign_only(&w, &[&w.owner], "propose_guardian", (Option::<Address>::None,).into_val(&env));
    let at = w.hub.propose_guardian(&None);
    w.env.mock_all_auths();
    assert_eq!(at, w.now() + 3600);
    assert_eq!(names(&w), ["proposed"]);
    let st = w.state();
    assert_eq!(st.proposals, Vec::from_array(&env, [Proposal { change: symbol_short!("guardian"), key: None, at }]));
    assert_eq!(st.guardian, Some(lost.clone()), "the guardian stays until the delay has passed");
    assert_eq!(code(w.hub.try_apply_proposal(&symbol_short!("guardian"))), Error::TooEarly as u32);
    // The guardian cannot stop it: a hostile guardian is not a lock on the treasury.
    sign_only(&w, &[&lost], "withdraw_proposal", (symbol_short!("guardian"),).into_val(&env));
    assert!(w.hub.try_withdraw_proposal(&symbol_short!("guardian")).is_err());
    w.advance(3600);
    // Anyone may apply it, with no signature at all.
    w.env.set_auths(&[]);
    w.hub.apply_proposal(&symbol_short!("guardian"));
    w.env.mock_all_auths();
    assert_eq!(names(&w), ["guardian"]);
    let st = w.state();
    assert_eq!((st.guardian, st.proposals.len()), (None, 0));
    assert_eq!(code(w.hub.try_apply_proposal(&symbol_short!("guardian"))), Error::NoProposal as u32);
    w.check();
}

#[test]
fn the_guardian_alone_replaces_a_lost_owner_unless_the_owner_objects() {
    let mut w = World::demo();
    let guardian = guarded(&w);
    let heir = Address::generate(&w.env);
    let env = w.env.clone();
    sign_only(&w, &[&w.owner, &heir], "propose_owner", (heir.clone(),).into_val(&env));
    assert!(w.hub.try_propose_owner(&heir).is_err(), "only the guardian proposes a new owner");
    sign_only(&w, &[&guardian], "propose_owner", (heir.clone(),).into_val(&env));
    assert!(w.hub.try_propose_owner(&heir).is_err(), "the new owner must sign: no owner that cannot sign");
    w.env.mock_all_auths();
    assert_eq!(code(w.hub.try_propose_owner(&guardian)), Error::BadParams as u32);
    assert_eq!(code(w.hub.try_propose_owner(&w.owner.clone())), Error::BadParams as u32);

    // A stolen guardian key names a thief: the owner, who still has the passkey, withdraws it.
    let thief = Address::generate(&env);
    w.hub.propose_owner(&thief);
    sign_only(&w, &[&w.owner], "withdraw_proposal", (symbol_short!("owner"),).into_val(&env));
    w.hub.withdraw_proposal(&symbol_short!("owner"));
    w.env.mock_all_auths();
    assert_eq!(names(&w), ["withdrawn"]);
    w.advance(3600);
    assert_eq!(code(w.hub.try_apply_proposal(&symbol_short!("owner"))), Error::NoProposal as u32);

    // A lost passkey: the owner never answers, and the heir takes over after the delay.
    w.hub.propose_owner(&heir);
    w.advance(3599);
    assert_eq!(code(w.hub.try_apply_proposal(&symbol_short!("owner"))), Error::TooEarly as u32);
    w.advance(1);
    w.hub.apply_proposal(&symbol_short!("owner"));
    assert_eq!(names(&w), ["owner"]);
    let st = w.state();
    assert_eq!((st.owner, st.guardian, st.proposals.len()), (heir, Some(guardian), 0));
    w.check();
}

#[test]
fn both_keys_overtake_what_one_key_proposed() {
    let w = World::demo();
    let guardian = guarded(&w);
    // A thief with the passkey asks to drop the guardian; the real owner and
    // the guardian move the hub to a fresh passkey at once.
    w.hub.propose_guardian(&None);
    let fresh = Address::generate(&w.env);
    w.hub.transfer_ownership(&fresh);
    assert_eq!(names(&w), ["withdrawn", "owner"]);
    let st = w.state();
    assert_eq!((st.owner, st.guardian.clone(), st.proposals.len()), (fresh, Some(guardian.clone()), 0));
    w.advance(3600);
    assert_eq!(code(w.hub.try_apply_proposal(&symbol_short!("guardian"))), Error::NoProposal as u32);

    // set_guardian with both keys overtakes the guardian's own proposal too.
    let heir = Address::generate(&w.env);
    w.hub.propose_owner(&heir);
    w.hub.set_guardian(&Some(guardian.clone()), &600, &7200);
    assert_eq!(w.state().proposals.len(), 0);

    // Applying one proposal drops the other: one of the two keys is replaced.
    w.hub.propose_owner(&heir);
    w.hub.propose_guardian(&None);
    w.advance(7200);
    w.hub.apply_proposal(&symbol_short!("guardian"));
    assert_eq!(names(&w), ["withdrawn", "guardian"]);
    assert_eq!(w.state().proposals.len(), 0);
}

#[test]
fn the_recovery_delay_is_at_least_an_hour_and_the_notice() {
    let w = World::demo();
    let g = Address::generate(&w.env);
    assert_eq!(code(w.hub.try_set_guardian(&Some(g.clone()), &600, &1800)), Error::BadParams as u32);
    assert_eq!(code(w.hub.try_set_guardian(&Some(g.clone()), &7200, &3600)), Error::BadParams as u32);
    assert_eq!(code(w.hub.try_set_guardian(&Some(g.clone()), &600, &(31 * 24 * 3600))), Error::BadParams as u32);
    w.hub.set_guardian(&Some(g.clone()), &7200, &7200);
    assert_eq!(w.state().recovery, 7200);
    // Without a guardian there is nothing to recover, and nothing to propose.
    w.hub.set_guardian(&None, &0, &0);
    assert_eq!(code(w.hub.try_propose_guardian(&None)), Error::NoGuardian as u32);
    assert_eq!(code(w.hub.try_propose_owner(&g)), Error::NoGuardian as u32);
    assert_eq!(code(w.hub.try_withdraw_proposal(&symbol_short!("owner"))), Error::NoProposal as u32);
    assert_eq!(code(w.hub.try_apply_proposal(&Symbol::new(&w.env, "nonsense"))), Error::NoProposal as u32);
}

// ----------------------------------------------------------------------
// Standing orders
// ----------------------------------------------------------------------

#[test]
fn a_standing_order_pays_each_instalment_on_schedule() {
    let mut w = World::demo();
    let to = payee(&w);
    let first = w.now() + 2 * 3600;
    let id = w.hub.approve_standing_order(&Payee::Stellar(to.clone()), &(10_000 * U), &0, &first, &3600, &3);
    assert_eq!(names(&w), ["obligation"]);
    // The lead window is 3 hours: the instalments at +2 h and +3 h lift the
    // vault's band now, the one at +4 h not yet.
    let st = w.check();
    assert_eq!(st.pockets.get_unchecked(0).owed, 20_000 * U);
    let o = st.obligations.get_unchecked(0);
    assert_eq!((o.due, o.every, o.left), (first, 3600, 3));

    assert_eq!(w.execute(id), Err(Error::NotDue as u32));
    w.advance(2 * 3600);
    assert_eq!(w.execute(id), Ok(()));
    assert_eq!(balance(&w, &to), 10_000 * U);
    let o = w.state().obligations.get_unchecked(0);
    assert_eq!((o.due, o.left), (first + 3600, 2));
    assert_eq!(w.execute(id), Err(Error::NotDue as u32), "the next one is an hour away");

    // A late keeper: both remaining instalments are due, and the schedule does not drift.
    w.advance(2 * 3600);
    assert_eq!(w.execute(id), Ok(()));
    let o = w.state().obligations.get_unchecked(0);
    assert_eq!((o.due, o.left), (first + 2 * 3600, 1));
    assert_eq!(w.execute(id), Ok(()));
    assert_eq!(balance(&w, &to), 30_000 * U);
    assert!(w.state().obligations.is_empty());
    assert_eq!(w.execute(id), Err(Error::UnknownObligation as u32));
    w.check();
}

#[test]
fn a_standing_order_keeps_the_list_sorted_and_can_be_cancelled() {
    let mut w = World::demo();
    let first = w.now() + 600;
    let rent = w.hub.approve_standing_order(&Payee::Stellar(payee(&w)), &(1_000 * U), &0, &first, &DAY, &12);
    let once = w.hub.approve_obligation(&Payee::Stellar(payee(&w)), &(2_000 * U), &0, &(first + 3600));
    w.advance(600);
    assert_eq!(w.execute(rent), Ok(()));
    // The next rent is a day away, after the one-off payout.
    let ids: StdVec<u64> = w.state().obligations.iter().map(|o| o.id).collect();
    assert_eq!(ids, [once, rent]);
    w.hub.cancel_obligation(&rent);
    let ids: StdVec<u64> = w.state().obligations.iter().map(|o| o.id).collect();
    assert_eq!(ids, [once]);
    w.check();
}

#[test]
fn standing_order_schedules_are_bounded() {
    let w = World::demo();
    let p = Payee::Stellar(payee(&w));
    let due = w.now() + 3600;
    for (every, count) in [(59, 3), (3600, 1), (3600, 0), (3600, 10_001), (31 * DAY, 2)] {
        assert_eq!(code(w.hub.try_approve_standing_order(&p, &U, &0, &due, &every, &count)), Error::BadSchedule as u32, "{every} {count}");
    }
    assert_eq!(code(w.hub.try_approve_standing_order(&p, &0, &0, &due, &3600, &3)), Error::BadAmount as u32);
    w.hub.approve_standing_order(&p, &U, &0, &due, &60, &10_000);
}

// ----------------------------------------------------------------------
// Checkpoints
// ----------------------------------------------------------------------

#[test]
fn anyone_may_write_a_checkpoint_once_per_interval() {
    let w = World::demo();
    w.env.set_auths(&[]);
    let d = w.hub.checkpoint();
    // Events are read before any other call, which would replace them.
    let events = hub_events(&w);
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].0, "checkpoint");
    assert_eq!(d, w.state().d);
    assert_eq!(code(w.hub.try_checkpoint()), Error::RateLimited as u32);
    w.advance(CHECKPOINT_INTERVAL - 1);
    assert_eq!(code(w.hub.try_checkpoint()), Error::RateLimited as u32);
    w.advance(1);
    w.hub.checkpoint();
    w.env.mock_all_auths();
}

#[test]
fn a_checkpoint_carries_every_pocket_against_its_band() {
    let w = World::demo();
    w.hub.checkpoint();
    let all = w.env.events().all().filter_by_contract(&w.hub.address);
    let event = all.events().iter().last().cloned().unwrap();
    let soroban_sdk::xdr::ContractEventBody::V0(v) = &event.body;
    let ScVal::Map(Some(m)) = &v.data else { panic!("checkpoint data is a map") };
    let pockets = m.iter().find(|x| matches!(&x.key, ScVal::Symbol(k) if k.to_utf8_string_lossy() == "pockets")).unwrap();
    let ScVal::Vec(Some(list)) = &pockets.val else { panic!("pockets is a list") };
    assert_eq!(list.len() as u32, w.state().pockets.len());
}

// ----------------------------------------------------------------------
// A venue that does not deliver
// ----------------------------------------------------------------------

/// A venue that behaves, until told to pay short (mode 1) or to take
/// deposits without crediting them (mode 2).
#[contract]
pub struct BadVenue;

#[contractimpl]
impl BadVenue {
    pub fn __constructor(env: Env, token: Address) {
        env.storage().instance().set(&symbol_short!("token"), &token);
        env.storage().instance().set(&symbol_short!("mode"), &0u32);
    }
    pub fn set_mode(env: Env, mode: u32) {
        env.storage().instance().set(&symbol_short!("mode"), &mode);
    }
    fn held(env: &Env) -> i128 {
        env.storage().instance().get(&symbol_short!("held")).unwrap_or(0)
    }
    pub fn deposit(env: Env, from: Address, amount: i128) {
        from.require_auth();
        let token: Address = env.storage().instance().get(&symbol_short!("token")).unwrap();
        token::Client::new(&env, &token).transfer(&from, &env.current_contract_address(), &amount);
        let mode: u32 = env.storage().instance().get(&symbol_short!("mode")).unwrap();
        if mode != 2 {
            env.storage().instance().set(&symbol_short!("held"), &(Self::held(&env) + amount));
        }
    }
    pub fn withdraw(env: Env, to: Address, amount: i128) {
        to.require_auth();
        let mode: u32 = env.storage().instance().get(&symbol_short!("mode")).unwrap();
        let paid = if mode == 1 { amount - 1 } else { amount };
        let token: Address = env.storage().instance().get(&symbol_short!("token")).unwrap();
        token::Client::new(&env, &token).transfer(&env.current_contract_address(), &to, &paid);
        env.storage().instance().set(&symbol_short!("held"), &(Self::held(&env) - amount));
    }
    pub fn balance(env: Env, _owner: Address) -> i128 {
        Self::held(&env)
    }
    pub fn rate(_env: Env) -> i128 {
        10_000_000
    }
}

fn venue_route() -> Route {
    Route { max_fee_out: 0, max_fee_home: 0, cap: 200_000 * U }
}

#[test]
fn a_venue_that_pays_short_or_keeps_a_deposit_fails_the_move() {
    let w = World::demo();
    let id = w.env.register(BadVenue, (w.usdc.clone(),));
    let bad = BadVenueClient::new(&w.env, &id);
    let (vault, venue) = (sym(&w.env, "vault"), sym(&w.env, "bad"));
    w.hub.register_venue(&venue, &id, &band(0, 150_000 * U, 0, BPS, LEAD, 5), &venue_route());
    let mover = Address::generate(&w.env);

    // Credits nothing: the deposit is undone, the vault keeps its money.
    bad.set_mode(&2);
    let before = w.vault_balance();
    assert_eq!(failed(w.hub.try_move_funds(&mover, &vault, &venue, &(50_000 * U))), soroban_sdk::Error::from_contract_error(Error::VenueShort as u32));
    assert_eq!(w.vault_balance(), before);

    // Honest: in it goes.
    bad.set_mode(&0);
    assert!(w.hub.move_funds(&mover, &vault, &venue, &(50_000 * U)).accepted);

    // A payout ahead makes pulling it back lawful; a short payment fails the move.
    w.hub.approve_obligation(&Payee::Stellar(payee(&w)), &(300_000 * U), &0, &(w.now() + 2 * 3600));
    bad.set_mode(&1);
    assert_eq!(failed(w.hub.try_move_funds(&mover, &venue, &vault, &(50_000 * U))), soroban_sdk::Error::from_contract_error(Error::VenueShort as u32));
    bad.set_mode(&0);
    assert!(w.hub.move_funds(&mover, &venue, &vault, &(50_000 * U)).accepted);
}

#[test]
fn evacuation_reports_what_the_venue_paid_not_what_it_was_asked() {
    let w = World::demo();
    let id = w.env.register(BadVenue, (w.usdc.clone(),));
    let venue = sym(&w.env, "bad");
    w.hub.register_venue(&venue, &id, &band(0, 150_000 * U, 0, BPS, LEAD, 5), &venue_route());
    assert!(w.hub.move_funds(&Address::generate(&w.env), &sym(&w.env, "vault"), &venue, &(50_000 * U)).accepted);
    BadVenueClient::new(&w.env, &id).set_mode(&1);
    let before = w.vault_balance();
    w.hub.evacuate();
    let reported = Evacuated { pocket: venue, id: 0, amount: 50_000 * U - 1 }.to_xdr(&w.env, &w.hub.address);
    assert!(w.env.events().all().filter_by_contract(&w.hub.address).events().contains(&reported));
    assert_eq!(w.vault_balance(), before + 50_000 * U - 1);
}

#[test]
fn both_keys_rearm_a_venue_after_a_loss() {
    let w = World::demo();
    let admin = Address::generate(&w.env);
    let id = w.env.register(MockVenue, (w.usdc.clone(), admin, 500u32));
    token::StellarAssetClient::new(&w.env, &w.usdc).mint(&id, &(10_000 * U));
    let venue = MockVenueClient::new(&w.env, &id);
    let (vault, y) = (sym(&w.env, "vault"), sym(&w.env, "yield"));
    w.hub.register_venue(&y, &id, &band(0, 150_000 * U, 0, BPS, LEAD, 5), &venue_route());
    let mover = Address::generate(&w.env);
    assert!(w.hub.move_funds(&mover, &vault, &y, &(20_000 * U)).accepted);

    venue.haircut(&100);
    assert!(w.state().pockets.get_unchecked(4).impaired);
    assert_eq!(w.hub.move_funds(&mover, &vault, &y, &(20_000 * U)).code, Error::VenueImpaired as u32);
    assert_eq!(code(w.hub.try_rearm_venue(&sym(&w.env, "arc"))), Error::UnknownPocket as u32);

    let guardian = Address::generate(&w.env);
    w.hub.set_guardian(&Some(guardian.clone()), &600, &3600);
    sign_only(&w, &[&w.owner], "rearm_venue", (y.clone(),).into_val(&w.env));
    assert!(w.hub.try_rearm_venue(&y).is_err(), "accepting a loss is a rule change");
    sign_only(&w, &[&w.owner, &guardian], "rearm_venue", (y.clone(),).into_val(&w.env));
    let rate = w.hub.rearm_venue(&y);
    assert_eq!(names(&w), ["rearmed"]);
    w.env.mock_all_auths();
    assert_eq!(rate, venue.rate());
    assert!(!w.state().pockets.get_unchecked(4).impaired);
    assert!(w.hub.move_funds(&mover, &vault, &y, &(20_000 * U)).accepted);
    let _: Symbol = y;
}
