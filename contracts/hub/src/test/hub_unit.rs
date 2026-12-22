//! One scenario per rule, and every error code at least once. Each scenario
//! runs in the simulated world, so every step is also checked against the
//! ledger invariants and P1-P5 (`World::check`, `World::mv`).

use super::world::*;
use crate::errors::Error;
use crate::{cctp, Band, Params, Payee, Route, SpokeAddr, Stage, BPS, MAX_FLIGHTS, MAX_OBLIGATIONS, MAX_POCKETS};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{token, Address, Bytes, BytesN, InvokeError, Vec};

/// The law code of a refused call.
fn code<T: core::fmt::Debug>(r: Result<T, Result<Error, InvokeError>>) -> u32 {
    match r {
        Err(Ok(e)) => e as u32,
        other => panic!("expected a law code, got {other:?}"),
    }
}

fn balance(w: &World, a: &Address) -> i128 {
    token::Client::new(&w.env, &w.usdc).balance(a)
}

fn find(w: &World, f: impl Fn(&Net) -> bool) -> usize {
    w.net.iter().position(f).expect("no such message in flight")
}

fn is_push(n: &Net) -> bool {
    matches!(n, Net::Push { .. })
}
fn is_command(n: &Net) -> bool {
    matches!(n, Net::Command { .. })
}
fn is_home(n: &Net) -> bool {
    matches!(n, Net::Home { .. })
}
fn is_receipt(n: &Net) -> bool {
    matches!(n, Net::Receipt { .. })
}

/// Push hook id of a message in flight.
fn push_id(n: &Net) -> Option<u64> {
    match n {
        Net::Push { msg, .. } => cctp::parse_burn(msg).unwrap().hook_id,
        _ => None,
    }
}

const BASE_FEE: i128 = 500_000;

// ----------------------------------------------------------------------
// The life of a move
// ----------------------------------------------------------------------

#[test]
fn a_push_lands_with_its_receipt_and_earns_the_tip() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    let r = w.mv(&pilot, 0, 2, 20_000 * U + BASE_FEE);
    assert!(r.accepted);
    assert_eq!((r.quote.credit, r.quote.fee), (20_000 * U, BASE_FEE));
    // 10 ppm of the improvement: 20,000.05 USDC off the vault's excess plus
    // 20,000 USDC off base's deficit, so about 0.4 USDC.
    assert_eq!(r.quote.tip, 4_000_005);
    let st = w.check();
    let base = st.pockets.get_unchecked(2);
    // Counted at amount - max_fee from the start, but not landed.
    assert_eq!((base.e, base.w), (20_000 * U, 0));
    assert_eq!(st.flights.get_unchecked(0).stage, Stage::Push);

    // CCTP charges 0.02 of the 0.05 max fee; the spoke completes the mint.
    w.deliver(find(&w, is_push), 3 * 20_000 + 2);
    w.check();
    w.deliver(find(&w, is_receipt), 0);
    let st = w.check();
    assert!(st.flights.is_empty());
    assert_eq!(st.pockets.get_unchecked(2).e, 20_000 * U + 300_000, "the unused part of the max fee arrived too");
    assert_eq!(w.hub.tips_owed(&pilot), r.quote.tip);
    w.claim(&pilot);
    assert_eq!(balance(&w, &pilot), r.quote.tip);
    assert_eq!(w.hub.tips_owed(&pilot), 0);
    w.check();
}

#[test]
fn late_money_stops_counting_trips_the_breaker_and_earns_no_tip() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    let r = w.mv(&pilot, 0, 2, 20_000 * U + BASE_FEE);
    assert_eq!(code(w.hub.try_flag_overdue(&r.id)), Error::NotOverdue as u32);
    w.advance(SLOW_SLA + 1);
    let st = w.check();
    let base = st.pockets.get_unchecked(2);
    assert_eq!((base.e, base.suspense), (0, 20_000 * U), "late money is in suspense");
    // Anyone may now open the breaker on the late rail.
    assert_eq!(w.flag(r.id), Ok(()));
    assert_eq!(quarantine_reasons(&w), ["late"]);
    assert!(w.state().pockets.get_unchecked(2).quarantined);
    assert_eq!(w.mv(&pilot, 0, 2, 5_000 * U).code, Error::Quarantined as u32);
    // The money arrives after all: counted again, but no tip.
    w.deliver(find(&w, is_push), 0);
    w.deliver(find(&w, is_receipt), 0);
    let st = w.check();
    assert_eq!(st.pockets.get_unchecked(2).e, 20_000 * U + BASE_FEE);
    assert_eq!(w.hub.tips_owed(&pilot), 0);
    // The owner closes the breaker after review.
    w.hub.unquarantine(&sym(&w.env, "base"));
    assert!(!w.state().pockets.get_unchecked(2).quarantined);
}

