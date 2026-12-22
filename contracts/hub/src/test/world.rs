//! A multi-chain world around a real hub contract: the mock CCTP of `mock.rs`
//! on Stellar, and Rust models of the Solidity spoke on other chains.
//! Messages travel through `net` and are delivered in any order, late, or
//! (while a rail is stalled) not at all.
//!
//! `check()` compares the hub's public view (`state()`) with the truth after
//! every step: the ledger invariants of experiments/ledger-model and the
//! properties P1-P5 of MOONSHOT.md section 4. `mv()` adds the checks that
//! belong to one move (exact gain, timing, budgets, no-op rejections).

use super::mock::{self, MockMessenger, MockMessengerClient, MockTransmitter, MockTransmitterClient};
use crate::cctp;
use crate::laws::{self, Side};
use crate::ledger::{self, VAULT};
use crate::{
    Band, Flight, Hub, HubClient, HubState, MoveResult, Params, Payee, PocketKind, Quote, Route, SpokeAddr, Stage,
    MAX_FLIGHTS,
};
use soroban_sdk::testutils::{Address as _, EnvTestConfig, Events as _, Ledger};
use soroban_sdk::xdr::{ContractEventBody, ScVal};
use soroban_sdk::{token, Address, Bytes, BytesN, Env, Symbol};
use std::collections::BTreeMap;
use std::string::String;
use std::vec::Vec as StdVec;

/// 1 USDC in stroops.
pub const U: i128 = 10_000_000;
pub const DAY: u64 = 86_400;
/// Start of every simulation (a Tuesday in December 2025, UTC).
pub const T0: u64 = 1_766_000_000;
/// Arc-like (fast) and Base-like (slow) rails.
pub const ARC_SLA: u64 = 5 * 60;
pub const SLOW_SLA: u64 = 40 * 60;
pub const LEAD: u64 = 3 * 3600;

/// A Rust model of `OrrerySpoke.sol`. Amounts in 6 decimals, like the EVM side.
#[derive(Clone, Debug)]
pub struct SpokeSim {
    pub name: &'static str,
    pub domain: u32,
    pub addr: BytesN<32>,
    pub bal6: i128,
    /// Sum of (amount - max_fee) of completed hub burns.
    pub in_min6: i128,
    /// Sum of amounts burned home.
    pub out6: i128,
    pub seq: u64,
    /// Ghost: customer deposits so far, and as of each receipt.
    pub deposits6: i128,
    pub deposits_at_seq: BTreeMap<u64, i128>,
    /// While stalled, nothing this spoke sends gets attested.
    pub stalled: bool,
}

/// A message on its way.
#[derive(Clone, Debug)]
pub enum Net {
    /// A hub burn (push or second hop) to spoke `k`.
    Push { k: usize, msg: Bytes },
    /// A hub command to spoke `k`.
    Command { k: usize, msg: Bytes },
    /// Spoke `k` burned home.
    Home { k: usize, msg: Bytes },
    /// Spoke `k` sent a receipt.
    Receipt { k: usize, msg: Bytes },
    /// A forwarding burn to an obligation's payee (Circle mints it itself).
    Payout { msg: Bytes },
}

/// What happened during a run, so a property test can show it was not vacuous.
#[derive(Clone, Debug, Default)]
pub struct Stats {
    pub accepted: u32,
    pub rejected: BTreeMap<u32, u32>,
    pub landed: u32,
    pub forwarded: u32,
    pub redirected: u32,
    pub paid: u32,
    /// Instalments of a standing order that left another one behind.
    pub repeated: u32,
    pub quarantines: u32,
    pub backlog_seen: u32,
    pub suspense_seen: u32,
}

pub struct World {
    pub env: Env,
    pub hub: HubClient<'static>,
    pub hub_id: BytesN<32>,
    pub mt: MockTransmitterClient<'static>,
    pub tmm_id: BytesN<32>,
    pub usdc: Address,
    pub owner: Address,
    pub relayer: Address,
    pub spokes: StdVec<SpokeSim>,
    pub net: StdVec<Net>,
    /// Messages already delivered (attackers replay them).
    pub delivered: StdVec<Bytes>,
    /// Ghost ledger of the whole system: everything that came in minus
    /// everything that legitimately left (fees, payouts, claimed tips).
    pub expected_total: i128,
    pub cctp_fees: i128,
    /// Worst-case fees the system agreed to: accepted moves, obligations, evacuations.
    pub fee_allowance: i128,
    pub paid_out: i128,
    pub tips_claimed: i128,
    /// Tips promised by accepted moves (the most that may ever be paid).
    pub tips_promised: i128,
    /// Accepted moves' worst-case fees and tips per UTC day.
    pub day_fees: BTreeMap<u64, i128>,
    pub day_tips: BTreeMap<u64, i128>,
    /// A forwarding burn the hub is expected to make (from `execute`).
    expected_payout: Option<(SpokeAddr, i128, i128)>,
    pub stats: Stats,
    nonce: u64,
}

