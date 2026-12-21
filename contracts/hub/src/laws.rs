//! The Three Laws as pure functions. No storage, no I/O, no `Env`.
//!
//! This is the part that decides whether money may move. It is kept apart
//! from the CCTP glue so it can be property-tested on its own
//! (`test/laws_props.rs`). It started as `experiments/law-kernel` (v3), which
//! was measured on testnet at 1.36M instructions per check for 16 pockets and
//! 32 obligations.
//!
//! Distances are in "weighted stroops" (stroops x basis points), so every
//! comparison is exact integer math with no rounding.

use crate::errors::Error;
use crate::types::{Band, Params};

pub const BPS: i128 = 10_000;
pub const PPM: i128 = 1_000_000;
/// `hi` value meaning "no upper bound".
pub const UNBOUNDED: i128 = -1;
/// Largest weight a pocket may have (10.0).
pub const MAX_WEIGHT_BPS: i128 = 10 * BPS;
/// Longest lead time or SLA a band may declare (30 days). Also the longest
/// notice and the widest gap between two instalments of a standing order.
pub const MAX_SECS: u64 = 30 * 24 * 3600;
/// Most instalments one standing order may have.
pub const MAX_INSTALMENTS: u32 = 10_000;
/// Shortest gap between two instalments.
pub const MIN_EVERY: u64 = 60;

/// One end of a move, as the hub sees it right now.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Side {
    pub band: Band,
    /// Effective balance for D: landed - reserved out + in flight (valued
    /// amount - max_fee) - money past its deadline (suspense).
    pub e: i128,
    /// Landed balance for Capacity: landed - reserved out. 0 <= w <= e.
    pub w: i128,
    /// Payouts inside their lead window (amount + fee). Shifts the band.
    pub owed: i128,
    /// Earliest payout still ahead of now, if any.
    pub next_due: Option<u64>,
    /// Overdue money that suspense could not remove yet (`ledger::Balances`).
    /// A credit to this pocket absorbs it first.
    pub backlog: i128,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Verdict {
    /// D_before - D_after, in weighted stroops.
    pub gain: i128,
    /// What the Convergence law demanded, in weighted stroops.
    pub required: i128,
}

/// One pass over the payouts of a pocket: the sum of the instalments inside
/// their lead window and the earliest due time still ahead of `now`.
///
/// Each item is `(due, amount, every, left)`: a payout of `amount` at `due`,
/// and for a standing order `left - 1` more, one every `every` seconds. Every
/// instalment due by `now + lead_secs` counts, so a schedule tighter than the
/// lead time lifts the band by all of its instalments in the window (O(1) per
/// order). Overdue instalments keep counting until they are executed or
/// cancelled, so nobody can move money away from a payout that is late.
pub fn owed_and_next_due<I>(dues: I, lead_secs: u64, now: u64) -> (i128, Option<u64>)
where
    I: IntoIterator<Item = (u64, i128, u64, u32)>,
{
    let horizon = now.saturating_add(lead_secs);
    let mut sum = 0i128;
    let mut next: Option<u64> = None;
    for (due, amount, every, left) in dues {
        let left = left.max(1) as u64;
        let repeats = every > 0 && left > 1;
        if due <= horizon {
            let n = if repeats { ((horizon - due) / every + 1).min(left) } else { 1 };
            sum += amount * n as i128;
        }
        // The first instalment after `now`, if the order has one.
        let ahead = if due > now {
            Some(due)
        } else if repeats {
            let k = (now - due) / every + 1;
            if k < left { Some(due + k * every) } else { None }
        } else {
            None
        };
        if let Some(d) = ahead {
            if next.map_or(true, |n| d < n) {
                next = Some(d);
            }
        }
    }
    (sum, next)
}

/// The shortest recovery delay a hub with a guardian may have: a key change
/// made by one key alone waits at least this long (and at least the notice).
pub const MIN_RECOVERY: u64 = 3600;

/// Notice and recovery delay. With a guardian, one key alone can replace the
/// other only after `recovery`, which must be at least an hour and at least a
/// payout's notice, so the other key always has time to answer.
pub fn validate_keys(has_guardian: bool, notice: u64, recovery: u64) -> Result<(), Error> {
    if notice > MAX_SECS || recovery > MAX_SECS {
        return Err(Error::BadParams);
    }
    if has_guardian && recovery < notice.max(MIN_RECOVERY) {
        return Err(Error::BadParams);
    }
    Ok(())
}