#[test]
fn a_recall_settles_home_and_funds_a_payout() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    assert!(w.mv(&pilot, 0, 1, 50_000 * U).accepted);
    w.deliver_all(1);
    // A 300k payout in two hours shifts the vault's band up by 300k: the
    // vault (350k) is now 50k short of its effective floor (400k).
    let payee = Address::generate(&w.env);
    let due = w.now() + 2 * 3600;
    let id = w.hub.approve_obligation(&Payee::Stellar(payee.clone()), &(300_000 * U), &0, &due);
    let st = w.check();
    let v = st.pockets.get_unchecked(0);
    assert_eq!((v.owed, v.lo_eff), (300_000 * U, 400_000 * U));
    assert_eq!(v.e, 350_000 * U - st.tips_owed, "tips owed to movers are not the vault's");

    let r = w.mv(&pilot, 1, 0, 50_000 * U);
    assert!(r.accepted);
    assert_eq!(w.state().flights.get_unchecked(0).stage, Stage::Recall);
    w.deliver(find(&w, is_command), 0);
    w.deliver(find(&w, is_home), 0);
    let st = w.check();
    assert!(st.flights.is_empty());
    assert_eq!(st.pockets.get_unchecked(0).e, 400_000 * U - st.tips_owed);

    assert_eq!(w.execute(id), Err(Error::NotDue as u32));
    w.advance(2 * 3600);
    assert_eq!(w.execute(id), Ok(()));
    assert_eq!(balance(&w, &payee), 300_000 * U);
    w.check();
}

#[test]
fn a_spoke_to_spoke_move_sends_its_second_hop_inside_settle_inbound() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    assert!(w.mv(&pilot, 0, 1, 50_000 * U).accepted);
    w.deliver_all(1);
    let vault_before = w.vault_balance();

    let r = w.mv(&pilot, 1, 2, 20_000 * U + BASE_FEE);
    assert!(r.accepted);
    let st = w.check();
    assert_eq!(st.flights.get_unchecked(0).stage, Stage::Hop1);
    // The destination is credited from the start, net of both hops' fees.
    assert_eq!(st.pockets.get_unchecked(2).e, 20_000 * U);

    w.deliver(find(&w, is_command), 0);
    w.deliver(find(&w, is_home), 0);
    // In the same settle_inbound call: minted at the hub and burned on to base.
    assert_eq!(w.stats.forwarded, 1);
    assert!(matches!(w.net[0], Net::Push { k: 1, .. }));
    assert_eq!(w.state().flights.get_unchecked(0).stage, Stage::Hop2);
    assert_eq!(w.vault_balance(), vault_before, "nothing stopped in the vault");
    w.check();

    w.deliver_all(2);
    let st = w.check();
    assert!(st.flights.is_empty());
    assert!(st.pockets.get_unchecked(2).e >= 20_000 * U);
}

#[test]
fn a_second_hop_stops_in_the_vault_when_its_rail_is_quarantined() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    assert!(w.mv(&pilot, 0, 1, 50_000 * U).accepted);
    w.deliver_all(1);
    let late = w.mv(&pilot, 0, 2, 5_000 * U + BASE_FEE);
    w.advance(60);
    let hop = w.mv(&pilot, 1, 2, 15_000 * U + BASE_FEE);
    assert!(late.accepted && hop.accepted);
    w.advance(SLOW_SLA);
    w.hub.flag_overdue(&late.id);
    // While base is quarantined, the first hop counts toward the vault.
    let st = w.check();
    assert_eq!(st.pockets.get_unchecked(2).e, 0);

    let vault_before = w.vault_balance();
    w.deliver(find(&w, is_command), 0);
    w.deliver(find(&w, is_home), 0);
    assert_eq!(w.stats.forwarded, 0);
    assert_eq!(w.stats.redirected, 1);
    assert_eq!(w.vault_balance(), vault_before + 15_000 * U + BASE_FEE);
    let st = w.check();
    assert!(st.flights.iter().all(|f| f.id != hop.id));
}

