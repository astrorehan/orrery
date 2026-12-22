//! Property tests of the pure laws (`laws.rs`) and ledger rules (`ledger.rs`).
//! No contract here: these pin down the math the contract relies on.

use super::world::quiet_env;
use crate::errors::Error;
use crate::laws::*;
use crate::ledger::{self, VAULT};
use crate::types::{Band, Flight, Params, Stage};
use proptest::prelude::*;
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, Env};
use std::vec::Vec;

const U: i128 = 10_000_000;
const NOW: u64 = 1_000_000;

fn arb_params() -> impl Strategy<Value = Params> {
    (1i128..5_000, 1i128..100, 1i128..50, 0i128..1_000, 0i128..500, 0i128..=1_000, 0i128..10).prop_map(
        |(min_move, eps, kappa, fee_budget, tip_budget, rate, cap)| Params {
            min_move: min_move * U,
            epsilon: eps * U / 10,
            kappa,
            fee_budget: fee_budget * U,
            tip_budget: tip_budget * U,
            tip_rate_ppm: rate,
            tip_cap: cap * U,
        },
    )
}

fn arb_band(vault: bool) -> impl Strategy<Value = Band> {
    (0i128..500_000, prop::option::weighted(0.85, 0i128..500_000), 0i128..200_000, 1i128..=MAX_WEIGHT_BPS, 0u64..20_000, 1u64..7_200)
        .prop_map(move |(lo, width, floor, weight, lead, sla)| Band {
            lo: lo * U,
            hi: width.map_or(UNBOUNDED, |x| (lo + x) * U),
            floor: floor * U,
            weight_bps: weight,
            lead_secs: lead,
            sla_secs: if vault { 0 } else { sla },
        })
}

/// A consistent side: 0 <= w <= e, and a backlog only when suspense took e down to w.
fn arb_side(vault: bool) -> impl Strategy<Value = Side> {
    (arb_band(vault), 0i128..1_000_000, 0i128..300_000, 0i128..300_000, prop::option::of(0u64..20_000), prop::option::weighted(0.2, 1i128..100_000))
        .prop_map(|(band, w, flying, owed, due_in, backlog)| {
            let backlog = backlog.map_or(0, |b| b * U);
            let e = if backlog > 0 { w * U } else { (w + flying) * U };
            Side { band, e, w: w * U, owed: owed * U, next_due: due_in.map(|d| NOW + d), backlog }
        })
}

