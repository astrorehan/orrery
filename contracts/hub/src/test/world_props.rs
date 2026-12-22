//! P1-P5 and the ledger invariants on random multi-chain runs.
//!
//! Each case builds the demo treasury (vault, Arc, Base, Ethereum) and runs a
//! random sequence of actions by random actors: the Pilot (greedy, checked
//! against the pure laws), a griefer making random moves, relayers delivering
//! messages in any order with any fee, stalled rails, customers paying
//! spokes, donors, the owner approving and cancelling payouts and closing
//! breakers, keepers flagging late flights and executing payouts, and
//! attackers replaying and forging messages. After every action,
//! `World::check` verifies everything again; `World::mv` adds the checks that
//! belong to a move.
//!
//! `ORRERY_WORLD_CASES` sets the number of random worlds (default 24) and
//! `ORRERY_SOAK_RUNS` the number of 2,000-action soak runs (default 5).

use super::world::*;
use crate::ledger::VAULT;
use crate::errors::Error;
use crate::{cctp, Payee, SpokeAddr, Stage};
use proptest::prelude::*;
use proptest::strategy::ValueTree;
use proptest::test_runner::TestRunner;
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, Bytes, BytesN};
use std::vec;

#[derive(Clone, Debug)]
pub enum Act {
    /// Keeper duties, then the best move by the greedy policy (P4).
    Pilot,
    /// A random move by a griefer: wrong pockets, odd amounts, anything.
    Move { from: u8, to: u8, amount: i128 },
    /// An impatient mover closes a gap with money that may not be there yet,
    /// or past a floor, a route cap, a payout or a budget.
    Rush { from: u8, to: u8, pick: u8, extra: u16 },
    /// A sniper covers the vault's payout need through the slowest rail that
    /// holds landed money (407 when the payout is closer than that rail's SLA).
    Snipe { less: u16 },
    /// A relayer delivers one message, CCTP charges some fee.
    Deliver { pick: u16, fee: u16 },
    Advance { secs: u16 },
    /// A customer pays a spoke on its own chain.
    Deposit { k: u8, usdc: u16 },
    /// Someone sends USDC straight to the hub.
    Donate { usdc: u16 },
    /// Anyone calls `report()` on a spoke.
    Report { k: u8 },
    RequestReport { k: u8 },
    /// A payout; with `count` above 1, a standing order of `count` instalments `every` seconds apart.
    Approve { usdc: u32, due_in: u16, cctp: bool, every: u16, count: u8 },
    Execute { pick: u8 },
    Cancel { pick: u8 },
    Flag { pick: u8 },
    Unquarantine { k: u8 },
    Claim,
    /// Iris or a chain stops (or resumes) for one rail.
    Stall { k: u8, on: bool },
    Freeze { on: bool },
    Evacuate,
    Attack { kind: u8, pick: u16 },
    /// Deliver everything; the view must then be exact.
    Rest { seed: u16 },
}

pub fn act() -> impl Strategy<Value = Act> {
    prop_oneof![
        14 => Just(Act::Pilot),
        10 => (0u8..5, 0u8..5, amount()).prop_map(|(from, to, amount)| Act::Move { from, to, amount }),
        6 => (0u8..4, 0u8..4, any::<u8>(), 0u16..5_000).prop_map(|(from, to, pick, extra)| Act::Rush { from, to, pick, extra }),
        3 => (0u16..2_000).prop_map(|less| Act::Snipe { less }),
        30 => (any::<u16>(), any::<u16>()).prop_map(|(pick, fee)| Act::Deliver { pick, fee }),
        10 => (0u16..2_700).prop_map(|secs| Act::Advance { secs }),
        3 => (0u8..3, 1u16..30_000).prop_map(|(k, usdc)| Act::Deposit { k, usdc }),
        2 => (1u16..50_000).prop_map(|usdc| Act::Donate { usdc }),
        3 => (0u8..3).prop_map(|k| Act::Report { k }),
        2 => (0u8..4).prop_map(|k| Act::RequestReport { k }),
        4 => (1u32..200_000, 0u16..20_000, any::<bool>(), 0u16..14_400, prop_oneof![3 => Just(1u8), 1 => 2u8..6])
            .prop_map(|(usdc, due_in, cctp, every, count)| Act::Approve { usdc, due_in, cctp, every, count }),
        4 => any::<u8>().prop_map(|pick| Act::Execute { pick }),
        1 => any::<u8>().prop_map(|pick| Act::Cancel { pick }),
        3 => any::<u8>().prop_map(|pick| Act::Flag { pick }),
        3 => (0u8..3).prop_map(|k| Act::Unquarantine { k }),
        2 => Just(Act::Claim),
        3 => (0u8..3, any::<bool>()).prop_map(|(k, on)| Act::Stall { k, on }),
        // Frozen about a quarter of the time (evacuations freeze too).
        4 => prop::bool::weighted(0.1).prop_map(|on| Act::Freeze { on }),
        1 => Just(Act::Evacuate),
        4 => (0u8..6, any::<u16>()).prop_map(|(kind, pick)| Act::Attack { kind, pick }),
        2 => any::<u16>().prop_map(|seed| Act::Rest { seed }),
    ]
}