#[test]
fn a_held_back_receipt_cannot_inflate_a_moves_gain() {
    // Found by the world property tests: a later receipt counts push 1 as
    // landed while push 1's own receipt is held back (anyone may relay, or not
    // relay, any message). Push 1 then goes past its deadline. The hub cannot
    // tell which push the snapshot includes, so 5k of base's balance stays in
    // a backlog, and the next 5k credited to base absorbs it instead of
    // counting. The move's gain must say so.
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    let p1 = w.mv(&pilot, 0, 2, 15_000 * U + BASE_FEE);
    w.advance(30 * 60);
    assert!(w.mv(&pilot, 0, 2, 5_000 * U + BASE_FEE).accepted);
    w.deliver(w.net.iter().position(|n| push_id(n) == Some(p1.id)).unwrap(), 0);
    let r1 = find(&w, is_receipt);
    let held = w.net.remove(r1);
    w.report(1);
    w.deliver(find(&w, is_receipt), 0);
    w.advance(11 * 60);
    let st = w.check();
    let base = st.pockets.get_unchecked(2);
    assert_eq!((base.suspense, base.backlog), (5_000 * U, 10_000 * U));
    assert_eq!(base.e, base.w);

    // A move into base: only the vault's side improves D. `mv` checks that D
    // drops by exactly the gain the contract claims.
    let r = w.mv(&pilot, 0, 2, 5_000 * U + BASE_FEE);
    assert!(r.accepted);
    assert_eq!(r.quote.gain, (5_000 * U + BASE_FEE) * BPS);
    assert_eq!(w.state().pockets.get_unchecked(2).e, base.e);

    // The held receipt arrives: push 1 lands, the backlog clears.
    w.net.push(held);
    w.deliver(w.net.len() - 1, 0);
    let st = w.check();
    assert_eq!(st.pockets.get_unchecked(2).backlog, 0);
    w.deliver_all(3);
}

#[test]
fn receipts_may_arrive_in_any_order() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    assert!(w.mv(&pilot, 0, 2, 15_000 * U + BASE_FEE).accepted);
    assert!(w.mv(&pilot, 0, 2, 5_000 * U + BASE_FEE).accepted);
    w.deliver(find(&w, is_push), 0);
    w.deliver(find(&w, is_push), 0);
    // Two receipts in flight; deliver the later one first. Its counters show
    // both pushes, so both land.
    let later = w.net.len() - 1;
    w.deliver(later, 0);
    let st = w.check();
    assert!(st.flights.is_empty());
    let seq = st.pockets.get_unchecked(2).book.seq;
    // The stale receipt changes nothing.
    w.deliver(find(&w, is_receipt), 0);
    let st = w.check();
    assert_eq!(st.pockets.get_unchecked(2).book.seq, seq);
}

#[test]
fn evacuation_brings_landed_money_home_and_freezes_moves() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    assert!(w.mv(&pilot, 0, 1, 50_000 * U).accepted);
    assert!(w.mv(&pilot, 0, 2, 60_000 * U + BASE_FEE).accepted);
    w.deliver_all(4);
    w.evacuate();
    let st = w.check();
    assert!(st.frozen);
    assert_eq!(st.flights.len(), 2);
    assert_eq!(w.mv(&pilot, 0, 1, 10_000 * U).code, Error::Frozen as u32);
    w.deliver_all(5);
    let st = w.check();
    assert_eq!(st.pockets.get_unchecked(1).e, 0);
    assert_eq!(st.pockets.get_unchecked(2).e, 0);
    // Every unit came home except CCTP's fees.
    assert_eq!(w.vault_balance(), 400_000 * U - w.cctp_fees);
}

#[test]
fn a_payout_to_another_chain_uses_the_forwarding_service() {
    let mut w = World::demo();
    let payee = SpokeAddr { domain: 6, address: BytesN::from_array(&w.env, &[7; 32]) };
    let due = w.now() + 3600;
    let id = w.hub.approve_obligation(&Payee::Cctp(payee), &(1_000 * U), &2_000_000, &due);
    w.advance(3600);
    // `execute` checks the burn: payee's domain and address, amount + max fee,
    // destination caller 0 and the cctp-forward hook.
    assert_eq!(w.execute(id), Ok(()));
    assert!(matches!(w.net[0], Net::Payout { .. }));
    w.deliver(0, 1);
    assert_eq!(w.paid_out, 1_000 * U);
    let st = w.check();
    assert!(st.obligations.is_empty());
    assert_eq!(w.execute(id), Err(Error::UnknownObligation as u32), "paid once");
}