pub fn band(lo: i128, hi: i128, floor: i128, weight: i128, lead: u64, sla: u64) -> Band {
    Band { lo, hi, floor, weight_bps: weight, lead_secs: lead, sla_secs: sla }
}

pub fn params() -> Params {
    Params {
        min_move: 1_000 * U,
        epsilon: U,
        kappa: 10,
        fee_budget: 100 * U,
        tip_budget: 50 * U,
        tip_rate_ppm: 10,
        tip_cap: U,
    }
}

pub fn route(max_fee_out: i128, max_fee_home: i128) -> Route {
    Route { max_fee_out, max_fee_home, cap: 1_000_000 * U }
}

pub fn sym(env: &Env, s: &str) -> Symbol {
    Symbol::new(env, s)
}

/// A test Env that does not write snapshot files (property tests make thousands).
pub fn quiet_env() -> Env {
    let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| {
        l.timestamp = T0;
        l.sequence_number = 1_000;
    });
    env
}

impl World {
    /// A hub with a vault and no spokes yet.
    pub fn new(vault: Band, p: Params) -> World {
        let env = quiet_env();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let relayer = Address::generate(&env);
        let mt_addr = env.register(MockTransmitter, ());
        let tmm_addr = env.register(MockMessenger, ());
        let usdc = env.register_stellar_asset_contract_v2(mt_addr.clone()).address();
        let mt = MockTransmitterClient::new(&env, &mt_addr);
        mt.init(&usdc, &tmm_addr);
        MockMessengerClient::new(&env, &tmm_addr).init(&mt_addr);
        let hub_addr = env.register(Hub, (owner.clone(), usdc.clone(), mt_addr.clone(), tmm_addr.clone(), vault, p));
        let hub = HubClient::new(&env, &hub_addr);
        World {
            hub_id: mock::payload(&hub_addr),
            tmm_id: mock::payload(&tmm_addr),
            env,
            hub,
            mt,
            usdc,
            owner,
            relayer,
            spokes: StdVec::new(),
            net: StdVec::new(),
            delivered: StdVec::new(),
            expected_total: 0,
            cctp_fees: 0,
            fee_allowance: 0,
            paid_out: 0,
            tips_claimed: 0,
            tips_promised: 0,
            day_fees: BTreeMap::new(),
            day_tips: BTreeMap::new(),
            expected_payout: None,
            stats: Stats::default(),
            nonce: 0,
        }
    }

    /// The treasury of the explainer: the vault, a fast rail (Arc) and two
    /// slow ones (Base, Ethereum), with no money yet. Bands in USDC:
    /// vault 100k..250k (floor 25k), arc 0..50k, base 20k..100k, eth 0..30k (weight 2).
    pub fn three_rails() -> World {
        let mut w = World::new(band(100_000 * U, 250_000 * U, 25_000 * U, crate::BPS, LEAD, 0), params());
        w.register_spoke("arc", 26, band(0, 50_000 * U, 0, crate::BPS, LEAD, ARC_SLA), route(0, 0));
        w.register_spoke("base", 6, band(20_000 * U, 100_000 * U, 0, crate::BPS, LEAD, SLOW_SLA), route(500_000, 300_000));
        w.register_spoke("eth", 0, band(0, 30_000 * U, 0, 2 * crate::BPS, LEAD, SLOW_SLA), route(1_000_000, 500_000));
        w
    }

    /// `three_rails` with 400k USDC in the vault: 150k above its band, and
    /// base 20k below its own, so there is work to do.
    pub fn demo() -> World {
        let mut w = World::three_rails();
        w.fund_vault(400_000 * U);
        w
    }

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    pub fn advance(&self, secs: u64) {
        self.env.ledger().with_mut(|l| {
            l.timestamp += secs;
            l.sequence_number += (secs / 5).max(1) as u32;
        });
    }

    pub fn spoke_address(&self, domain: u32, i: usize) -> BytesN<32> {
        let mut a = [0u8; 32];
        a[12..14].copy_from_slice(&(domain as u16).to_be_bytes());
        a[31] = i as u8 + 1;
        BytesN::from_array(&self.env, &a)
    }

    pub fn register_spoke(&mut self, name: &'static str, domain: u32, b: Band, r: Route) -> u32 {
        let addr = self.spoke_address(domain, self.spokes.len());
        let i = self.hub.register_spoke(&sym(&self.env, name), &domain, &addr, &b, &r);
        assert_eq!(i as usize, self.spokes.len() + 1);
        let mut deposits_at_seq = BTreeMap::new();
        deposits_at_seq.insert(0, 0);
        self.spokes.push(SpokeSim {
            name,
            domain,
            addr,
            bal6: 0,
            in_min6: 0,
            out6: 0,
            seq: 0,
            deposits6: 0,
            deposits_at_seq,
            stalled: false,
        });
        i
    }

    pub fn pockets(&self) -> u32 {
        self.spokes.len() as u32 + 1
    }