fn d_of(sides: &[&Side]) -> i128 {
    sides.iter().map(|s| weighted_deviation(&s.band, s.e, s.owed)).sum()
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 2_000, ..ProptestConfig::default() })]

    /// An accepted move changes D by exactly its gain (other pockets are
    /// untouched), and the gain met every law.
    #[test]
    fn an_accepted_move_drops_d_by_its_gain(
        params in arb_params(), fee_left in 0i128..2_000,
        p in arb_side(false), q in arb_side(false), other in arb_side(false),
        credit in 0i128..400_000, fee in 0i128..50,
    ) {
        let (credit, fee, fee_left) = (credit * U, fee * U / 10, fee_left * U);
        if let Ok(v) = check_move(&params, fee_left, NOW, &p, &q, credit, fee) {
            let before = d_of(&[&p, &q, &other]);
            let p2 = Side { e: p.e - credit - fee, w: p.w - credit - fee, ..p.clone() };
            let q2 = Side { e: q.e + credit - credit.min(q.backlog), ..q.clone() };
            prop_assert_eq!(before - d_of(&[&p2, &q2, &other]), v.gain);
            prop_assert!(v.gain >= v.required);
            prop_assert_eq!(v.required, required_gain(&params, fee));
            prop_assert!(v.required >= params.epsilon * BPS && v.required >= params.kappa * fee * BPS);
            prop_assert!(credit >= params.min_move && fee <= fee_left);
            prop_assert!(p2.e >= p.band.floor && p2.w >= p.band.floor);
            if let Some(due) = q.next_due {
                prop_assert!(NOW + p.band.sla_secs + q.band.sla_secs <= due);
            }
        }
    }

    /// 406 always means "a good move, retry once the money has landed", and
    /// 407 always means "a good move, but this route is too slow".
    #[test]
    fn capacity_codes_name_good_moves(
        params in arb_params(), p in arb_side(false), q in arb_side(false),
        credit in 1i128..400_000, fee in 0i128..50,
    ) {
        let (credit, fee) = (credit * U, fee * U / 10);
        let fee_left = i128::MAX / 4;
        match check_move(&params, fee_left, NOW, &p, &q, credit, fee) {
            Err(Error::NotLanded) => {
                let landed = Side { w: p.e, ..p.clone() };
                prop_assert!(check_move(&params, fee_left, NOW, &landed, &q, credit, fee).is_ok());
            }
            Err(Error::TooSlow) => {
                let no_payout = Side { next_due: None, ..q.clone() };
                let r = check_move(&params, fee_left, NOW, &p, &no_payout, credit, fee);
                prop_assert!(r.is_ok() || r == Err(Error::NotLanded));
            }
            Err(Error::NoImprovement) => {
                let before = d_of(&[&p, &q]);
                let p2 = Side { e: p.e - credit - fee, ..p.clone() };
                let q2 = Side { e: q.e + credit - credit.min(q.backlog), ..q.clone() };
                prop_assert!(before - d_of(&[&p2, &q2]) < required_gain(&params, fee));
            }
            _ => {}
        }
    }

    /// Fees and tips are paid for by the improvement: for every accepted move,
    /// (fee + tip) * kappa * BPS * PPM <= gain * (PPM + kappa * rate).
    /// With the donation rule this means a donation X can never unlock more
    /// than X of fees and tips (see `a_donation_never_pays_for_itself`).
    #[test]
    fn fees_and_tips_are_paid_for_by_the_gain(
        params in arb_params(), p in arb_side(false), q in arb_side(false),
        credit in 1i128..400_000, fee in 0i128..50,
    ) {
        let (credit, fee) = (credit * U, fee * U / 10);
        if let Ok(v) = check_move(&params, i128::MAX / 4, NOW, &p, &q, credit, fee) {
            let tip = tip_for(&params, v.gain);
            prop_assert!(tip <= params.tip_cap);
            prop_assert!((fee + tip) * params.kappa * BPS * PPM <= v.gain * (PPM + params.kappa * params.tip_rate_ppm));
        }
    }

    /// Tips are linear in the improvement below the cap: splitting a move does
    /// not earn more.
    #[test]
    fn tips_do_not_reward_splitting(params in arb_params(), g1 in 0i128..1i128 << 60, g2 in 0i128..1i128 << 60) {
        let uncapped = Params { tip_cap: i128::MAX, ..params.clone() };
        prop_assert!(tip_for(&uncapped, g1) + tip_for(&uncapped, g2) <= tip_for(&uncapped, g1 + g2));
        prop_assert!(tip_for(&params, g1) <= params.tip_cap);
        prop_assert!(tip_for(&params, g1) * BPS * PPM <= g1 * params.tip_rate_ppm);
    }

    /// The band math: a weighted deviation is zero exactly inside the shifted
    /// band and moves at most `weight` per stroop.
    #[test]
    fn deviation_is_zero_inside_and_lipschitz(b in arb_band(false), owed in 0i128..100_000, e1 in 0i128..2_000_000, e2 in 0i128..2_000_000) {
        let (owed, e1, e2) = (owed * U, e1 * U, e2 * U);
        let inside = e1 >= lo_eff(&b, owed) && (b.hi == UNBOUNDED || e1 <= hi_eff(&b, owed));
        prop_assert_eq!(deviation(&b, e1, owed) == 0, inside);
        let d = (weighted_deviation(&b, e1, owed) - weighted_deviation(&b, e2, owed)).abs();
        prop_assert!(d <= b.weight_bps * (e1 - e2).abs());
    }

    /// `owed_and_next_due` agrees with a brute-force reading of the
    /// obligations, standing orders expanded instalment by instalment.
    #[test]
    fn owed_matches_brute_force(
        dues in prop::collection::vec((0u64..40_000, 1i128..1_000_000, prop_oneof![Just(0u64), 60u64..9_000], 1u32..12), 0..32),
        lead in 0u64..20_000,
    ) {
        let now = 20_000u64;
        let (owed, next) = owed_and_next_due(dues.iter().copied(), lead, now);
        let instalments: std::vec::Vec<(u64, i128)> = dues
            .iter()
            .flat_map(|&(due, amount, every, left)| {
                let n = if every == 0 { 1 } else { left as u64 };
                (0..n).map(move |k| (due + k * every, amount))
            })
            .collect();
        let brute: i128 = instalments.iter().filter(|(d, _)| d.saturating_sub(lead) <= now).map(|(_, a)| a).sum();
        prop_assert_eq!(owed, brute);
        prop_assert_eq!(next, instalments.iter().map(|(d, _)| *d).filter(|d| *d > now).min());
    }

    /// A schedule is accepted exactly inside its bounds.
    #[test]
    fn schedules_are_validated(every in 0u64..3_000_000, count in 0u32..12_000) {
        let ok = (2..=MAX_INSTALMENTS).contains(&count) && (MIN_EVERY..=MAX_SECS).contains(&every);
        prop_assert_eq!(validate_schedule(every, count).is_ok(), ok);
    }

    /// A mandate is accepted exactly when every band is valid, the donation
    /// rule holds for the heaviest pocket, and the vault's lead time beats the
    /// slowest rail.
    #[test]
    fn mandates_are_validated(params in arb_params(), vault in arb_band(true), others in prop::collection::vec(arb_band(false), 0..6)) {
        let r = validate_mandate(&params, &vault, others.iter().cloned());
        let bands_ok = validate_band(&vault, true).is_ok() && others.iter().all(|b| validate_band(b, false).is_ok());
        let w = others.iter().map(|b| b.weight_bps).chain([vault.weight_bps]).max().unwrap();
        let donation = 2 * w * (PPM + params.kappa * params.tip_rate_ppm) <= BPS * PPM * params.kappa;
        let slowest = others.iter().map(|b| b.sla_secs).max().unwrap_or(0);
        let lead = vault.lead_secs > slowest;
        prop_assert_eq!(r.is_ok(), bands_ok && donation && lead);
        if bands_ok && !donation {
            prop_assert_eq!(r, Err(Error::DonationRule));
        } else if bands_ok && !lead {
            prop_assert_eq!(r, Err(Error::LeadTooShort));
        }
    }
}