// ----------------------------------------------------------------------
// Every rejection names its law
// ----------------------------------------------------------------------

#[test]
fn perimeter_codes() {
    let mut w = World::demo();
    let m = Address::generate(&w.env);
    assert_eq!(w.mv(&m, 0, 9, 1_000 * U).code, Error::UnknownPocket as u32);
    assert_eq!(w.mv(&m, 1, 1, 1_000 * U).code, Error::SamePocket as u32);
    assert_eq!(code(w.hub.try_request_report(&sym(&w.env, "vault"))), Error::UnknownPocket as u32);
    assert_eq!(code(w.hub.try_execute_obligation(&999)), Error::UnknownObligation as u32);
    assert_eq!(code(w.hub.try_cancel_obligation(&999)), Error::UnknownObligation as u32);

    let due = w.now() + 3600;
    let someone = Payee::Stellar(Address::generate(&w.env));
    let id = w.hub.approve_obligation(&someone, &(1_000 * U), &0, &due);
    assert_eq!(w.execute(id), Err(Error::NotDue as u32));
    assert_eq!(code(w.hub.try_approve_obligation(&someone, &(1_000 * U), &10, &due)), Error::BadPayee as u32);
    let evm = SpokeAddr { domain: 6, address: BytesN::from_array(&w.env, &[7; 32]) };
    assert_eq!(code(w.hub.try_approve_obligation(&Payee::Cctp(evm.clone()), &(1_000 * U + 5), &0, &due)), Error::BadPayee as u32);
    assert_eq!(code(w.hub.try_approve_obligation(&Payee::Cctp(evm.clone()), &(1_000 * U), &5, &due)), Error::BadPayee as u32);
    let stellar = SpokeAddr { domain: 27, ..evm };
    assert_eq!(code(w.hub.try_approve_obligation(&Payee::Cctp(stellar), &(1_000 * U), &0, &due)), Error::BadPayee as u32);
    assert_eq!(code(w.hub.try_approve_obligation(&someone, &0, &0, &due)), Error::BadAmount as u32);

    // The registry.
    let b = band(0, 10_000 * U, 0, BPS, LEAD, ARC_SLA);
    let fresh = BytesN::from_array(&w.env, &[3; 32]);
    let arc = w.spokes[0].addr.clone();
    assert_eq!(code(w.hub.try_register_spoke(&sym(&w.env, "arc"), &3, &fresh, &b, &route(0, 0))), Error::DuplicatePocket as u32);
    assert_eq!(code(w.hub.try_register_spoke(&sym(&w.env, "arb"), &26, &arc, &b, &route(0, 0))), Error::DuplicatePocket as u32);
    assert_eq!(code(w.hub.try_register_spoke(&sym(&w.env, "xlm"), &27, &fresh, &b, &route(0, 0))), Error::DuplicatePocket as u32);
    // The same address on another chain is another spoke.
    w.hub.register_spoke(&sym(&w.env, "arb"), &3, &arc, &b, &route(0, 0));
    for i in 5..MAX_POCKETS {
        let a = w.spoke_address(100 + i, i as usize);
        w.hub.register_spoke(&sym(&w.env, &std::format!("s{i}")), &(100 + i), &a, &b, &route(0, 0));
    }
    let a = w.spoke_address(200, 0);
    assert_eq!(code(w.hub.try_register_spoke(&sym(&w.env, "full"), &200, &a, &b, &route(0, 0))), Error::TooManyPockets as u32);
}

