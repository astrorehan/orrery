//! The venue pocket: owner-approved yield on Stellar, tested against the
//! testnet mock venue. A move between the vault and a venue completes in one
//! transaction; any other pair is refused (108); the breaker refuses new money
//! into a venue whose share rate has fallen (414).
//!
//! These scenarios call the hub directly instead of `World::mv`, because the
//! world's ghost ledger models spokes only.

use super::world::*;
use crate::errors::Error;
use crate::{Payee, PocketKind, Route, BPS};
use orrery_venue_mock::{MockVenue, MockVenueClient, SCALE};
use soroban_sdk::testutils::{Address as _, MockAuth, MockAuthInvoke};
use soroban_sdk::{token, Address, IntoVal, InvokeError, Symbol};
use std::string::{String, ToString};
use std::vec::Vec as StdVec;

const VENUE_SLA: u64 = 5;
const APR_BPS: u32 = 500;
const CAP: i128 = 120_000 * U;

fn code<T: core::fmt::Debug>(r: Result<T, Result<Error, InvokeError>>) -> u32 {
    match r {
        Err(Ok(e)) => e as u32,
        other => panic!("expected a law code, got {other:?}"),
    }
}

fn venue_route(cap: i128) -> Route {
    Route { max_fee_out: 0, max_fee_home: 0, cap }
}

struct Setup {
    w: World,
    venue: MockVenueClient<'static>,
    mover: Address,
}

impl Setup {
    fn s(&self, name: &str) -> Symbol {
        sym(&self.w.env, name)
    }

    fn in_venue(&self) -> i128 {
        self.venue.balance(&self.w.hub.address)
    }

    /// A payout of `amount` due in two hours, inside the vault's lead time,
    /// so the vault's band rises by `amount` now.
    fn payout_ahead(&self, amount: i128) {
        let payee = Payee::Stellar(Address::generate(&self.w.env));
        self.w.hub.approve_obligation(&payee, &amount, &0, &(self.w.now() + 2 * 3600));
    }
}

/// The demo treasury (400k USDC in a vault banded 100k..250k) plus a venue
/// `yield` banded 0..150k as pocket 4, paying 5% a year from its reserve.
fn setup() -> Setup {
    let w = World::demo();
    let admin = Address::generate(&w.env);
    let id = w.env.register(MockVenue, (w.usdc.clone(), admin, APR_BPS));
    token::StellarAssetClient::new(&w.env, &w.usdc).mint(&id, &(10_000 * U));
    let i = w.hub.register_venue(&sym(&w.env, "yield"), &id, &band(0, 150_000 * U, 0, BPS, LEAD, VENUE_SLA), &venue_route(CAP));
    assert_eq!(i, 4);
    let mover = Address::generate(&w.env);
    Setup { venue: MockVenueClient::new(&w.env, &id), w, mover }
}

#[test]
fn a_deposit_completes_in_one_transaction_and_earns_its_tip() {
    let s = setup();
    let w = &s.w;
    let (vault, venue) = (s.s("vault"), s.s("yield"));
    assert_eq!(w.state().pockets.get_unchecked(4).pocket.kind, PocketKind::Venue(s.venue.address.clone()));

    let amount = 100_000 * U;
    let q = w.hub.quote_move(&vault, &venue, &amount);
    assert_eq!((q.amount, q.fee, q.credit), (amount, 0, amount), "no bridge, no fee");
    assert_eq!(q.deadline, w.now() + VENUE_SLA);

    // Only the mover signs. The hub authorizes the one USDC transfer itself.
    w.env.mock_auths(&[MockAuth {
        address: &s.mover,
        invoke: &MockAuthInvoke {
            contract: &w.hub.address,
            fn_name: "move_funds",
            args: (&s.mover, &vault, &venue, amount).into_val(&w.env),
            sub_invokes: &[],
        },
    }]);
    let r = w.hub.move_funds(&s.mover, &vault, &venue, &amount);
    w.env.mock_all_auths();
    assert!(r.accepted);
    assert_eq!(r.quote, q);
    let names: StdVec<String> = hub_events(w).into_iter().map(|(n, _)| n).collect();
    assert_eq!(names, ["moved", "landed"]);

    let st = w.state();
    assert!(st.flights.is_empty(), "a venue move is never in flight");
    let p = st.pockets.get_unchecked(4);
    assert_eq!((p.e, p.w), (amount, amount));
    assert_eq!(s.in_venue(), amount);
    // The tip (1 USDC, the cap) is owed at once and stays in the hub until claimed.
    assert_eq!(w.hub.tips_owed(&s.mover), U);
    assert_eq!(w.vault_balance(), 300_000 * U);
    assert_eq!(st.pockets.get_unchecked(0).e, 300_000 * U - U);
}

#[test]
fn a_venue_trades_only_with_the_vault() {
    let s = setup();
    let w = &s.w;
    for (from, to) in [("yield", "arc"), ("arc", "yield"), ("base", "yield"), ("yield", "eth")] {
        let r = w.hub.move_funds(&s.mover, &s.s(from), &s.s(to), &(10_000 * U));
        assert_eq!((r.accepted, r.code), (false, Error::VenueRoute as u32), "{from} -> {to}");
        assert_eq!(code(w.hub.try_quote_move(&s.s(from), &s.s(to), &(10_000 * U))), Error::VenueRoute as u32);
    }
}