/// A tiny treasury where money lands instantly: enough to run the laws on
/// whole sequences of moves.
#[derive(Clone, Debug)]
struct Toy {
    bands: Vec<Band>,
    bal: Vec<i128>,
}

impl Toy {
    fn side(&self, i: usize) -> Side {
        Side { band: self.bands[i].clone(), e: self.bal[i], w: self.bal[i], owed: 0, next_due: None, backlog: 0 }
    }
    fn d(&self) -> i128 {
        (0..self.bal.len()).map(|i| weighted_deviation(&self.bands[i], self.bal[i], 0)).sum()
    }
    /// The greedy mover: the accepted move with the largest gain, if any.
    fn best(&self, params: &Params, fee: i128) -> Option<(usize, usize, i128, i128)> {
        let mut best = None;
        for (p, q, credit, gain) in self.candidates(params, fee) {
            if best.map_or(true, |(_, _, _, g)| gain > g) {
                best = Some((p, q, credit, gain));
            }
        }
        best
    }

    /// The fee farmer: the accepted move with the smallest credit, so that a
    /// donation is cut into as many fee- and tip-paying moves as possible.
    fn farm(&self, params: &Params, fee: i128) -> Option<(usize, usize, i128, i128)> {
        let mut best: Option<(usize, usize, i128, i128)> = None;
        for (p, q, credit, gain) in self.candidates(params, fee) {
            let ok = |c: i128| check_move(params, i128::MAX / 4, NOW, &self.side(p), &self.side(q), c, fee).ok().map(|v| v.gain);
            let (mut lo, mut hi, mut g) = (params.min_move, credit, gain);
            if let Some(x) = ok(lo) {
                (hi, g) = (lo, x);
            } else {
                while hi - lo > 10 {
                    let mid = (lo + hi) / 2;
                    match ok(mid) {
                        Some(x) => (hi, g) = (mid, x),
                        None => lo = mid,
                    }
                }
            }
            if best.map_or(true, |(_, _, c, _)| hi < c) {
                best = Some((p, q, hi, g));
            }
        }
        best
    }