#[test]
fn conservation_codes() {
    let mut w = World::demo();
    let m = Address::generate(&w.env);
    let arc = w.spokes[0].addr.clone();
    let stranger = BytesN::from_array(&w.env, &[9; 32]);
    let body = receipt_body(&w.env, 1, 0, 1_000_000_000, 0, 0);
    // Anyone can make Circle attest a message to the hub from any contract.
    // Only registered spokes are listened to.
    let fake = w.message_from(26, &stranger, &body);
    let att = w.mt.attest(&fake);
    assert!(w.mt.try_receive_message(&w.relayer, &fake, &att).is_err());
    assert_eq!(code(w.hub.try_handle_recv_finalized_message(&26, &stranger, &2000, &body)), Error::UnknownSender as u32);
    // A spoke's address on another chain is not that spoke.
    assert_eq!(code(w.hub.try_handle_recv_finalized_message(&6, &arc, &2000, &body)), Error::UnknownSender as u32);
    // Malformed bodies and messages.
    let junk = Bytes::from_slice(&w.env, &[1, 3, 0]);
    assert_eq!(code(w.hub.try_handle_recv_finalized_message(&26, &arc, &2000, &junk)), Error::BadMessage as u32);
    let short = Bytes::from_array(&w.env, &[0u8; 100]);
    assert_eq!(code(w.hub.try_settle_inbound(&short, &Bytes::new(&w.env))), Error::BadMessage as u32);
    // Flights.
    assert_eq!(code(w.hub.try_flag_overdue(&999)), Error::UnknownFlight as u32);
    let r = w.mv(&m, 0, 2, 20_000 * U + BASE_FEE);
    assert_eq!(code(w.hub.try_flag_overdue(&r.id)), Error::NotOverdue as u32);
    // A burn that mints to someone else.
    let other = BytesN::from_array(&w.env, &[5; 32]);
    let burn = w.burn_from(26, &arc, &other, 1_000_000, 0, 0, &cctp::hook(&w.env, r.id));
    let att = w.mt.attest(&burn);
    assert_eq!(code(w.hub.try_settle_inbound(&burn, &att)), Error::WrongRecipient as u32);
    w.check();
}

#[test]
fn convergence_and_capacity_codes() {
    let mut w = World::three_rails();
    w.fund_vault(200_000 * U); // inside its band; base is 20k below its own
    let m = Address::generate(&w.env);
    let base = sym(&w.env, "base");
    assert_eq!(w.mv(&m, 0, 2, 0).code, Error::BadAmount as u32);
    assert_eq!(w.mv(&m, 0, 2, 9).code, Error::BadAmount as u32, "rounds down to 0 CCTP units");
    assert_eq!(w.mv(&m, 0, 2, BASE_FEE).code, Error::BadAmount as u32, "all fee, nothing credited");
    assert_eq!(w.mv(&m, 0, 2, -U).code, Error::BadAmount as u32);
    assert_eq!(w.mv(&m, 0, 2, 500 * U).code, Error::BelowMinMove as u32);
    assert_eq!(w.mv(&m, 0, 2, 180_000 * U).code, Error::BelowFloor as u32);
    assert_eq!(w.mv(&m, 0, 1, 10_000 * U).code, Error::NoImprovement as u32, "both pockets inside their bands");
    w.hub.set_route(&base, &Route { max_fee_out: 200 * U, ..route(0, 0) });
    assert_eq!(w.mv(&m, 0, 2, 20_200 * U).code, Error::FeeOverBudget as u32);
    w.hub.set_route(&base, &Route { cap: 10_000 * U, ..route(BASE_FEE, 300_000) });
    assert_eq!(w.mv(&m, 0, 2, 20_000 * U + BASE_FEE).code, Error::RouteCapExceeded as u32);
    w.hub.set_route(&base, &route(BASE_FEE, 300_000));
    w.hub.freeze(&true);
    assert_eq!(w.mv(&m, 0, 2, 20_000 * U + BASE_FEE).code, Error::Frozen as u32);
    w.hub.freeze(&false);
    assert!(w.mv(&m, 0, 2, 20_000 * U + BASE_FEE).accepted);
    w.check();
}

#[test]
fn not_landed_and_too_slow() {
    let mut w = World::demo();
    let m = Address::generate(&w.env);
    // 406: arc's money is still in flight. Moving it on would improve D.
    assert!(w.mv(&m, 0, 1, 50_000 * U).accepted);
    assert_eq!(w.mv(&m, 1, 2, 20_000 * U + BASE_FEE).code, Error::NotLanded as u32);
    w.deliver_all(1);
    assert!(w.mv(&m, 0, 2, 60_000 * U + BASE_FEE).accepted);
    w.deliver_all(2);
    // 407: a 300k payout in 20 minutes. Base's money would take 40.
    let due = w.now() + 20 * 60;
    w.hub.approve_obligation(&Payee::Stellar(Address::generate(&w.env)), &(300_000 * U), &0, &due);
    assert_eq!(w.mv(&m, 2, 0, 40_000 * U).code, Error::TooSlow as u32);
    // Arc's money arrives in 5 minutes: allowed.
    assert!(w.mv(&m, 1, 0, 40_000 * U).accepted);
    w.check();
}