/// Mostly sensible amounts, with sub-unit dust that exercises the rounding to
/// whole CCTP units, and sometimes zero or negative ones.
fn amount() -> impl Strategy<Value = i128> {
    prop_oneof![
        1 => (-10i128..=0).prop_map(|x| x * U),
        19 => (1i128..120_000).prop_map(|usdc| usdc * U + (usdc % 7) * 1_000_003),
    ]
}

pub fn run(acts: &[Act]) -> World {
    let mut w = World::demo();
    let pilot = Address::generate(&w.env);
    let griefer = Address::generate(&w.env);
    w.check();
    for a in acts {
        step(&mut w, a, &pilot, &griefer);
        w.check();
    }
    w.deliver_all(acts.len() as u64);
    w.check();
    w
}

fn step(w: &mut World, a: &Act, pilot: &Address, griefer: &Address) {
    let n = w.pockets();
    let spokes = w.spokes.len();
    match *a {
        Act::Pilot => {
            let st = w.state();
            for f in st.flights.iter() {
                let rail = crate::ledger::late_rail(&f);
                if st.now > f.deadline && !st.pockets.get_unchecked(rail).quarantined {
                    assert_eq!(w.flag(f.id), Ok(()));
                }
            }
            for o in st.obligations.iter() {
                if st.now >= o.due {
                    let _ = w.execute(o.id);
                }
            }
            if let Some((from, to, q)) = best_move(&w.state()) {
                let r = w.mv(pilot, from, to, q.amount);
                assert!(r.accepted, "P4: the contract refused a lawful move: {r:?}");
            }
        }
        Act::Move { from, to, amount } => {
            w.mv(griefer, from as u32 % (n + 1), to as u32 % (n + 1), amount);
        }
        Act::Rush { from, to, pick, extra } => {
            let (from, to) = (from as u32 % n, to as u32 % n);
            if from != to {
                let st = w.state();
                let (p, q) = (st.pockets.get_unchecked(from), st.pockets.get_unchecked(to));
                // Sized from e, which counts money still in flight, not from w.
                let gap = match pick % 4 {
                    0 => q.lo_eff - q.e,
                    1 if p.hi_eff != crate::UNBOUNDED => p.e - p.hi_eff,
                    // Part of it still in flight to the source.
                    2 => (p.w + p.e) / 2 - p.pocket.band.floor,
                    _ => p.e - p.pocket.band.floor,
                };
                let fee = q.pocket.route.max_fee_out + p.pocket.route.max_fee_home;
                w.mv(griefer, from, to, gap.max(0) + fee + extra as i128 * U / 10);
            }
        }
        Act::Snipe { less } => {
            let st = w.state();
            let v = st.pockets.get_unchecked(VAULT);
            let need = v.lo_eff - v.e;
            let fee = |p: &crate::PocketView| p.pocket.route.max_fee_home;
            let slowest = st
                .pockets
                .iter()
                .filter(|p| p.index != VAULT && p.w - p.pocket.band.floor > fee(p))
                .max_by_key(|p| p.pocket.band.sla_secs);
            if let (true, Some(p)) = (need > 0, slowest) {
                let credit = need.min(p.w - p.pocket.band.floor - fee(&p)) - less as i128 * U / 100;
                w.mv(griefer, p.index, VAULT, credit + fee(&p));
            }
        }
        Act::Deliver { pick, fee } => {
            let ready = w.deliverable_indexes();
            if !ready.is_empty() {
                w.deliver(ready[pick as usize % ready.len()], fee as u64);
            }
        }
        Act::Advance { secs } => w.advance(secs as u64),
        Act::Deposit { k, usdc } => w.deposit(k as usize % spokes, usdc as i128 * 1_000_000),
        Act::Donate { usdc } => w.fund_vault(usdc as i128 * U),
        Act::Report { k } => w.report(k as usize % spokes),
        Act::RequestReport { k } => match w.hub.try_request_report(&w.name(k as u32)) {
            Ok(_) => w.pump(),
            Err(Ok(e)) => assert!(e == Error::RateLimited || e == Error::UnknownPocket),
            Err(e) => panic!("request_report failed outside the laws: {e:?}"),
        },
        Act::Approve { usdc, due_in, cctp, every, count } => {
            // Now and then "as soon as the notice allows".
            let due = if due_in % 8 == 0 { 0 } else { w.now() + due_in as u64 };
            let (payee, max_fee) = if cctp {
                let to = SpokeAddr { domain: 6, address: BytesN::from_array(&w.env, &[0x77; 32]) };
                (Payee::Cctp(to), 2_000_000)
            } else {
                (Payee::Stellar(Address::generate(&w.env)), 0)
            };
            let amount = usdc as i128 * U;
            let r = if count > 1 {
                w.hub.try_approve_standing_order(&payee, &amount, &max_fee, &due, &(every as u64), &(count as u32))
            } else {
                w.hub.try_approve_obligation(&payee, &amount, &max_fee, &due)
            };
            match r {
                Ok(_) | Err(Ok(Error::TooManyObligations)) => {}
                Err(Ok(Error::BadSchedule)) => assert!((every as u64) < crate::laws::MIN_EVERY),
                Err(e) => panic!("approve failed: {e:?}"),
            }
        }
        Act::Execute { pick } => {
            let st = w.state();
            if st.obligations.is_empty() {
                assert_eq!(w.execute(1_000_000), Err(Error::UnknownObligation as u32));
            } else {
                let o = st.obligations.get_unchecked(pick as u32 % st.obligations.len());
                let r = w.execute(o.id);
                assert!(matches!(r, Ok(()) | Err(106) | Err(412)), "execute: {r:?}");
            }
        }
        Act::Cancel { pick } => {
            let st = w.state();
            if !st.obligations.is_empty() {
                let o = st.obligations.get_unchecked(pick as u32 % st.obligations.len());
                w.hub.cancel_obligation(&o.id);
            }
        }
        Act::Flag { pick } => {
            let st = w.state();
            if st.flights.is_empty() {
                assert!(matches!(w.hub.try_flag_overdue(&1_000_000), Err(Ok(Error::UnknownFlight))));
            } else {
                let f = st.flights.get_unchecked(pick as u32 % st.flights.len());
                match w.flag(f.id) {
                    Ok(()) => assert!(st.now > f.deadline),
                    Err(code) => assert!(code == Error::NotOverdue as u32 && st.now <= f.deadline),
                }
            }
        }
        Act::Unquarantine { k } => w.hub.unquarantine(&w.name(k as u32 % spokes as u32 + 1)),
        Act::Claim => {
            w.claim(pilot);
            w.claim(griefer);
        }
        Act::Stall { k, on } => w.spokes[k as usize % spokes].stalled = on,
        Act::Freeze { on } => w.hub.freeze(&on),
        Act::Evacuate => w.evacuate(),
        Act::Attack { kind, pick } => attack(w, kind, pick),
        Act::Rest { seed } => w.deliver_all(seed as u64),
    }
}