    /// Accepted moves that close a gap exactly, or move the minimum.
    fn candidates(&self, params: &Params, fee: i128) -> Vec<(usize, usize, i128, i128)> {
        let n = self.bal.len();
        let mut out = Vec::new();
        for p in 0..n {
            for q in 0..n {
                if p == q {
                    continue;
                }
                let (bp, bq) = (&self.bands[p], &self.bands[q]);
                let surplus = if bp.hi == UNBOUNDED { 0 } else { self.bal[p] - bp.hi };
                for credit in [bq.lo - self.bal[q], surplus, self.bal[p] - bp.floor - fee, params.min_move] {
                    if let Ok(v) = check_move(params, i128::MAX / 4, NOW, &self.side(p), &self.side(q), credit, fee) {
                        out.push((p, q, credit, v.gain));
                    }
                }
            }
        }
        out
    }

    fn apply(&mut self, p: usize, q: usize, credit: i128, fee: i128) {
        self.bal[p] -= credit + fee;
        self.bal[q] += credit;
    }
}

fn arb_toy() -> impl Strategy<Value = (Params, Toy, i128)> {
    (arb_params(), prop::collection::vec((arb_band(false), 0i128..400_000), 2..6), 0i128..30)
        .prop_filter_map("mandate must be valid", |(params, pockets, fee)| {
            let (bands, bal): (Vec<Band>, Vec<i128>) = pockets.into_iter().map(|(b, x)| (b, x * U)).unzip();
            let w = bands.iter().map(|b| b.weight_bps).max().unwrap();
            if !donation_rule_holds(w, params.kappa, params.tip_rate_ppm) {
                return None;
            }
            Some((params, Toy { bands, bal }, fee * U / 10))
        })
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 300, ..ProptestConfig::default() })]

    /// Convergence: every accepted move lowers D by at least epsilon, so no
    /// sequence of moves can cycle money, and the greedy mover always stops.
    #[test]
    fn moves_never_cycle((params, mut toy, fee) in arb_toy()) {
        let mut d = toy.d();
        let mut steps = 0;
        while let Some((p, q, credit, gain)) = toy.best(&params, fee) {
            toy.apply(p, q, credit, fee);
            let d2 = toy.d();
            prop_assert_eq!(d - d2, gain);
            prop_assert!(gain >= params.epsilon * BPS);
            d = d2;
            steps += 1;
            prop_assert!(steps <= 10_000);
        }
    }

    /// The donation rule at work: give a settled treasury X, let a fee farmer
    /// cut the work into the smallest moves the laws allow, and the treasury
    /// still ends up richer: fees + tips <= X. The treasuries are built for
    /// farming: small minimum moves, fees close to them, tip rates up to 60%,
    /// point bands.
    #[test]
    fn a_donation_never_pays_for_itself((params, toy, fee) in arb_farm(), to in 0usize..6, x in 1i128..300) {
        let mut toy = toy;
        while let Some((p, q, credit, _)) = toy.best(&params, fee) {
            toy.apply(p, q, credit, fee);
        }
        let to = to % toy.bal.len();
        let x = x * U;
        toy.bal[to] += x;
        let mut taken = 0i128;
        let mut steps = 0;
        while let Some((p, q, credit, gain)) = toy.farm(&params, fee) {
            toy.apply(p, q, credit, fee);
            taken += fee + tip_for(&params, gain);
            steps += 1;
            prop_assert!(steps <= 5_000);
        }
        prop_assert!(taken <= x, "a donation of {} unlocked {} of fees and tips in {} moves", x, taken, steps);
    }
}

fn arb_farm() -> impl Strategy<Value = (Params, Toy, i128)> {
    let width = prop_oneof![Just(Some(0i128)), Just(None), (1i128..500).prop_map(Some)];
    let pocket = (0i128..2_000, width, 1i128..=2 * BPS, 0i128..3_000);
    (1i128..=5, 0i128..=600_000, 1i128..20, prop::collection::vec(pocket, 2..5), 1i128..20).prop_filter_map(
        "the donation rule must hold",
        |(kappa, rate, min_move, pockets, fee)| {
            let big = i128::MAX / 4;
            let params = Params { min_move: min_move * U / 10, epsilon: U / 10, kappa, fee_budget: big, tip_budget: big, tip_rate_ppm: rate, tip_cap: big };
            let mut toy = Toy { bands: Vec::new(), bal: Vec::new() };
            for (lo, width, weight, bal) in pockets {
                let hi = width.map_or(UNBOUNDED, |x| (lo + x) * U);
                toy.bands.push(Band { lo: lo * U, hi, floor: 0, weight_bps: weight, lead_secs: 0, sla_secs: 60 });
                toy.bal.push(bal * U);
            }
            let w = toy.bands.iter().map(|b| b.weight_bps).max().unwrap();
            donation_rule_holds(w, kappa, rate).then_some((params, toy, fee * U / 10))
        },
    )
}