/// Bounds of a standing order: 2 to `MAX_INSTALMENTS` instalments, 60 s to
/// 30 days apart. A one-off payout is `approve_obligation`.
pub fn validate_schedule(every: u64, count: u32) -> Result<(), Error> {
    if (2..=MAX_INSTALMENTS).contains(&count) && (MIN_EVERY..=MAX_SECS).contains(&every) {
        Ok(())
    } else {
        Err(Error::BadSchedule)
    }
}

/// Lower edge of the band after shifting it by what is owed.
pub fn lo_eff(band: &Band, owed: i128) -> i128 {
    band.lo + owed
}

/// Upper edge of the band after shifting it by what is owed.
pub fn hi_eff(band: &Band, owed: i128) -> i128 {
    if band.hi == UNBOUNDED {
        UNBOUNDED
    } else {
        band.hi + owed
    }
}

/// Unweighted distance of balance `e` from the band shifted by `owed`.
/// The whole band moves up by what will be paid out (a version that only
/// raised `lo` inverted the band and left payouts underfunded in
/// experiments/convergence-sim).
pub fn deviation(band: &Band, e: i128, owed: i128) -> i128 {
    let lo = lo_eff(band, owed);
    let under = if e < lo { lo - e } else { 0 };
    let hi = hi_eff(band, owed);
    let over = if hi != UNBOUNDED && e > hi { e - hi } else { 0 };
    under + over
}

/// This pocket's share of D, in weighted stroops.
pub fn weighted_deviation(band: &Band, e: i128, owed: i128) -> i128 {
    band.weight_bps * deviation(band, e, owed)
}

/// Decide a move of `credit` to `q`, paid by `p` together with a worst-case
/// `fee`: the source loses `credit + fee`, the destination gains `credit`.
///
/// Only the two pockets involved are read, so the cost is O(1) plus the
/// bounded obligation scan that produced `owed` and `next_due`. Moving money
/// changes no other pocket, so the change of D computed here equals the change
/// of the full sum (checked in the property tests).
///
/// The order of the checks is part of the interface: 406 is last, so it always
/// means "a good move, retry once the money in flight has landed", and 407
/// comes after Convergence, so it always means "a good move, but too slow".
pub fn check_move(
    params: &Params,
    fee_left: i128,
    now: u64,
    p: &Side,
    q: &Side,
    credit: i128,
    fee: i128,
) -> Result<Verdict, Error> {
    if credit <= 0 || fee < 0 {
        return Err(Error::BadAmount);
    }
    // Capacity.
    if credit < params.min_move {
        return Err(Error::BelowMinMove);
    }
    if fee > fee_left {
        return Err(Error::FeeOverBudget);
    }
    let p_after = p.e - credit - fee;
    if p_after < p.band.floor {
        return Err(Error::BelowFloor);
    }
    // Convergence: D must drop by at least max(epsilon, kappa * fee), after the
    // fee, and after the credit has absorbed the destination's backlog.
    let q_after = q.e + credit - credit.min(q.backlog);
    let before = weighted_deviation(&p.band, p.e, p.owed) + weighted_deviation(&q.band, q.e, q.owed);
    let after = weighted_deviation(&p.band, p_after, p.owed) + weighted_deviation(&q.band, q_after, q.owed);
    let gain = before - after;
    let required = required_gain(params, fee);
    if gain < required {
        return Err(Error::NoImprovement);
    }
    // Timing: money counted toward a payout must be able to arrive before it.
    if let Some(due) = q.next_due {
        if now.saturating_add(p.band.sla_secs).saturating_add(q.band.sla_secs) > due {
            return Err(Error::TooSlow);
        }
    }
    // Capacity on landed money, checked last on purpose (see above).
    if p.w - credit - fee < p.band.floor {
        return Err(Error::NotLanded);
    }
    Ok(Verdict { gain, required })
}