#[test]
fn bounded_lists() {
    let mut w = World::demo();
    let m = Address::generate(&w.env);
    for _ in 0..MAX_FLIGHTS {
        assert!(w.mv(&m, 0, 1, 1_000 * U).accepted);
    }
    assert_eq!(w.mv(&m, 0, 1, 1_000 * U).code, Error::TooManyFlights as u32);
    let payee = Payee::Stellar(Address::generate(&w.env));
    let due = w.now() + 30 * 24 * 3600;
    for _ in 0..MAX_OBLIGATIONS {
        w.hub.approve_obligation(&payee, &U, &0, &due);
    }
    assert_eq!(code(w.hub.try_approve_obligation(&payee, &U, &0, &due)), Error::TooManyObligations as u32);
    w.check();
}

#[test]
fn unfunded_payouts_and_report_spam_are_refused() {
    let mut w = World::demo();
    let id = w.hub.approve_obligation(&Payee::Stellar(Address::generate(&w.env)), &(500_000 * U), &0, &w.now());
    assert_eq!(w.execute(id), Err(Error::Unfunded as u32));
    let arc = sym(&w.env, "arc");
    w.hub.request_report(&arc);
    assert_eq!(code(w.hub.try_request_report(&arc)), Error::RateLimited as u32);
    w.advance(crate::REPORT_INTERVAL);
    w.hub.request_report(&arc);
    w.pump();
    w.deliver_all(1);
}

#[test]
fn mandate_codes() {
    let mut w = World::demo();
    let p = params();
    let bands = |w: &World| -> Vec<Band> {
        let mut v = Vec::new(&w.env);
        for x in w.state().pockets.iter() {
            v.push_back(x.pocket.band);
        }
        v
    };
    // 501: heavy weights with a cheap fee multiple would let donations farm fees.
    let greedy = Params { kappa: 1, ..p.clone() };
    let mut heavy = bands(&w);
    let mut b1 = heavy.get_unchecked(1);
    b1.weight_bps = 10 * BPS;
    heavy.set(1, b1);
    assert_eq!(code(w.hub.try_set_mandate(&greedy, &heavy)), Error::DonationRule as u32);
    // 502: a rail slower than the vault's lead time.
    let slow = band(0, 10_000 * U, 0, BPS, LEAD, LEAD);
    let a = w.spoke_address(100, 9);
    assert_eq!(code(w.hub.try_register_spoke(&sym(&w.env, "slow"), &100, &a, &slow, &route(0, 0))), Error::LeadTooShort as u32);
    // 503: malformed bands, or the wrong number of them.
    let weightless = band(0, 10_000 * U, 0, 0, LEAD, ARC_SLA);
    assert_eq!(code(w.hub.try_register_spoke(&sym(&w.env, "zero"), &100, &a, &weightless, &route(0, 0))), Error::BadBand as u32);
    let inverted = band(10_000 * U, 5_000 * U, 0, BPS, LEAD, ARC_SLA);
    assert_eq!(code(w.hub.try_register_spoke(&sym(&w.env, "inv"), &100, &a, &inverted, &route(0, 0))), Error::BadBand as u32);
    let mut short = bands(&w);
    short.pop_back();
    assert_eq!(code(w.hub.try_set_mandate(&p, &short)), Error::BadBand as u32);
    // 504: malformed parameters.
    let bad = Params { kappa: 0, ..p.clone() };
    assert_eq!(code(w.hub.try_set_mandate(&bad, &bands(&w))), Error::BadParams as u32);
    // 505: fees must be whole CCTP units; the vault has no route.
    let ok = band(0, 10_000 * U, 0, BPS, LEAD, ARC_SLA);
    assert_eq!(code(w.hub.try_register_spoke(&sym(&w.env, "odd"), &100, &a, &ok, &route(5, 0))), Error::BadRoute as u32);
    assert_eq!(code(w.hub.try_set_route(&sym(&w.env, "vault"), &route(0, 0))), Error::BadRoute as u32);
    assert_eq!(code(w.hub.try_set_route(&sym(&w.env, "arc"), &Route { cap: 0, ..route(0, 0) })), Error::BadRoute as u32);

    // A valid change also shrinks what is left of today's budgets.
    let m = Address::generate(&w.env);
    assert!(w.mv(&m, 0, 2, 20_000 * U + BASE_FEE).accepted);
    let tighter = Params { fee_budget: 10 * U, tip_budget: 0, ..p };
    w.hub.set_mandate(&tighter, &bands(&w));
    let st = w.check();
    assert_eq!((st.budget.fee_left, st.budget.tip_left), (10 * U, 0));
}