/// A point band holding 1,000 next to a pocket 10,000 short: settled, since
/// emptying the point band costs as much distance as it fills. A donation of
/// 100 to the point band unlocks moves that improve D on both sides, and with
/// a 50% tip rate the first draft of the rule (omega * (1/kappa + r) <= 1,
/// here 1 * (1/2 + 1/2)) let it pay out 125.
/// A payroll of 100 every hour (5 instalments from t = 1,000) and a one-off 7
/// at t = 20,000. ts/test/laws.test.ts checks the same numbers.
#[test]
fn standing_order_numbers() {
    let dues = [(1_000u64, 100i128, 3_600u64, 5u32), (20_000, 7, 0, 1)];
    let at = |lead: u64, now: u64| owed_and_next_due(dues, lead, now);
    assert_eq!(at(0, 500), (0, Some(1_000)));
    assert_eq!(at(3_600, 500), (100, Some(1_000)));
    assert_eq!(at(20_000, 500), (507, Some(1_000)));
    // Two instalments fell due and are not paid yet: the next one ahead is the third.
    assert_eq!(at(0, 5_000), (200, Some(8_200)));
    assert_eq!(at(0, 16_000), (500, Some(20_000)));
    assert_eq!(at(0, 25_000), (507, None));
}

/// With a guardian, a key change made by one key alone waits at least an
/// hour and at least a payout's notice; without one, nothing waits.
#[test]
fn recovery_bounds() {
    assert_eq!(validate_keys(false, 0, 0), Ok(()));
    assert_eq!(validate_keys(true, 600, 3_600), Ok(()));
    assert_eq!(validate_keys(true, 600, 3_599), Err(Error::BadParams));
    assert_eq!(validate_keys(true, 7_200, 3_600), Err(Error::BadParams));
    assert_eq!(validate_keys(true, 7_200, 7_200), Ok(()));
    assert_eq!(validate_keys(false, MAX_SECS + 1, 0), Err(Error::BadParams));
    assert_eq!(validate_keys(true, 600, MAX_SECS + 1), Err(Error::BadParams));
}

/// The limits the docs, the site and ts/hub.ts state, at their exact edges:
/// "no upper limit" is -1 and nothing else, and a band's lead time and SLA, a
/// payout's notice, the recovery delay and the gap between two instalments
/// are at most 30 days. (Mutation testing found these edges unpinned.)
#[test]
fn documented_limits_hold_at_their_edges() {
    assert_eq!(UNBOUNDED, -1);
    let ceiling = |hi: i128| Band { lo: 0, hi, floor: 0, weight_bps: BPS, lead_secs: 0, sla_secs: 60 };
    assert_eq!(deviation(&ceiling(-1), 1_000 * U, 0), 0, "no upper limit");
    assert_eq!(deviation(&ceiling(1), 5, 0), 4, "a ceiling of one stroop is a ceiling");
    assert_eq!(hi_eff(&ceiling(1), 10), 11);

    const DAYS_30: u64 = 2_592_000;
    assert_eq!(MAX_SECS, DAYS_30);
    let timed = |lead_secs: u64, sla_secs: u64| Band { lo: 0, hi: UNBOUNDED, floor: 0, weight_bps: BPS, lead_secs, sla_secs };
    assert_eq!(validate_band(&timed(DAYS_30, DAYS_30), false), Ok(()));
    assert_eq!(validate_band(&timed(DAYS_30 + 1, 60), false), Err(Error::BadBand));
    assert_eq!(validate_band(&timed(0, DAYS_30 + 1), false), Err(Error::BadBand));
    assert_eq!(validate_keys(false, DAYS_30, 0), Ok(()));
    assert_eq!(validate_keys(true, 600, DAYS_30), Ok(()));
    assert_eq!(validate_keys(true, DAYS_30, DAYS_30), Ok(()));
    assert_eq!(validate_schedule(DAYS_30, 2), Ok(()));
    assert_eq!(validate_schedule(DAYS_30 + 1, 2), Err(Error::BadSchedule));
    assert_eq!(validate_schedule(60, 10_000), Ok(()));
    assert_eq!(validate_schedule(59, 2), Err(Error::BadSchedule));
    assert_eq!(validate_schedule(60, 10_001), Err(Error::BadSchedule));
    assert_eq!(validate_schedule(60, 1), Err(Error::BadSchedule));

    // A move must be worth making: no dust, and no free move that changes nothing.
    let params = Params { min_move: 1, epsilon: 1, kappa: 1, fee_budget: 0, tip_budget: 0, tip_rate_ppm: 0, tip_cap: 0 };
    assert_eq!(validate_params(&params), Ok(()));
    assert_eq!(validate_params(&Params { min_move: 0, ..params.clone() }), Err(Error::BadParams));
    assert_eq!(validate_params(&Params { epsilon: 0, ..params.clone() }), Err(Error::BadParams));
}