/// Attacks with real CCTP messages. None of them may change the hub's state,
/// except a genuine payment from outside, which is a donation.
fn attack(w: &mut World, kind: u8, pick: u16) {
    let before = w.state();
    let remote = BytesN::from_array(&w.env, &super::mock::REMOTE_MESSENGER);
    match kind {
        // Replay a message that was already delivered.
        0 => {
            if w.delivered.is_empty() {
                return;
            }
            let m = w.delivered[pick as usize % w.delivered.len()].clone();
            let att = w.mt.attest(&m);
            if cctp::parse_header(&m).unwrap().sender == remote {
                assert!(w.hub.try_settle_inbound(&m, &att).is_err(), "a replayed burn was settled");
            } else {
                assert!(w.mt.try_receive_message(&w.relayer, &m, &att).is_err(), "a replayed receipt was accepted");
            }
        }
        // Forge: raise the amount of a burn home, keep Circle's attestation.
        1 => {
            let Some(m) = w.net.iter().find_map(|x| match x {
                Net::Home { msg, .. } => Some(msg.clone()),
                _ => None,
            }) else {
                return;
            };
            let att = w.mt.attest(&m);
            let mut forged = m.clone();
            let at = cctp::HEADER_LEN + 68 + 30;
            forged.set(at, forged.get_unchecked(at).wrapping_add(1));
            assert!(w.hub.try_settle_inbound(&forged, &att).is_err(), "a forged burn was settled");
        }
        // A receipt from a contract that is not a spoke (Circle attests it:
        // anyone can send a message from any chain).
        2 => {
            let stranger = BytesN::from_array(&w.env, &[0x99; 32]);
            let body = receipt_body(&w.env, u64::MAX, 0, 1_000_000_000_000, 0, 0);
            let msg = w.message_from(26, &stranger, &body);
            let att = w.mt.attest(&msg);
            assert!(w.mt.try_receive_message(&w.relayer, &msg, &att).is_err(), "a stranger's receipt was booked");
        }
        // A burn that mints to someone else, presented to the hub.
        3 => {
            let arc = w.spokes[0].addr.clone();
            let other = BytesN::from_array(&w.env, &[0x55; 32]);
            let burn = w.burn_from(26, &arc, &other, 1_000_000, 0, 0, &cctp::hook(&w.env, pick as u64));
            let att = w.mt.attest(&burn);
            assert!(matches!(w.hub.try_settle_inbound(&burn, &att), Err(Ok(Error::WrongRecipient))));
        }
        // A message dressed as a spoke's burn, for a flight on its way home if
        // there is one.
        4 => {
            let home = before.flights.iter().find(|f| f.stage == Stage::Recall || f.stage == Stage::Hop1);
            let (k, id, amount6) = home.map_or((0, pick as u64, 1_000_000), |f| (f.from as usize - 1, f.id, f.amount / 10));
            let msg = w.dressed_as_burn(k, id, amount6);
            let att = w.mt.attest(&msg);
            assert!(matches!(w.hub.try_settle_inbound(&msg, &att), Err(Ok(Error::WrongRecipient))));
        }
        // A genuine payment from outside the perimeter: a donation.
        _ => {
            let customer = BytesN::from_array(&w.env, &[0x42; 32]);
            let hub = w.hub_id.clone();
            let amount6 = 1_000_000 * (1 + pick as i128 % 500);
            let burn = w.burn_from(6, &customer, &hub, amount6, 0, 0, &Bytes::new(&w.env));
            let att = w.mt.attest(&burn);
            let got = w.hub.settle_inbound(&burn, &att);
            assert_eq!(got, amount6 * 10);
            w.expected_total += got;
            return;
        }
    }
    assert_eq!(before, w.state(), "an attack changed the hub's state");
}