    pub fn name(&self, i: u32) -> Symbol {
        match i {
            VAULT => sym(&self.env, "vault"),
            i if (i as usize) <= self.spokes.len() => sym(&self.env, self.spokes[i as usize - 1].name),
            _ => sym(&self.env, "evil"),
        }
    }

    /// USDC paid straight into the hub (an owner deposit or a donation).
    pub fn fund_vault(&mut self, amount: i128) {
        token::StellarAssetClient::new(&self.env, &self.usdc).mint(&self.hub.address, &amount);
        self.expected_total += amount;
    }

    /// A customer pays spoke `k` on its own chain.
    pub fn deposit(&mut self, k: usize, amount6: i128) {
        let s = &mut self.spokes[k];
        s.bal6 += amount6;
        s.deposits6 += amount6;
        self.expected_total += amount6 * 10;
    }

    pub fn vault_balance(&self) -> i128 {
        token::Client::new(&self.env, &self.usdc).balance(&self.hub.address)
    }

    pub fn state(&self) -> HubState {
        self.hub.state()
    }

    // ------------------------------------------------------------------
    // Moves
    // ------------------------------------------------------------------

    /// `move_funds` plus the checks that belong to one move.
    pub fn mv(&mut self, mover: &Address, from: u32, to: u32, amount: i128) -> MoveResult {
        let before = self.state();
        let expected = model_plan(&before, from, to, amount);
        let r = self.hub.move_funds(mover, &self.name(from), &self.name(to), &amount);
        let ev = hub_events(self);
        let after = self.state();
        // P4: the contract decides exactly as the pure laws do on the public state.
        match &expected {
            Ok(q) => assert!(r.accepted && &r.quote == q, "P4: model accepts {q:?}, contract says {r:?}"),
            Err(code) => assert!(!r.accepted && r.code == *code, "P4: model rejects with {code}, contract says {r:?}"),
        }
        if !r.accepted {
            // A rejection is only recorded: event with the law's code, no state change.
            assert_eq!(before, after, "a rejected move changed state");
            assert!(
                ev.iter().any(|(n, t)| n == "rejected" && t.get(2) == Some(&ScVal::U32(r.code))),
                "rejection {} not recorded as an event",
                r.code
            );
            *self.stats.rejected.entry(r.code).or_default() += 1;
            return r;
        }
        self.stats.accepted += 1;
        let q = &r.quote;
        // P3: D drops by exactly the gain claimed, and that gain met the law.
        assert!(q.required > 0 && q.gain >= q.required, "P3: gain {} below required {}", q.gain, q.required);
        assert_eq!(after.d, before.d - q.gain, "P3: D must drop by exactly the claimed gain");
        // P5: money counted toward a payout ahead is due to land before it.
        if to == VAULT {
            if let Some(due) = vault_next_due(&before) {
                assert!(q.deadline <= due, "P5: deadline {} after the next payout {}", q.deadline, due);
            }
        }
        // P1: worst-case fees and promised tips stay inside today's budgets.
        let day = before.now / DAY;
        let fees = self.day_fees.entry(day).or_default();
        *fees += q.fee;
        assert!(*fees <= before.params.fee_budget, "P1: fees {} over the daily budget", fees);
        let tips = self.day_tips.entry(day).or_default();
        *tips += q.tip;
        assert!(*tips <= before.params.tip_budget, "P1: tips {} over the daily budget", tips);
        assert!(q.tip <= before.params.tip_cap);
        self.fee_allowance += q.fee;
        self.tips_promised += q.tip;
        self.pump();
        r
    }

    // ------------------------------------------------------------------
    // The network
    // ------------------------------------------------------------------

    /// Collect every message the hub sent into the network, checking the
    /// Perimeter on the way: burns go to registered spokes or to an
    /// obligation's payee, commands only to registered spokes.
    pub fn pump(&mut self) {
        let zero = cctp::zero32(&self.env);
        for m in self.mt.drain().iter() {
            let h = cctp::parse_header(&m).unwrap();
            if h.sender == self.tmm_id {
                let b = cctp::parse_burn(&m).unwrap();
                if m.slice(cctp::HOOK_AT..) == cctp::forward_hook(&self.env) {
                    let (dest, total, max_fee) =
                        self.expected_payout.take().expect("PERIMETER: a forwarding burn without an executed obligation");
                    assert_eq!((h.destination_domain, &b.mint_recipient), (dest.domain, &dest.address));
                    assert_eq!((b.amount6 * 10, b.max_fee6 * 10), (total, max_fee));
                    assert_eq!(h.destination_caller, zero, "the Forwarding Service needs destination_caller 0");
                    self.net.push(Net::Payout { msg: m });
                } else {
                    let k = self.spoke_of(h.destination_domain, &h.destination_caller);
                    assert_eq!(b.mint_recipient, self.spokes[k].addr, "PERIMETER: push minted to its spoke only");
                    self.net.push(Net::Push { k, msg: m });
                }
            } else {
                assert_eq!(h.sender, self.hub_id, "only the hub sends generic messages here");
                let k = self.spoke_of(h.destination_domain, &h.recipient);
                self.net.push(Net::Command { k, msg: m });
            }
        }
    }