// ----------------------------------------------------------------------
// Authority
// ----------------------------------------------------------------------

#[test]
fn only_circle_delivers_messages_to_the_hub() {
    let mut w = World::demo();
    let arc = w.spokes[0].addr.clone();
    let lie = receipt_body(&w.env, 1, 0, 1_000_000_000_000, 0, 0);
    // Stop mocking authorizations: every require_auth is enforced from here.
    w.env.set_auths(&[]);
    assert!(w.hub.try_handle_recv_finalized_message(&26, &arc, &2000, &lie).is_err());
    assert!(w.hub.try_handle_recv_unfinalized_message(&26, &arc, &1000, &lie).is_err());
    w.env.mock_all_auths();
    assert_eq!(w.check().pockets.get_unchecked(1).e, 0);
}

#[test]
fn only_the_owner_changes_the_mandate_and_the_perimeter() {
    let w = World::demo();
    let env = &w.env;
    let b = band(0, 10_000 * U, 0, BPS, LEAD, ARC_SLA);
    let a = w.spoke_address(100, 9);
    let payee = Payee::Stellar(Address::generate(env));
    let mover = Address::generate(env);
    env.set_auths(&[]);
    assert!(w.hub.try_register_spoke(&sym(env, "x"), &100, &a, &b, &route(0, 0)).is_err());
    assert!(w.hub.try_approve_obligation(&payee, &U, &0, &0).is_err());
    assert!(w.hub.try_set_mandate(&params(), &Vec::new(env)).is_err());
    assert!(w.hub.try_set_route(&sym(env, "arc"), &route(0, 0)).is_err());
    assert!(w.hub.try_freeze(&true).is_err());
    assert!(w.hub.try_evacuate().is_err());
    assert!(w.hub.try_unquarantine(&sym(env, "arc")).is_err());
    assert!(w.hub.try_cancel_obligation(&1).is_err());
    assert!(w.hub.try_transfer_ownership(&mover).is_err());
    // A mover signs its own moves: nobody can move in someone else's name.
    assert!(w.hub.try_move_funds(&mover, &sym(env, "vault"), &sym(env, "base"), &(20_000 * U + BASE_FEE)).is_err());
    env.mock_all_auths();
    assert_eq!(w.state().owner, w.owner);
    let new_owner = Address::generate(env);
    w.hub.transfer_ownership(&new_owner);
    assert_eq!(w.state().owner, new_owner);
    assert_eq!(w.hub.cctp_address(), w.hub_id);
}

// ----------------------------------------------------------------------
// Anomalies and attacks
// ----------------------------------------------------------------------

#[test]
fn replayed_and_forged_messages_are_refused() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    assert!(w.mv(&pilot, 0, 1, 50_000 * U).accepted);
    w.deliver_all(1);
    let payee = Payee::Stellar(Address::generate(&w.env));
    w.hub.approve_obligation(&payee, &(300_000 * U), &0, &(w.now() + 3600));
    assert!(w.mv(&pilot, 1, 0, 50_000 * U).accepted);
    w.deliver(find(&w, is_command), 0);
    let home = match &w.net[find(&w, is_home)] {
        Net::Home { msg, .. } => msg.clone(),
        _ => unreachable!(),
    };
    w.deliver(find(&w, is_home), 0);
    let before = w.check();
    // Replay: Circle's nonce is spent.
    let att = w.mt.attest(&home);
    assert!(w.hub.try_settle_inbound(&home, &att).is_err());
    // Forgery: change the amount; the attestation no longer matches.
    let mut forged = home.clone();
    forged.set(cctp::HEADER_LEN + 68 + 31, 0xff);
    assert!(w.hub.try_settle_inbound(&forged, &att).is_err());
    assert_eq!(w.check(), before);
}