fn env_or(name: &str, default: u32) -> u32 {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

fn cases() -> u32 {
    env_or("ORRERY_WORLD_CASES", 24)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: cases(), max_shrink_iters: 512, ..ProptestConfig::default() })]

    #[test]
    fn the_laws_hold_in_any_world(acts in prop::collection::vec(act(), 20..140)) {
        run(&acts);
    }
}

/// Five long runs of 2,000 random actions each (MOONSHOT.md section 4 asks
/// for 10,000), with a fixed seed. Also shows the runs were not vacuous.
#[test]
fn ten_thousand_actions() {
    let mut runner = TestRunner::deterministic();
    let mut total = Stats::default();
    let runs = env_or("ORRERY_SOAK_RUNS", 5);
    for _ in 0..runs {
        let acts = prop::collection::vec(act(), 2_000).new_tree(&mut runner).unwrap().current();
        let w = run(&acts);
        let s = &w.stats;
        total.accepted += s.accepted;
        total.landed += s.landed;
        total.forwarded += s.forwarded;
        total.redirected += s.redirected;
        total.paid += s.paid;
        total.repeated += s.repeated;
        total.quarantines += s.quarantines;
        total.backlog_seen += s.backlog_seen;
        total.suspense_seen += s.suspense_seen;
        for (code, count) in &s.rejected {
            *total.rejected.entry(*code).or_default() += count;
        }
    }
    std::println!("{total:#?}");
    if runs < 5 {
        return;
    }
    assert!(total.accepted >= 100, "{total:?}");
    assert!(total.landed >= 100 && total.forwarded >= 5 && total.paid >= 20 && total.repeated >= 3, "{total:?}");
    assert!(total.quarantines >= 5 && total.suspense_seen >= 5, "{total:?}");
    // 403, 406, 410 and 412 need rarer coincidences; hub_unit covers them.
    for code in [101, 102, 301, 401, 402, 405, 407, 408, 409, 411] {
        assert!(total.rejected.contains_key(&code), "no move was refused with {code}: {total:?}");
    }
}