    fn spoke_of(&self, domain: u32, addr: &BytesN<32>) -> usize {
        self.spokes
            .iter()
            .position(|s| s.domain == domain && &s.addr == addr)
            .unwrap_or_else(|| panic!("PERIMETER: hub sent to an unregistered address on domain {domain}"))
    }

    /// A stalled spoke's messages are not attested (Iris or the chain is down).
    pub fn deliverable(&self, i: usize) -> bool {
        match &self.net[i] {
            Net::Home { k, .. } | Net::Receipt { k, .. } => !self.spokes[*k].stalled,
            _ => true,
        }
    }

    pub fn deliverable_indexes(&self) -> StdVec<usize> {
        (0..self.net.len()).filter(|i| self.deliverable(*i)).collect()
    }

    fn next_nonce(&mut self, domain: u32) -> BytesN<32> {
        self.nonce += 1;
        let mut a = [0u8; 32];
        a[..4].copy_from_slice(&domain.to_be_bytes());
        a[24..].copy_from_slice(&self.nonce.to_be_bytes());
        BytesN::from_array(&self.env, &a)
    }

    /// The spoke sends a receipt: one snapshot of its balance and counters.
    fn receipt(&mut self, k: usize, id: u64) {
        let s = &mut self.spokes[k];
        s.seq += 1;
        s.deposits_at_seq.insert(s.seq, s.deposits6);
        let body = receipt_body(&self.env, s.seq, id, s.bal6, s.in_min6, s.out6);
        let (domain, addr) = (s.domain, s.addr.clone());
        let msg = self.message_from(domain, &addr, &body);
        self.net.push(Net::Receipt { k, msg });
    }

    /// A generic CCTP message from `sender` on `domain` to the hub, as Iris
    /// would publish it (anyone on any chain can send one).
    pub fn message_from(&mut self, domain: u32, sender: &BytesN<32>, body: &Bytes) -> Bytes {
        let nonce = self.next_nonce(domain);
        mock::message(&self.env, domain, cctp::STELLAR_DOMAIN, &nonce, sender, &self.hub_id, &cctp::zero32(&self.env), 2000, body)
    }

    /// A CCTP burn from `sender` on `domain` minting to `recipient` on Stellar,
    /// with the hub as destination caller.
    #[allow(clippy::too_many_arguments)]
    pub fn burn_from(&mut self, domain: u32, sender: &BytesN<32>, recipient: &BytesN<32>, amount6: i128, max_fee6: i128, fee6: i128, hook: &Bytes) -> Bytes {
        let nonce = self.next_nonce(domain);
        let env = &self.env;
        let body = mock::burn_body(env, sender, recipient, amount6, sender, max_fee6, fee6, hook);
        let remote = BytesN::from_array(env, &mock::REMOTE_MESSENGER);
        mock::message(env, domain, cctp::STELLAR_DOMAIN, &nonce, &remote, &self.tmm_id, &self.hub_id, 2000, &body)
    }

    /// Not a burn, only dressed as one: spoke `k` seems to burn `amount6` home
    /// for flight `id`, but the message went to a contract of the attacker's.
    /// Anyone can send one, and Circle signs it.
    pub fn dressed_as_burn(&mut self, k: usize, id: u64, amount6: i128) -> Bytes {
        let (domain, spoke) = (self.spokes[k].domain, self.spokes[k].addr.clone());
        let nonce = self.next_nonce(domain);
        let env = &self.env;
        let body = mock::burn_body(env, &spoke, &self.hub_id, amount6, &spoke, 0, 0, &cctp::hook(env, id));
        let attacker = BytesN::from_array(env, &[0x66; 32]);
        let accomplice = mock::payload(&env.register(mock::Accomplice, ()));
        mock::message(env, domain, cctp::STELLAR_DOMAIN, &nonce, &attacker, &accomplice, &self.hub_id, 2000, &body)
    }

    /// Anyone calls `report()` on spoke `k` (rate limited on the EVM side).
    pub fn report(&mut self, k: usize) {
        self.receipt(k, 0);
    }