/// Improvement a move with this worst-case fee must make, in weighted stroops.
pub fn required_gain(params: &Params, fee: i128) -> i128 {
    let unweighted = if params.kappa * fee > params.epsilon { params.kappa * fee } else { params.epsilon };
    unweighted * BPS
}

/// Tip for a move with this gain: linear in the improvement (splitting a move
/// does not earn more), capped per move.
pub fn tip_for(params: &Params, gain: i128) -> i128 {
    let linear = gain * params.tip_rate_ppm / (BPS * PPM);
    if linear < params.tip_cap {
        linear
    } else {
        params.tip_cap
    }
}

/// Donation rule: 2 * omega_max * (1/kappa + tip_rate) <= 1.
///
/// Every move pays its fee and tip out of its own improvement: fee <= gain /
/// kappa and tip <= tip_rate * gain (per unit of weighted distance). A
/// donation X can raise D by up to omega * X where it lands, and carrying it
/// on to a pocket below its band can lower D by up to omega * X more there, so
/// it unlocks at most 2 * omega_max * X of improvement. With the rule, a
/// donation always leaves the treasury richer, even after every fee and tip
/// it triggers, and the donor always loses money.
///
/// The first draft (MOONSHOT.md section 4) had no factor of two, which lets a
/// donation of 100 pay out 125 in a treasury with a point band and a 50% tip
/// rate (`test::laws_props::the_donation_rule_needs_its_factor_of_two`). The
/// property test `a_donation_never_pays_for_itself` finds such treasuries
/// against the first draft within a few hundred cases.
pub fn donation_rule_holds(max_weight_bps: i128, kappa: i128, tip_rate_ppm: i128) -> bool {
    // 2 * omega/BPS * (1/kappa + r/PPM) <= 1  <=>  2 * omega * (PPM + kappa * r) <= BPS * PPM * kappa
    2 * max_weight_bps * (PPM + kappa * tip_rate_ppm) <= BPS * PPM * kappa
}

pub fn validate_params(p: &Params) -> Result<(), Error> {
    let ok = p.min_move > 0
        && p.epsilon > 0
        && p.kappa >= 1
        && p.fee_budget >= 0
        && p.tip_budget >= 0
        && p.tip_rate_ppm >= 0
        && p.tip_rate_ppm <= PPM
        && p.tip_cap >= 0;
    if ok {
        Ok(())
    } else {
        Err(Error::BadParams)
    }
}

/// A band must be well formed. The vault travels nowhere (SLA 0); every other
/// pocket is on another chain and must declare a positive SLA.
pub fn validate_band(b: &Band, is_vault: bool) -> Result<(), Error> {
    let ok = b.lo >= 0
        && b.floor >= 0
        && (b.hi == UNBOUNDED || b.hi >= b.lo)
        && b.weight_bps > 0
        && b.weight_bps <= MAX_WEIGHT_BPS
        && b.lead_secs <= MAX_SECS
        && b.sla_secs <= MAX_SECS
        && (if is_vault { b.sla_secs == 0 } else { b.sla_secs > 0 });
    if ok {
        Ok(())
    } else {
        Err(Error::BadBand)
    }
}

/// Validate a whole mandate: every band, the global parameters, the donation
/// rule, and the lead rule.
///
/// Lead rule: payouts leave from the vault, so the vault's lead time must be
/// longer than the slowest route into it (sla(spoke) + sla(vault)). Then a
/// payout approved ahead of time can always be funded through any route
/// without being refused as too slow (407).
pub fn validate_mandate<I>(params: &Params, vault: &Band, others: I) -> Result<(), Error>
where
    I: IntoIterator<Item = Band>,
{
    validate_params(params)?;
    validate_band(vault, true)?;
    let mut max_weight = vault.weight_bps;
    let mut slowest = 0u64;
    for b in others {
        validate_band(&b, false)?;
        if b.weight_bps > max_weight {
            max_weight = b.weight_bps;
        }
        if b.sla_secs > slowest {
            slowest = b.sla_secs;
        }
    }
    if !donation_rule_holds(max_weight, params.kappa, params.tip_rate_ppm) {
        return Err(Error::DonationRule);
    }
    if vault.lead_secs <= slowest + vault.sla_secs {
        return Err(Error::LeadTooShort);
    }
    Ok(())
}