#[test]
fn the_route_cap_bounds_each_move() {
    let s = setup();
    let w = &s.w;
    let r = w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(CAP + 10));
    assert_eq!((r.accepted, r.code), (false, Error::RouteCapExceeded as u32));
    w.hub.set_route(&s.s("yield"), &venue_route(50_000 * U));
    let r = w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(60_000 * U));
    assert_eq!(r.code, Error::RouteCapExceeded as u32);
    assert!(w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(50_000 * U)).accepted);
}

#[test]
fn money_earns_interest_and_comes_back_when_the_vault_needs_it() {
    let s = setup();
    let w = &s.w;
    assert!(w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(100_000 * U)).accepted);
    // Nothing pulls money out of a venue that sits inside its band.
    let r = w.hub.move_funds(&s.mover, &s.s("yield"), &s.s("vault"), &(10_000 * U));
    assert_eq!(r.code, Error::NoImprovement as u32);

    w.advance(10 * DAY);
    // 5% a year for 10 days: the rate is 1.0013698 USDC per share.
    let grown = 100_000 * U * 10_013_698 / SCALE;
    assert_eq!(s.in_venue(), grown);
    assert_eq!(w.state().pockets.get_unchecked(4).e, grown);

    // A 250k payout ahead lifts the vault's band to 350k..500k; the vault
    // holds about 300k, so pulling 50k back is now an improvement.
    s.payout_ahead(250_000 * U);
    let before = w.vault_balance();
    let r = w.hub.move_funds(&s.mover, &s.s("yield"), &s.s("vault"), &(50_000 * U));
    assert!(r.accepted, "{r:?}");
    assert_eq!(r.quote.fee, 0);
    assert_eq!(w.vault_balance(), before + 50_000 * U);
    let left = s.in_venue();
    assert!((grown - 50_000 * U - left).abs() <= 1, "the venue keeps at most a stroop of rounding");
    assert_eq!(w.state().pockets.get_unchecked(4).e, left);
}

#[test]
fn the_breaker_refuses_new_money_after_a_loss_but_lets_money_out() {
    let s = setup();
    let w = &s.w;
    assert!(w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(60_000 * U)).accepted);

    // The venue loses 2%: its rate falls below the hub's mark.
    assert!(!w.state().pockets.get_unchecked(4).impaired);
    s.venue.haircut(&200);
    assert_eq!(s.in_venue(), 60_000 * U * 98 / 100);
    assert!(w.state().pockets.get_unchecked(4).impaired);
    let r = w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(20_000 * U));
    assert_eq!((r.accepted, r.code), (false, Error::VenueImpaired as u32));
    assert_eq!(code(w.hub.try_quote_move(&s.s("vault"), &s.s("yield"), &(20_000 * U))), Error::VenueImpaired as u32);

    // Money still comes out when the vault needs it.
    s.payout_ahead(300_000 * U);
    let r = w.hub.move_funds(&s.mover, &s.s("yield"), &s.s("vault"), &(50_000 * U));
    assert!(r.accepted, "{r:?}");
    // And the breaker stays on: the mark does not follow the rate down.
    let r = w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(5_000 * U));
    assert_eq!(r.code, Error::VenueImpaired as u32);
}

#[test]
fn evacuate_pulls_everything_out_of_the_venue() {
    let s = setup();
    let w = &s.w;
    assert!(w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(100_000 * U)).accepted);
    w.advance(DAY);
    let (before, inside) = (w.vault_balance(), s.in_venue());
    assert!(inside > 100_000 * U);
    w.hub.evacuate();
    let names: StdVec<String> = hub_events(w).into_iter().map(|(n, _)| n).collect();
    assert!(names.contains(&"evacuated".to_string()));
    assert!(s.in_venue() <= 1);
    assert_eq!(w.vault_balance(), before + inside);
    // Frozen: nothing moves back in.
    let r = w.hub.move_funds(&s.mover, &s.s("vault"), &s.s("yield"), &(10_000 * U));
    assert_eq!(r.code, Error::Frozen as u32);
}

#[test]
fn registering_a_venue_keeps_the_perimeter_rules() {
    let s = setup();
    let w = &s.w;
    let b = band(0, 10_000 * U, 0, BPS, LEAD, VENUE_SLA);
    let other = w.env.register(MockVenue, (w.usdc.clone(), Address::generate(&w.env), APR_BPS));
    let dup_name = w.hub.try_register_venue(&s.s("yield"), &other, &b, &venue_route(CAP));
    assert_eq!(code(dup_name), Error::DuplicatePocket as u32);
    let dup_venue = w.hub.try_register_venue(&s.s("yield2"), &s.venue.address, &b, &venue_route(CAP));
    assert_eq!(code(dup_venue), Error::DuplicatePocket as u32);
    let fees = Route { max_fee_out: 10, max_fee_home: 0, cap: CAP };
    assert_eq!(code(w.hub.try_register_venue(&s.s("yield2"), &other, &b, &fees)), Error::BadRoute as u32);
    assert_eq!(code(w.hub.try_register_venue(&s.s("yield2"), &other, &b, &venue_route(0))), Error::BadRoute as u32);
    assert_eq!(code(w.hub.try_set_route(&s.s("yield"), &fees)), Error::BadRoute as u32);
    // A venue band needs an SLA like any pocket outside the vault.
    let instant = band(0, 10_000 * U, 0, BPS, LEAD, 0);
    assert_eq!(code(w.hub.try_register_venue(&s.s("yield2"), &other, &instant, &venue_route(CAP))), Error::BadBand as u32);
    assert_eq!(w.hub.register_venue(&s.s("yield2"), &other, &b, &venue_route(CAP)), 5);
}