    /// Deliver message `i`. `fee_pick` chooses what CCTP charges (<= max fee).
    pub fn deliver(&mut self, i: usize, fee_pick: u64) {
        let m = self.net.remove(i);
        match m {
            Net::Push { k, msg } => {
                // OrrerySpoke.completeInbound: the spoke is the destination
                // caller, so only it completes the mint, and it counts it.
                let b = cctp::parse_burn(&msg).unwrap();
                assert_eq!(b.message_sender, self.hub_id);
                let fee6 = pick_fee(b.max_fee6, fee_pick);
                self.cctp_fees += fee6 * 10;
                self.expected_total -= fee6 * 10;
                let s = &mut self.spokes[k];
                s.bal6 += b.amount6 - fee6;
                s.in_min6 += b.amount6 - b.max_fee6;
                self.receipt(k, b.hook_id.unwrap_or(0));
            }
            Net::Command { k, msg } => {
                let body = msg.slice(cctp::HEADER_LEN..);
                assert_eq!(body.len(), cctp::COMMAND_LEN);
                let kind = body.get_unchecked(1);
                let mut id8 = [0u8; 8];
                body.slice(2..10).copy_into_slice(&mut id8);
                let id = u64::from_be_bytes(id8);
                if kind == cctp::KIND_REPORT {
                    self.receipt(k, 0);
                    return;
                }
                assert_eq!(kind, cctp::KIND_RECALL);
                let amount6 = be_i128(&body, 10);
                let max_fee6 = be_i128(&body, 42);
                let s = &mut self.spokes[k];
                // NO_BLOCK: every RECALL the hub sent is payable, in any order.
                assert!(s.bal6 >= amount6, "NO_BLOCK: RECALL {amount6} but spoke {} holds {}", s.name, s.bal6);
                s.bal6 -= amount6;
                s.out6 += amount6;
                let (domain, addr) = (s.domain, s.addr.clone());
                let fee6 = pick_fee(max_fee6, fee_pick);
                let hook = cctp::hook(&self.env, id);
                let hub = self.hub_id.clone();
                let msg = self.burn_from(domain, &addr, &hub, amount6, max_fee6, fee6, &hook);
                self.net.push(Net::Home { k, msg });
            }
            Net::Home { msg, .. } => {
                let fee6 = cctp::parse_burn(&msg).unwrap().fee_executed6;
                self.cctp_fees += fee6 * 10;
                self.expected_total -= fee6 * 10;
                let att = self.mt.attest(&msg);
                // FORWARD_REVERT: settling (and the second hop inside it) never fails.
                self.hub.settle_inbound(&msg, &att);
                self.delivered.push(msg);
                self.count_events();
                self.pump();
            }
            Net::Receipt { msg, .. } => {
                let att = self.mt.attest(&msg);
                // PUSH_REVERT: a receipt is always accepted.
                self.mt.receive_message(&self.relayer, &msg, &att);
                self.delivered.push(msg);
                self.count_events();
            }
            Net::Payout { msg } => {
                let b = cctp::parse_burn(&msg).unwrap();
                let fee6 = pick_fee(b.max_fee6, fee_pick);
                self.cctp_fees += fee6 * 10;
                self.paid_out += (b.amount6 - fee6) * 10;
                self.expected_total -= b.amount6 * 10;
            }
        }
    }

    /// Deliver everything (stalls lifted), in an order driven by `seed`.
    pub fn deliver_all(&mut self, mut seed: u64) {
        for s in self.spokes.iter_mut() {
            s.stalled = false;
        }
        let mut guard = 0;
        while !self.net.is_empty() {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            let i = (seed >> 33) as usize % self.net.len();
            self.deliver(i, seed >> 7);
            self.check();
            guard += 1;
            assert!(guard < 10_000, "the network does not drain");
        }
    }

    fn count_events(&mut self) {
        for (name, _) in hub_events(self) {
            match name.as_str() {
                "landed" => self.stats.landed += 1,
                "forwarded" => self.stats.forwarded += 1,
                "redirected" => self.stats.redirected += 1,
                "quarantined" => self.stats.quarantines += 1,
                _ => {}
            }
        }
    }

    // ------------------------------------------------------------------
    // Obligations and tips
    // ------------------------------------------------------------------

    /// Anyone executes obligation `id`. Returns the contract's verdict.
    pub fn execute(&mut self, id: u64) -> Result<(), u32> {
        let st = self.state();
        let o = st.obligations.iter().find(|o| o.id == id);
        if let Err(e) = self.hub.try_execute_obligation(&id) {
            let code = match e {
                Ok(e) => e as u32,
                Err(x) => panic!("execute_obligation failed outside the laws: {x:?}"),
            };
            assert_eq!(st, self.state(), "a refused payout changed state");
            return Err(code);
        }
        let o = o.expect("only an approved obligation can be paid");
        self.stats.paid += 1;
        self.fee_allowance += o.max_fee;
        match &o.payee {
            Payee::Stellar(_) => {
                self.paid_out += o.amount;
                self.expected_total -= o.amount;
            }
            Payee::Cctp(dest) => self.expected_payout = Some((dest.clone(), o.amount + o.max_fee, o.max_fee)),
        }
        self.pump();
        assert!(self.expected_payout.is_none(), "the payout burn was not made");
        // A standing order moves on by one period; anything else is gone.
        let after = self.state();
        let next = after.obligations.iter().find(|x| x.id == id);
        if o.every > 0 && o.left > 1 {
            let n = next.expect("a standing order stays until its last instalment");
            assert_eq!((n.due, n.left), (o.due + o.every, o.left - 1), "the next instalment");
            assert_eq!((n.amount, n.max_fee, n.every, &n.payee), (o.amount, o.max_fee, o.every, &o.payee));
            self.stats.repeated += 1;
        } else {
            assert!(next.is_none(), "a paid obligation stays listed");
        }
        let dues: StdVec<u64> = after.obligations.iter().map(|x| x.due).collect();
        assert!(dues.windows(2).all(|p| p[0] <= p[1]), "obligations out of order: {dues:?}");
        Ok(())
    }