/// A flight is late only after its deadline: at the deadline itself its money
/// still counts, as `flag_overdue` (204 until then) and landing (`on_time`)
/// agree.
#[test]
fn a_flight_is_late_only_after_its_deadline() {
    let env = quiet_env();
    let none = |_: u32| false;
    let push = |deadline| flight(&env, 1, Stage::Push, VAULT, 1, 10 * U, 0, 0, deadline);
    // The push is in the spoke's counters already: counted in e, not landed in w.
    let base = (10 * U, 0);
    let at = ledger::balances(1, base, [push(NOW)], NOW, none);
    assert_eq!((at.e, at.suspense), (10 * U, 0));
    let after = ledger::balances(1, base, [push(NOW - 1)], NOW, none);
    assert_eq!((after.e, after.suspense), (0, 10 * U));
}

#[test]
fn the_donation_rule_needs_its_factor_of_two() {
    let params = Params {
        min_move: U,
        epsilon: U / 10,
        kappa: 2,
        fee_budget: i128::MAX / 4,
        tip_budget: i128::MAX / 4,
        tip_rate_ppm: 500_000,
        tip_cap: i128::MAX / 4,
    };
    let farmed = |weight: i128| {
        let point = Band { lo: 1_000 * U, hi: 1_000 * U, floor: 0, weight_bps: weight, lead_secs: 0, sla_secs: 60 };
        let short = Band { lo: 10_000 * U, hi: UNBOUNDED, ..point.clone() };
        let mut t = Toy { bands: std::vec![point, short], bal: std::vec![1_000 * U, 0] };
        assert!(t.best(&params, U).is_none(), "settled before the donation");
        t.bal[0] += 100 * U;
        let mut taken = 0;
        while let Some((p, q, credit, gain)) = t.farm(&params, U) {
            t.apply(p, q, credit, U);
            taken += U + tip_for(&params, gain);
        }
        taken
    };
    assert!(!donation_rule_holds(BPS, 2, 500_000));
    assert_eq!(farmed(BPS), 125 * U);
    assert!(donation_rule_holds(BPS / 2, 2, 500_000));
    assert!(farmed(BPS / 2) <= 100 * U);
}