/// A message that mints nothing must not land a flight or stop a rail, whatever
/// its body says.
#[test]
fn a_message_dressed_as_a_burn_is_refused() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    assert!(w.mv(&pilot, 0, 1, 50_000 * U).accepted);
    w.deliver_all(1);
    let payee = Payee::Stellar(Address::generate(&w.env));
    w.hub.approve_obligation(&payee, &(300_000 * U), &0, &(w.now() + 3600));
    let recall = w.mv(&pilot, 1, 0, 50_000 * U);
    assert!(recall.accepted);
    let before = w.check();
    // For the recall that is on its way home, and for no flight at all.
    for id in [recall.id, 999] {
        let msg = w.dressed_as_burn(0, id, 50_000_000_000);
        let att = w.mt.attest(&msg);
        assert_eq!(code(w.hub.try_settle_inbound(&msg, &att)), Error::WrongRecipient as u32);
    }
    assert_eq!(w.check(), before);
}

#[test]
fn a_receipt_claiming_more_than_was_sent_quarantines_the_spoke() {
    let mut w = World::demo();
    let arc = w.spokes[0].addr.clone();
    let lie = receipt_body(&w.env, 1, 0, 1_000_000_000, 1_000_000_000, 0);
    let msg = w.message_from(26, &arc, &lie);
    let att = w.mt.attest(&msg);
    w.mt.receive_message(&w.relayer, &msg, &att);
    assert_eq!(quarantine_reasons(&w), ["overclaim"]);
    let st = w.state();
    assert!(st.pockets.get_unchecked(1).quarantined);
    let m = Address::generate(&w.env);
    assert_eq!(w.mv(&m, 1, 0, 100 * U).code, Error::Quarantined as u32);
}

#[test]
fn a_burn_home_without_a_command_quarantines_the_spoke_and_keeps_the_money() {
    let mut w = World::demo();
    let arc = w.spokes[0].addr.clone();
    let hub = w.hub_id.clone();
    let burn = w.burn_from(26, &arc, &hub, 10_000_000, 0, 0, &cctp::hook(&w.env, 999));
    let att = w.mt.attest(&burn);
    let got = w.hub.settle_inbound(&burn, &att);
    assert_eq!(got, 100_000_000);
    assert_eq!(quarantine_reasons(&w), ["no_cmd"]);
    assert!(w.state().pockets.get_unchecked(1).quarantined);
    assert_eq!(w.vault_balance(), 400_000 * U + got);
}

#[test]
fn a_burn_home_for_another_amount_quarantines_the_spoke() {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    assert!(w.mv(&pilot, 0, 1, 50_000 * U).accepted);
    w.deliver_all(1);
    let r = w.mv(&pilot, 1, 2, 20_000 * U + BASE_FEE);
    assert!(r.accepted);
    // Arc burns home 1 USDC instead of what the RECALL said. The real spoke
    // cannot; a different build behind the same address could.
    let arc = w.spokes[0].addr.clone();
    let hub = w.hub_id.clone();
    let burn = w.burn_from(26, &arc, &hub, 1_000_000, 0, 0, &cctp::hook(&w.env, r.id));
    let att = w.mt.attest(&burn);
    w.hub.settle_inbound(&burn, &att);
    assert_eq!(quarantine_reasons(&w), ["amount"]);
    assert!(w.state().pockets.get_unchecked(1).quarantined);
}

#[test]
fn a_payment_from_outside_is_an_inflow() {
    let mut w = World::demo();
    let customer = BytesN::from_array(&w.env, &[0x42; 32]);
    let hub = w.hub_id.clone();
    let burn = w.burn_from(6, &customer, &hub, 5_000_000, 100_000, 50_000, &Bytes::new(&w.env));
    let att = w.mt.attest(&burn);
    let got = w.hub.settle_inbound(&burn, &att);
    assert_eq!(got, (5_000_000 - 50_000) * 10);
    let st = w.state();
    assert!(!st.pockets.iter().any(|p| p.quarantined));
    assert_eq!(st.pockets.get_unchecked(0).e, 400_000 * U + got);
}

#[test]
fn fast_messages_are_shown_but_never_booked() {
    let w = World::demo();
    let arc = w.spokes[0].addr.clone();
    let body = receipt_body(&w.env, 1, 0, 1_000_000_000, 0, 0);
    let nonce = BytesN::from_array(&w.env, &[1; 32]);
    let msg = super::mock::message(&w.env, 26, 27, &nonce, &arc, &w.hub_id, &cctp::zero32(&w.env), 1000, &body);
    let att = w.mt.attest(&msg);
    w.mt.receive_message(&w.relayer, &msg, &att);
    let book = w.state().pockets.get_unchecked(1).book;
    assert_eq!((book.seq, book.bal), (0, 0));
}