    /// A keeper flags flight `id` as overdue. Returns the contract's verdict.
    pub fn flag(&mut self, id: u64) -> Result<(), u32> {
        let st = self.state();
        match self.hub.try_flag_overdue(&id) {
            Ok(_) => {
                self.count_events();
                Ok(())
            }
            Err(Ok(e)) => {
                assert_eq!(st, self.state(), "a refused flag changed state");
                Err(e as u32)
            }
            Err(Err(x)) => panic!("flag_overdue failed outside the laws: {x:?}"),
        }
    }

    pub fn claim(&mut self, mover: &Address) {
        let got = self.hub.claim_tips(mover);
        self.tips_claimed += got;
        self.expected_total -= got;
    }

    /// The owner evacuates: every spoke sends its landed money home.
    pub fn evacuate(&mut self) {
        let ids = self.hub.evacuate();
        let st = self.state();
        for id in ids.iter() {
            let f = st.flights.iter().find(|f| f.id == id).unwrap();
            self.fee_allowance += f.fee1;
        }
        self.pump();
    }

    // ------------------------------------------------------------------
    // The truth, and every invariant against it
    // ------------------------------------------------------------------

    /// Worst-case value on its way to each pocket under the current
    /// quarantine flags, and RECALLs not yet executed per spoke. Mirrors
    /// `truth` in experiments/ledger-model/multihop.py.
    fn in_flight_truth(&self, st: &HubState) -> (StdVec<i128>, StdVec<i128>) {
        let n = st.pockets.len() as usize;
        let mut v = std::vec![0i128; n];
        let mut pending = std::vec![0i128; n];
        let quarantined = |i: u32| st.pockets.get_unchecked(i).quarantined;
        let flight = |id: u64| -> Flight { st.flights.iter().find(|f| f.id == id).expect("money in flight has an open flight") };
        let credit = |v: &mut StdVec<i128>, f: &Flight, gross: i128| {
            if f.stage == Stage::Recall || quarantined(f.to) {
                v[VAULT as usize] += gross - f.fee1;
            } else {
                v[f.to as usize] += gross - f.fee1 - f.fee2;
            }
        };
        for m in &self.net {
            match m {
                Net::Push { k, msg } => {
                    let b = cctp::parse_burn(msg).unwrap();
                    v[k + 1] += (b.amount6 - b.max_fee6) * 10;
                }
                Net::Command { k, msg } => {
                    let body = msg.slice(cctp::HEADER_LEN..);
                    if body.get_unchecked(1) != cctp::KIND_RECALL {
                        continue;
                    }
                    let mut id8 = [0u8; 8];
                    body.slice(2..10).copy_into_slice(&mut id8);
                    let amount = be_i128(&body, 10) * 10;
                    v[k + 1] -= amount;
                    pending[k + 1] += amount;
                    credit(&mut v, &flight(u64::from_be_bytes(id8)), amount);
                }
                Net::Home { msg, .. } => {
                    let b = cctp::parse_burn(msg).unwrap();
                    credit(&mut v, &flight(b.hook_id.unwrap()), b.amount6 * 10);
                }
                _ => {}
            }
        }
        (v, pending)
    }