fn flight(env: &Env, id: u64, stage: Stage, from: u32, to: u32, amount: i128, fee1: i128, fee2: i128, deadline: u64) -> Flight {
    Flight { id, stage, from, to, amount, fee1, fee2, deadline, mover: Address::generate(env), tip: 0 }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 300, ..ProptestConfig::default() })]

    /// Ledger rules for one spoke: suspense removes exactly the late money it
    /// can, never takes e below w, and a new on-time credit c raises e by
    /// exactly c - min(c, backlog) (what `check_move` assumes).
    #[test]
    fn suspense_and_backlog_are_exact(
        w in 0i128..100_000,
        pushes in prop::collection::vec((1i128..50_000, any::<bool>(), any::<bool>()), 0..8),
        hops in prop::collection::vec((1i128..50_000, any::<bool>()), 0..4),
        c in 1i128..50_000, via_hop in any::<bool>(),
    ) {
        let env = quiet_env();
        let j = 1u32;
        let mut flights = Vec::new();
        let mut uncounted = 0i128;
        for (i, (v, late, counted)) in pushes.iter().enumerate() {
            let deadline = if *late { NOW - 1 } else { NOW + 100 };
            flights.push(flight(&env, i as u64, Stage::Push, VAULT, j, v * U, 0, 0, deadline));
            if !counted {
                uncounted += v * U;
            }
        }
        for (i, (v, late)) in hops.iter().enumerate() {
            let deadline = if *late { NOW - 1 } else { NOW + 100 };
            flights.push(flight(&env, 100 + i as u64, Stage::Hop1, 2, j, v * U, 0, 0, deadline));
        }
        let none = |_: u32| false;
        let base = (w * U + uncounted, w * U);
        let b = ledger::balances(j, base, flights.iter().cloned(), NOW, none);
        let overdue: i128 = flights.iter().filter(|f| f.deadline < NOW).map(|f| ledger::credit_of(f, none).value).sum();
        let on_time: i128 = flights.iter().filter(|f| f.deadline >= NOW).map(|f| ledger::credit_of(f, none).value).sum();
        prop_assert_eq!(b.w, w * U);
        prop_assert!(b.e >= b.w);
        prop_assert_eq!(b.suspense + b.backlog, overdue);
        prop_assert!(b.e - b.w <= on_time);
        // One more on-time credit of c.
        let c = c * U;
        let mut more = flights.clone();
        let base2 = if via_hop {
            more.push(flight(&env, 999, Stage::Hop1, 2, j, c, 0, 0, NOW + 100));
            base
        } else {
            more.push(flight(&env, 999, Stage::Push, VAULT, j, c, 0, 0, NOW + 100));
            (base.0 + c, base.1)
        };
        let b2 = ledger::balances(j, base2, more.iter().cloned(), NOW, none);
        prop_assert_eq!(b2.e - b.e, c - c.min(b.backlog));
    }

    /// Where a flight counts: pushes and second hops at their destination
    /// (already in the counters), recalls in the vault, first hops at their
    /// destination unless that rail is quarantined.
    #[test]
    fn flights_count_where_they_will_land(amount in 1i128..1_000_000, fee1 in 0i128..1_000, fee2 in 0i128..1_000, q in any::<bool>()) {
        let env = quiet_env();
        let quarantined = move |_: u32| q;
        let c = |s| ledger::credit_of(&flight(&env, 1, s, 1, 2, amount, fee1, fee2, NOW), quarantined);
        prop_assert_eq!((c(Stage::Push).pocket, c(Stage::Push).value, c(Stage::Push).in_counters), (2, amount - fee1, true));
        prop_assert_eq!((c(Stage::Hop2).pocket, c(Stage::Hop2).value), (2, amount - fee2));
        prop_assert_eq!((c(Stage::Recall).pocket, c(Stage::Recall).value, c(Stage::Recall).in_counters), (VAULT, amount - fee1, false));
        let hop1 = c(Stage::Hop1);
        if q {
            prop_assert_eq!((hop1.pocket, hop1.value), (VAULT, amount - fee1));
        } else {
            prop_assert_eq!((hop1.pocket, hop1.value), (2, amount - fee1 - fee2));
        }
    }
}

#[test]
fn ping_pong_is_refused() {
    // Two pockets inside their bands: any move between them raises D, in
    // either direction, whatever its size.
    let params = Params { min_move: U, epsilon: U, kappa: 10, fee_budget: 100 * U, tip_budget: 0, tip_rate_ppm: 0, tip_cap: 0 };
    let band = Band { lo: 100 * U, hi: 1_000 * U, floor: 0, weight_bps: BPS, lead_secs: 0, sla_secs: 60 };
    let a = Side { band: band.clone(), e: 500 * U, w: 500 * U, owed: 0, next_due: None, backlog: 0 };
    let b = a.clone();
    for credit in [U, 10 * U, 400 * U] {
        assert_eq!(check_move(&params, params.fee_budget, NOW, &a, &b, credit, 0), Err(Error::NoImprovement));
        assert_eq!(check_move(&params, params.fee_budget, NOW, &b, &a, credit, 0), Err(Error::NoImprovement));
    }
}

