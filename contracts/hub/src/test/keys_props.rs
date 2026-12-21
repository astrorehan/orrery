//! Hub v4: key changes on random runs, against a model of the rules.
//!
//! Every step is one of the calls that touch the keys (`propose_guardian`,
//! `propose_owner`, `withdraw_proposal`, `apply_proposal`, `set_guardian`,
//! `transfer_ownership`) or a jump in time. The model below is the
//! specification in a few lines; after each step the contract must have
//! answered as the model does (the same code, or success) and hold the same
//! owner, guardian, notice, recovery delay and proposals. Signatures are
//! mocked here: `guard_unit` checks who must sign each call.
//!
//! Invariants checked on the way: the owner is never the guardian, and a
//! change asked for by one key alone never takes effect before its delay.

use super::world::*;
use crate::errors::Error;
use crate::laws;
use crate::Proposal;
use proptest::prelude::*;
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{Address, Env, InvokeError, Symbol, Vec};

#[derive(Clone, Debug)]
struct Model {
    owner: Address,
    guardian: Option<Address>,
    notice: u64,
    recovery: u64,
    /// The guardian's proposal of a new owner, and from when it applies.
    owner_change: Option<(Address, u64)>,
    /// The owner's proposal of a new guardian (or none), and from when it applies.
    guardian_change: Option<(Option<Address>, u64)>,
}

impl Model {
    fn proposals(&self, env: &Env) -> Vec<Proposal> {
        let mut v = Vec::new(env);
        if let Some((key, at)) = &self.owner_change {
            v.push_back(Proposal { change: Symbol::new(env, "owner"), key: Some(key.clone()), at: *at });
        }
        if let Some((key, at)) = &self.guardian_change {
            v.push_back(Proposal { change: Symbol::new(env, "guardian"), key: key.clone(), at: *at });
        }
        v
    }

    fn withdraw_all(&mut self) {
        self.owner_change = None;
        self.guardian_change = None;
    }
}

/// One step: what to do, and two choices that pick its arguments.
#[derive(Clone, Debug)]
struct Step {
    what: u8,
    a: u8,
    b: u8,
}

fn step() -> impl Strategy<Value = Step> {
    (0u8..7, any::<u8>(), any::<u8>()).prop_map(|(what, a, b)| Step { what, a, b })
}

/// What the runs reached, so a passing run is known not to be vacuous.
#[derive(Default, Debug)]
struct Tally {
    proposed: u32,
    too_early: u32,
    withdrawn: u32,
    new_owner_after_delay: u32,
    new_guardian_after_delay: u32,
    overtaken_by_both_keys: u32,
}

/// The contract's answer as `Ok` or a law code.
fn answer<T, C: core::fmt::Debug>(r: Result<Result<T, C>, Result<Error, InvokeError>>) -> Result<(), u32> {
    match r {
        Ok(Ok(_)) => Ok(()),
        Err(Ok(e)) => Err(e as u32),
        Ok(Err(e)) => panic!("could not read the answer: {e:?}"),
        Err(Err(e)) => panic!("not a law code: {e:?}"),
    }
}

/// A key for an argument: a stranger, or one of the hub's own keys.
fn key(env: &Env, m: &Model, pick: u8) -> Address {
    match pick % 4 {
        0 => m.owner.clone(),
        1 => m.guardian.clone().unwrap_or_else(|| Address::generate(env)),
        _ => Address::generate(env),
    }
}

fn kind(env: &Env, pick: u8) -> (Symbol, Option<bool>) {
    match pick % 5 {
        0 | 1 => (Symbol::new(env, "owner"), Some(true)),
        2 | 3 => (Symbol::new(env, "guardian"), Some(false)),
        _ => (Symbol::new(env, "nonsense"), None),
    }
}

const NOTICES: [u64; 3] = [0, 600, 3600];
const DELAYS: [u64; 4] = [0, 1800, 3600, 7200];
const JUMPS: [u64; 6] = [0, 1, 599, 1800, 3600, 7200];