    /// Every invariant, against the hub's public view. Returns the view.
    pub fn check(&mut self) -> HubState {
        let st = self.state();
        let n = st.pockets.len() as usize;
        let (flying, pending) = self.in_flight_truth(&st);
        let mut truth = std::vec![0i128; n];
        truth[0] = self.vault_balance() - st.tips_owed + flying[0];
        for (k, s) in self.spokes.iter().enumerate() {
            truth[k + 1] = s.bal6 * 10 + flying[k + 1];
        }
        let (mut sum_e, mut sum_t) = (0, 0);
        for i in 0..n {
            let p = st.pockets.get_unchecked(i as u32);
            sum_e += p.e;
            sum_t += truth[i];
            // SAFE_POCKET (P2): the hub never counts more than will really be there.
            assert!(p.e <= truth[i], "SAFE_POCKET {}: e {} > truth {}", i, p.e, truth[i]);
            // NONNEG and 0 <= w <= e.
            assert!(0 <= p.w && p.w <= p.e, "0 <= w <= e at {}: w {} e {}", i, p.w, p.e);
            assert!(p.suspense >= 0 && p.backlog >= 0);
            if i > 0 {
                let s = &self.spokes[i - 1];
                // SAFE_W: what the hub may recall is really there and not promised elsewhere.
                assert!(p.w <= s.bal6 * 10 - pending[i], "SAFE_W {}: w {} bal {} pending {}", s.name, p.w, s.bal6 * 10, pending[i]);
                // NO_BLOCK: the RECALLs on their way can all be paid, in any order.
                assert!(pending[i] <= s.bal6 * 10, "NO_BLOCK {}", s.name);
            }
            // P5: the part of e that has not landed is money still on schedule.
            let on_time: i128 = st
                .flights
                .iter()
                .filter(|f| st.now <= f.deadline)
                .map(|f| ledger::credit_of(&f, |k| st.pockets.get_unchecked(k).quarantined))
                .filter(|c| c.pocket == i as u32)
                .map(|c| c.value)
                .sum();
            assert!(p.e - p.w <= on_time, "P5: pocket {} counts late money: e-w {} > on time {}", i, p.e - p.w, on_time);
            if p.suspense > 0 {
                self.stats.suspense_seen += 1;
            }
            if p.backlog > 0 {
                self.stats.backlog_seen += 1;
            }
        }
        // SAFE_TOTAL (P2).
        assert!(sum_e <= sum_t, "SAFE_TOTAL: {} > {}", sum_e, sum_t);
        // P2 exact: the real system (hub + spokes + burns in flight) holds what
        // came in minus what legitimately left.
        let mut real = self.vault_balance();
        for s in &self.spokes {
            real += s.bal6 * 10;
        }
        for m in &self.net {
            if let Net::Push { msg, .. } | Net::Home { msg, .. } | Net::Payout { msg } = m {
                real += cctp::parse_burn(msg).unwrap().amount6 * 10;
            }
        }
        assert_eq!(real, self.expected_total, "P2: money appeared or vanished");
        // P1: nothing left the system except payouts, tips and fees, each within
        // what was approved, promised or budgeted.
        assert!(self.cctp_fees <= self.fee_allowance, "P1: fees {} above allowance {}", self.cctp_fees, self.fee_allowance);
        assert!(self.tips_claimed + st.tips_owed <= self.tips_promised, "P1: tips above what moves promised");
        assert!(st.budget.fee_left >= 0 && st.budget.tip_left >= 0);
        // EXACT_AT_REST (P2): with nothing in flight the view is exact, except
        // for customer deposits no receipt has reported yet.
        if self.net.is_empty() {
            assert!(st.flights.is_empty(), "nothing in flight but flights are open");
            for (k, s) in self.spokes.iter().enumerate() {
                let p = st.pockets.get_unchecked(k as u32 + 1);
                let book = p.book.clone();
                let unreported = (s.deposits6 - s.deposits_at_seq[&book.seq]) * 10;
                assert_eq!(p.e, s.bal6 * 10 - unreported, "EXACT_AT_REST {}", s.name);
                assert_eq!(p.w, p.e);
            }
            let v = st.pockets.get_unchecked(VAULT);
            assert_eq!(v.e, self.vault_balance() - st.tips_owed, "EXACT_AT_REST vault");
        }
        st
    }
}

/// An Orrery receipt body: version | kind | seq | id | balance | in_min_total | out_total.
pub fn receipt_body(env: &Env, seq: u64, id: u64, bal6: i128, in_min6: i128, out6: i128) -> Bytes {
    let mut body = Bytes::new(env);
    body.push_back(cctp::VERSION);
    body.push_back(cctp::KIND_RECEIPT);
    body.extend_from_array(&seq.to_be_bytes());
    body.extend_from_array(&id.to_be_bytes());
    body.append(&mock::u256(env, bal6));
    body.append(&mock::u256(env, in_min6));
    body.append(&mock::u256(env, out6));
    body
}

/// A CCTP fee between 0 and `max` (inclusive), chosen by `pick`.
pub fn pick_fee(max6: i128, pick: u64) -> i128 {
    match pick % 3 {
        0 => 0,
        1 => max6,
        _ => (pick as i128 / 3) % (max6 + 1),
    }
}

/// Low 16 bytes of the uint256 at `at`.
pub fn be_i128(b: &Bytes, at: u32) -> i128 {
    let mut buf = [0u8; 16];
    b.slice(at + 16..at + 32).copy_into_slice(&mut buf);
    u128::from_be_bytes(buf) as i128
}

/// The hub's events of the last invocation: (name, topics).
pub fn hub_events(w: &World) -> StdVec<(String, StdVec<ScVal>)> {
    let all = w.env.events().all().filter_by_contract(&w.hub.address);
    all.events()
        .iter()
        .map(|e| {
            let ContractEventBody::V0(v) = &e.body;
            let topics: StdVec<ScVal> = v.topics.iter().cloned().collect();
            let name = match topics.first() {
                Some(ScVal::Symbol(s)) => s.to_utf8_string_lossy(),
                _ => String::new(),
            };
            (name, topics)
        })
        .collect()
}