#[test]
fn the_check_order_is_part_of_the_interface() {
    let params = Params { min_move: 10 * U, epsilon: U, kappa: 10, fee_budget: U, tip_budget: 0, tip_rate_ppm: 0, tip_cap: 0 };
    let band = |lo, hi| Band { lo, hi, floor: 50 * U, weight_bps: BPS, lead_secs: 0, sla_secs: 600 };
    let p = Side { band: band(0, 100 * U), e: 1_000 * U, w: 1_000 * U, owed: 0, next_due: None, backlog: 0 };
    let q = Side { band: band(500 * U, UNBOUNDED), e: 0, w: 0, owed: 0, next_due: None, backlog: 0 };
    let ok = |p: &Side, q: &Side, credit, fee| check_move(&params, params.fee_budget, NOW, p, q, credit, fee);
    assert!(ok(&p, &q, 400 * U, 0).is_ok());
    assert_eq!(ok(&p, &q, 0, 0), Err(Error::BadAmount));
    assert_eq!(ok(&p, &q, 5 * U, 0), Err(Error::BelowMinMove));
    assert_eq!(ok(&p, &q, 400 * U, 2 * U), Err(Error::FeeOverBudget));
    // The day's fee budget may be spent to its last stroop, and not one past it.
    assert!(ok(&p, &q, 400 * U, params.fee_budget).is_ok());
    assert_eq!(ok(&p, &q, 400 * U, params.fee_budget + 1), Err(Error::FeeOverBudget));
    assert_eq!(ok(&p, &q, 990 * U, 0), Err(Error::BelowFloor));
    let calm = Side { e: 100 * U, w: 100 * U, ..p.clone() };
    let full = Side { e: 600 * U, w: 600 * U, ..q.clone() };
    assert_eq!(ok(&calm, &full, 10 * U, 0), Err(Error::NoImprovement));
    let soon = Side { next_due: Some(NOW + 60), ..q.clone() };
    assert_eq!(ok(&p, &soon, 400 * U, 0), Err(Error::TooSlow));
    let flying = Side { w: 100 * U, ..p.clone() };
    assert_eq!(ok(&flying, &q, 400 * U, 0), Err(Error::NotLanded));
}

/// Each move law at its exact edge, where `<` and `<=` part ways. (Mutation
/// testing found these edges unpinned by the random tests.)
#[test]
fn the_move_laws_hold_at_their_exact_edges() {
    let params = Params { min_move: 10 * U, epsilon: U, kappa: 10, fee_budget: U, tip_budget: 0, tip_rate_ppm: 0, tip_cap: 0 };
    let band = |lo, hi| Band { lo, hi, floor: 50 * U, weight_bps: BPS, lead_secs: 0, sla_secs: 600 };
    let ok = |p: &Side, q: &Side, credit, fee| check_move(&params, params.fee_budget, NOW, p, q, credit, fee);

    // Convergence: a gain of exactly max(epsilon, kappa * fee) is enough.
    let calm = Side { band: band(0, 100 * U), e: 100 * U, w: 100 * U, owed: 0, next_due: None, backlog: 0 };
    let short_by = |gap: i128| Side { band: band(500 * U, UNBOUNDED), e: 500 * U - gap, w: 500 * U - gap, owed: 0, next_due: None, backlog: 0 };
    let exact = ok(&calm, &short_by(U), 10 * U, 0).expect("a gain of exactly epsilon");
    assert_eq!((exact.gain, exact.required), (U * BPS, U * BPS));
    assert_eq!(ok(&calm, &short_by(U - 1), 10 * U, 0), Err(Error::NoImprovement));

    // Timing: arriving exactly when the payout is due is in time.
    let p = Side { band: band(0, 100 * U), e: 1_000 * U, w: 1_000 * U, owed: 0, next_due: None, backlog: 0 };
    let due_in = |secs: u64| Side { next_due: Some(NOW + secs), ..short_by(500 * U) };
    assert!(ok(&p, &due_in(1_200), 400 * U, 0).is_ok(), "both SLAs, to the second");
    assert_eq!(ok(&p, &due_in(1_199), 400 * U, 0), Err(Error::TooSlow));

    // Landed money must cover the credit and the fee, down to the floor.
    let landed = |w: i128| Side { w, ..p.clone() };
    assert!(ok(&landed(451 * U), &short_by(500 * U), 400 * U, U).is_ok());
    assert_eq!(ok(&landed(451 * U - 1), &short_by(500 * U), 400 * U, U), Err(Error::NotLanded));
}