fn run(steps: &[Step], t: &mut Tally) {
    let w = World::demo();
    let env = w.env.clone();
    let mut m = Model { owner: w.owner.clone(), guardian: None, notice: 0, recovery: 0, owner_change: None, guardian_change: None };
    for s in steps {
        let now = w.now();
        let pending = m.owner_change.is_some() || m.guardian_change.is_some();
        let (got, want): (Result<(), u32>, Result<(), u32>) = match s.what {
            // The owner alone: a new guardian, or none.
            0 => {
                let new = if s.a % 3 == 0 { None } else { Some(key(&env, &m, s.b)) };
                let want = match &m.guardian {
                    None => Err(Error::NoGuardian as u32),
                    Some(g) if new.as_ref() == Some(&m.owner) || new.as_ref() == Some(g) => Err(Error::BadParams as u32),
                    Some(_) => {
                        m.guardian_change = Some((new.clone(), now + m.recovery));
                        Ok(())
                    }
                };
                (answer(w.hub.try_propose_guardian(&new)), want)
            }
            // The guardian alone: a new owner.
            1 => {
                let new = key(&env, &m, s.a);
                let want = match &m.guardian {
                    None => Err(Error::NoGuardian as u32),
                    Some(g) if new == *g || new == m.owner => Err(Error::BadParams as u32),
                    Some(_) => {
                        m.owner_change = Some((new.clone(), now + m.recovery));
                        Ok(())
                    }
                };
                (answer(w.hub.try_propose_owner(&new)), want)
            }
            // The owner withdraws a proposal.
            2 => {
                let (sym, of_owner) = kind(&env, s.a);
                let want = match of_owner {
                    Some(true) if m.owner_change.is_some() => {
                        m.owner_change = None;
                        Ok(())
                    }
                    Some(false) if m.guardian_change.is_some() => {
                        m.guardian_change = None;
                        Ok(())
                    }
                    _ => Err(Error::NoProposal as u32),
                };
                (answer(w.hub.try_withdraw_proposal(&sym)), want)
            }
            // Anyone applies a proposal.
            3 => {
                let (sym, of_owner) = kind(&env, s.a);
                let at = match of_owner {
                    Some(true) => m.owner_change.as_ref().map(|c| c.1),
                    Some(false) => m.guardian_change.as_ref().map(|c| c.1),
                    None => None,
                };
                let want = match at {
                    None => Err(Error::NoProposal as u32),
                    Some(at) if now < at => Err(Error::TooEarly as u32),
                    Some(_) => {
                        if of_owner == Some(true) {
                            m.owner = m.owner_change.take().unwrap().0;
                        } else {
                            m.guardian = m.guardian_change.take().unwrap().0;
                        }
                        m.withdraw_all();
                        Ok(())
                    }
                };
                (answer(w.hub.try_apply_proposal(&sym)), want)
            }
            // Both keys: name the guardian (or none), the notice and the delay.
            4 => {
                let new = if s.a % 4 == 0 { None } else { Some(key(&env, &m, s.a / 4)) };
                let notice = NOTICES[s.b as usize % NOTICES.len()];
                let recovery = DELAYS[(s.b / 3) as usize % DELAYS.len()];
                let want = if new.as_ref() == Some(&m.owner) || laws::validate_keys(new.is_some(), notice, recovery).is_err() {
                    Err(Error::BadParams as u32)
                } else {
                    m.guardian = new.clone();
                    m.notice = notice;
                    m.recovery = recovery;
                    m.withdraw_all();
                    Ok(())
                };
                (answer(w.hub.try_set_guardian(&new, &notice, &recovery)), want)
            }
            // Both keys: a new owner.
            5 => {
                let new = key(&env, &m, s.a);
                let want = if Some(&new) == m.guardian.as_ref() {
                    Err(Error::BadParams as u32)
                } else {
                    m.owner = new.clone();
                    m.withdraw_all();
                    Ok(())
                };
                (answer(w.hub.try_transfer_ownership(&new)), want)
            }
            _ => {
                w.advance(JUMPS[s.a as usize % JUMPS.len()]);
                (Ok(()), Ok(()))
            }
        };
        assert_eq!(got, want, "step {s:?}");
        match (s.what, &got) {
            (0 | 1, Ok(())) => t.proposed += 1,
            (2, Ok(())) => t.withdrawn += 1,
            (3, Err(c)) if *c == Error::TooEarly as u32 => t.too_early += 1,
            (3, Ok(())) if kind(&env, s.a).1 == Some(true) => t.new_owner_after_delay += 1,
            (3, Ok(())) => t.new_guardian_after_delay += 1,
            (4 | 5, Ok(())) if pending => t.overtaken_by_both_keys += 1,
            _ => {}
        }
        let st = w.state();
        assert_eq!(st.owner, m.owner, "owner after {s:?}");
        assert_eq!(st.guardian, m.guardian, "guardian after {s:?}");
        assert_eq!((st.notice, st.recovery), (m.notice, m.recovery), "notice and recovery after {s:?}");
        assert_eq!(st.proposals, m.proposals(&env), "proposals after {s:?}");
        assert_ne!(Some(&st.owner), st.guardian.as_ref(), "the owner became the guardian");
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 32, max_shrink_iters: 256, ..ProptestConfig::default() })]

    #[test]
    fn key_changes_follow_the_rules(steps in prop::collection::vec(step(), 10..80)) {
        run(&steps, &mut Tally::default());
    }
}

/// Fixed-seed runs that must reach every outcome: proposals, early applies
/// refused, withdrawals, both kinds of change applied after the delay, and
/// proposals overtaken by both keys.
#[test]
fn key_change_runs_reach_every_outcome() {
    use proptest::strategy::ValueTree;
    let mut runner = proptest::test_runner::TestRunner::deterministic();
    let mut t = Tally::default();
    for _ in 0..24 {
        let steps = prop::collection::vec(step(), 120).new_tree(&mut runner).unwrap().current();
        run(&steps, &mut t);
    }
    let all = [t.proposed, t.too_early, t.withdrawn, t.new_owner_after_delay, t.new_guardian_after_delay, t.overtaken_by_both_keys];
    assert!(all.iter().all(|&n| n > 0), "a run never reached an outcome: {t:?}");
}