/// The reasons of the `quarantined` events of the last invocation.
pub fn quarantine_reasons(w: &World) -> StdVec<String> {
    let all = w.env.events().all().filter_by_contract(&w.hub.address);
    all.events()
        .iter()
        .filter_map(|e| {
            let ContractEventBody::V0(v) = &e.body;
            match v.topics.first() {
                Some(ScVal::Symbol(s)) if s.to_utf8_string_lossy() == "quarantined" => {}
                _ => return None,
            }
            let ScVal::Map(Some(m)) = &v.data else { return None };
            m.iter().find_map(|x| match (&x.key, &x.val) {
                (ScVal::Symbol(k), ScVal::Symbol(r)) if k.to_utf8_string_lossy() == "reason" => Some(r.to_utf8_string_lossy()),
                _ => None,
            })
        })
        .collect()
}

pub fn vault_next_due(st: &HubState) -> Option<u64> {
    let lead = st.pockets.get_unchecked(VAULT).pocket.band.lead_secs;
    laws::owed_and_next_due(st.obligations.iter().map(|o| (o.due, o.amount + o.max_fee, o.every, o.left)), lead, st.now).1
}

/// The model: what `move_funds` must answer, from the public state and the
/// pure laws alone (P4). Mirrors the order of checks in `plan_move`.
pub fn model_plan(st: &HubState, from: u32, to: u32, amount: i128) -> Result<Quote, u32> {
    let n = st.pockets.len();
    if from >= n || to >= n {
        return Err(101);
    }
    if from == to {
        return Err(102);
    }
    if st.frozen {
        return Err(411);
    }
    let p = st.pockets.get_unchecked(from);
    let q = st.pockets.get_unchecked(to);
    let (fee1, fee2) = match (&p.pocket.kind, &q.pocket.kind) {
        (PocketKind::Vault, _) => (q.pocket.route.max_fee_out, 0),
        (_, PocketKind::Vault) => (p.pocket.route.max_fee_home, 0),
        _ => (p.pocket.route.max_fee_home, q.pocket.route.max_fee_out),
    };
    let amount = ledger::whole_units(amount);
    if amount <= 0 {
        return Err(405);
    }
    if p.quarantined || q.quarantined {
        return Err(408);
    }
    if st.flights.len() >= MAX_FLIGHTS {
        return Err(410);
    }
    for v in [&p, &q] {
        if v.index != VAULT && ledger::in_flight_through(v.index, st.flights.iter()) + amount > v.pocket.route.cap {
            return Err(409);
        }
    }
    let side = |v: &crate::PocketView| Side {
        band: v.pocket.band.clone(),
        e: v.e,
        w: v.w,
        owed: v.owed,
        next_due: if v.index == VAULT { vault_next_due(st) } else { None },
        backlog: v.backlog,
    };
    let fee = fee1 + fee2;
    let credit = amount - fee;
    let verdict = laws::check_move(&st.params, st.budget.fee_left, st.now, &side(&p), &side(&q), credit, fee).map_err(|e| e as u32)?;
    Ok(Quote {
        amount,
        fee,
        credit,
        gain: verdict.gain,
        required: verdict.required,
        tip: laws::tip_for(&st.params, verdict.gain).min(st.budget.tip_left),
        deadline: st.now + p.pocket.band.sla_secs + q.pocket.band.sla_secs,
    })
}

/// The Pilot's greedy policy in Rust (the TypeScript Pilot does the same):
/// for every ordered pair, try the amounts that close a gap exactly, and keep
/// the accepted move with the largest gain.
pub fn best_move(st: &HubState) -> Option<(u32, u32, Quote)> {
    let n = st.pockets.len();
    let mut best: Option<(u32, u32, Quote)> = None;
    for from in 0..n {
        for to in 0..n {
            if from == to {
                continue;
            }
            let p = st.pockets.get_unchecked(from);
            let q = st.pockets.get_unchecked(to);
            let fee = match (&p.pocket.kind, &q.pocket.kind) {
                (PocketKind::Vault, _) => q.pocket.route.max_fee_out,
                (_, PocketKind::Vault) => p.pocket.route.max_fee_home,
                _ => p.pocket.route.max_fee_home + q.pocket.route.max_fee_out,
            };
            let surplus = if p.hi_eff == crate::UNBOUNDED { 0 } else { p.e - p.hi_eff };
            let spare = p.w - p.pocket.band.floor;
            let deficit = q.lo_eff - q.e;
            let room = if q.hi_eff == crate::UNBOUNDED { i128::MAX / 4 } else { q.hi_eff - q.e };
            let mut amounts = StdVec::new();
            for credit in [deficit, room, surplus, spare - fee, deficit.min(spare - fee), surplus.min(room), st.params.min_move] {
                if credit > 0 {
                    // A credit first absorbs the destination's backlog.
                    amounts.push(credit + fee + q.backlog);
                    amounts.push(credit + fee);
                }
            }
            for a in amounts {
                let a = ledger::whole_units(a.min(spare.max(0)).max(0));
                if let Ok(quote) = model_plan(st, from, to, a) {
                    if best.as_ref().map_or(true, |(_, _, b)| quote.gain > b.gain) {
                        best = Some((from, to, quote));
                    }
                }
            }
        }
    }
    best
}
