#![no_std]
//! # Orrery hub
//!
//! A multi-chain USDC treasury governed from Stellar. `move_funds` is open to
//! anyone, including any AI agent, because the hub only accepts moves that obey
//! three laws:
//!
//! 1. **Perimeter.** Money only moves between registered pockets: the Stellar
//!    vault, owner-approved yield venues on Stellar, and keyless spoke
//!    contracts on other CCTP chains. Burn destinations come from the registry,
//!    never from the caller. Leaving the perimeter takes an obligation the
//!    owner signed, paid from the hub.
//! 2. **Conservation.** Every unit is at rest in a known pocket or in flight
//!    with an id and a deadline. In-flight money clears only through Circle
//!    attestations: receipts from the destination spoke, or the hub's own
//!    `settle_inbound`. Late money stops counting (suspense) and trips a breaker.
//! 3. **Convergence.** Every move must strictly reduce D, the weighted distance
//!    between the treasury and the owner's target bands, by more than its fee.
//!    D is a Lyapunov function: nobody can cycle funds, drift them, or take them.
//!
//! The laws live in [`laws`] and the ledger rules in [`ledger`], both pure.
//! This file is the glue: storage, auth, CCTP calls and events.

mod cctp;
mod errors;
mod events;
pub mod laws;
pub mod ledger;
mod storage;
mod types;
mod venue;

#[cfg(test)]
extern crate std;
#[cfg(test)]
mod test;

pub use errors::Error;
pub use laws::{BPS, PPM, UNBOUNDED};
pub use types::*;

use cctp::{MessageTransmitterClient, TokenMessengerMinterClient};
use ledger::{Balances, VAULT};
use soroban_sdk::address_payload::AddressPayload;
use soroban_sdk::auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation};
use soroban_sdk::{contract, contractimpl, panic_with_error, symbol_short, token, vec, Address, Bytes, BytesN, Env, IntoVal, Symbol, Vec};
use venue::VenueClient;

/// Registry bound: every check stays bounded (laws measured at 16 pockets).
pub const MAX_POCKETS: u32 = 16;
/// Open transfers at any time.
pub const MAX_FLIGHTS: u32 = 24;
/// Open obligations at any time (laws measured at 32).
pub const MAX_OBLIGATIONS: u32 = 32;
/// Minimum seconds between two hub-requested reports from one spoke.
pub const REPORT_INTERVAL: u64 = 60;
/// Minimum seconds between two checkpoints.
pub const CHECKPOINT_INTERVAL: u64 = 900;
/// What a venue may round away on a deposit (one CCTP unit).
const VENUE_DUST: i128 = 10;
const DAY: u64 = 86_400;

#[contract]
pub struct Hub;

/// Everything a move decision reads, loaded once.
struct Ctx {
    now: u64,
    params: Params,
    budget: Budget,
    flights: Vec<Flight>,
    obligations: Vec<Obligation>,
    mask: u32,
}

/// How an accepted move travels.
#[derive(Clone, Copy)]
enum Leg {
    /// Over CCTP, as a flight with a deadline.
    Flight(Stage),
    /// Into or out of a venue, completed in the same transaction.
    Venue,
}

/// An accepted move, before it is executed.
struct Plan {
    from: u32,
    to: u32,
    leg: Leg,
    fee1: i128,
    fee2: i128,
    quote: Quote,
}

#[contractimpl]
impl Hub {
    /// Create a treasury: the vault is pocket 0. Spokes are registered after
    /// their contracts are deployed (their constructor needs this hub's id).
    pub fn __constructor(
        env: Env,
        owner: Address,
        usdc: Address,
        message_transmitter: Address,
        token_messenger_minter: Address,
        vault_band: Band,
        params: Params,
    ) -> Result<(), Error> {
        laws::validate_mandate(&params, &vault_band, core::iter::empty())?;
        let me = id32(&env.current_contract_address());
        storage::init_config(&env, &owner, &usdc, &message_transmitter, &token_messenger_minter, &me);
        storage::set_params(&env, &params);
        let vault = Pocket {
            name: Symbol::new(&env, "vault"),
            kind: PocketKind::Vault,
            band: vault_band,
            route: Route { max_fee_out: 0, max_fee_home: 0, cap: 0 },
        };
        storage::add_pocket(&env, &vault);
        storage::bump_instance(&env);
        Ok(())
    }

    // ------------------------------------------------------------------
    // Owner
    // ------------------------------------------------------------------

    /// Register a spoke deployed on another CCTP chain. This is a perimeter
    /// change, so only the owner may do it.
    pub fn register_spoke(
        env: Env,
        name: Symbol,
        domain: u32,
        address: BytesN<32>,
        band: Band,
        route: Route,
    ) -> Result<u32, Error> {
        require_rules_auth(&env);
        let n = storage::count(&env);
        if n >= MAX_POCKETS {
            return Err(Error::TooManyPockets);
        }
        let addr = SpokeAddr { domain, address };
        if domain == cctp::STELLAR_DOMAIN || storage::names(&env).contains_key(name.clone()) || storage::spokes(&env).contains_key(addr.clone()) {
            return Err(Error::DuplicatePocket);
        }
        validate_route(&route)?;
        let vault = storage::pocket(&env, VAULT);
        let mut bands = Vec::new(&env);
        for i in 1..n {
            bands.push_back(storage::pocket(&env, i).band);
        }
        bands.push_back(band.clone());
        laws::validate_mandate(&storage::params(&env), &vault.band, bands.iter())?;
        let pocket = Pocket { name: name.clone(), kind: PocketKind::Spoke(addr), band, route };
        let index = storage::add_pocket(&env, &pocket);
        events::PocketRegistered { name, index, kind: pocket.kind }.publish(&env);
        storage::bump_instance(&env);
        Ok(index)
    }

    /// Approve a yield venue on Stellar. A perimeter change, so owner only.
    /// The venue's current share rate becomes its breaker's reference.
    /// `route.cap` caps each move into or out of it; fees must be zero.
    pub fn register_venue(env: Env, name: Symbol, venue: Address, band: Band, route: Route) -> Result<u32, Error> {
        require_rules_auth(&env);
        let n = storage::count(&env);
        if n >= MAX_POCKETS {
            return Err(Error::TooManyPockets);
        }
        let kind = PocketKind::Venue(venue.clone());
        if storage::names(&env).contains_key(name.clone()) || (1..n).any(|i| storage::pocket(&env, i).kind == kind) {
            return Err(Error::DuplicatePocket);
        }
        validate_venue_route(&route)?;
        let vault = storage::pocket(&env, VAULT);
        let mut bands = Vec::new(&env);
        for i in 1..n {
            bands.push_back(storage::pocket(&env, i).band);
        }
        bands.push_back(band.clone());
        laws::validate_mandate(&storage::params(&env), &vault.band, bands.iter())?;
        let rate = VenueClient::new(&env, &venue).rate();
        let pocket = Pocket { name: name.clone(), kind, band, route };
        let index = storage::add_pocket(&env, &pocket);
        storage::set_venue_mark(&env, index, rate);
        events::PocketRegistered { name, index, kind: pocket.kind }.publish(&env);
        storage::bump_instance(&env);
        Ok(index)
    }

    /// Replace the mandate: global parameters and every pocket's band, in
    /// registry order. Refused if it would weaken a law (donation rule, lead rule).
    pub fn set_mandate(env: Env, params: Params, bands: Vec<Band>) -> Result<(), Error> {
        require_rules_auth(&env);
        let n = storage::count(&env);
        if bands.len() != n {
            return Err(Error::BadBand);
        }
        let vault = bands.get_unchecked(0);
        laws::validate_mandate(&params, &vault, bands.slice(1..).iter())?;
        for i in 0..n {
            let mut p = storage::pocket(&env, i);
            p.band = bands.get_unchecked(i);
            storage::set_pocket(&env, i, &p);
        }
        // Today's remaining budgets may only shrink with the new mandate.
        if let Some(mut b) = storage::budget(&env) {
            b.fee_left = b.fee_left.min(params.fee_budget);
            b.tip_left = b.tip_left.min(params.tip_budget);
            storage::set_budget(&env, &b);
        }
        storage::set_params(&env, &params);
        events::MandateSet { params }.publish(&env);
        storage::bump_instance(&env);
        Ok(())
    }

    /// Change a spoke's CCTP fees or in-flight cap.
    pub fn set_route(env: Env, pocket: Symbol, route: Route) -> Result<(), Error> {
        storage::owner(&env).require_auth();
        let i = index_of(&env, &pocket)?;
        let mut p = storage::pocket(&env, i);
        match p.kind {
            PocketKind::Vault => return Err(Error::BadRoute),
            PocketKind::Venue(_) => validate_venue_route(&route)?,
            PocketKind::Spoke(_) => validate_route(&route)?,
        }
        p.route = route;
        storage::set_pocket(&env, i, &p);
        Ok(())
    }

    /// Approve a payout. This is the only way money leaves the perimeter.
    /// From `due - lead` on, the vault's band rises by `amount + max_fee`, which
    /// lets anyone pull money into the vault and stops anyone from draining it.
    /// `due` must be at least `notice` seconds away, so everyone sees a payout
    /// coming, and a guardian can veto one the owner's key should not have
    /// signed. A `due` of 0 is the first moment that allows.
    pub fn approve_obligation(env: Env, payee: Payee, amount: i128, max_fee: i128, due: u64) -> Result<u64, Error> {
        storage::owner(&env).require_auth();
        approve(&env, payee, amount, max_fee, due, 0, 1)
    }

    /// Approve a standing order: `count` payouts of `amount`, the first at
    /// `first_due`, then one every `every` seconds (payroll, rent, a supplier).
    /// One signature covers the whole schedule; each instalment is executed by
    /// anyone once it is due, and the vault's band rises ahead of each one.
    pub fn approve_standing_order(
        env: Env,
        payee: Payee,
        amount: i128,
        max_fee: i128,
        first_due: u64,
        every: u64,
        count: u32,
    ) -> Result<u64, Error> {
        storage::owner(&env).require_auth();
        laws::validate_schedule(every, count)?;
        approve(&env, payee, amount, max_fee, first_due, every, count)
    }

    /// Cancel a payout, or what is left of a standing order.
    pub fn cancel_obligation(env: Env, id: u64) -> Result<(), Error> {
        storage::owner(&env).require_auth();
        remove_obligation(&env, id)?;
        events::Cancelled { id }.publish(&env);
        Ok(())
    }

    /// The guardian stops a payout, or what is left of a standing order. Only
    /// the guardian may veto, at any time before an instalment is executed.
    pub fn veto(env: Env, id: u64) -> Result<(), Error> {
        storage::guardian(&env).ok_or(Error::NoGuardian)?.require_auth();
        remove_obligation(&env, id)?;
        events::Vetoed { id }.publish(&env);
        Ok(())
    }

    /// Name a guardian (or remove it with `None`), and set the payout notice
    /// and the recovery delay. The owner, the current guardian and the new
    /// guardian all sign, so a stolen owner key can neither drop the guardian
    /// nor shorten the notice, and the hub cannot be given a guardian that
    /// cannot sign. A decision of both keys overtakes any pending proposal.
    pub fn set_guardian(env: Env, guardian: Option<Address>, notice: u64, recovery: u64) -> Result<(), Error> {
        let owner = require_rules_auth(&env);
        if guardian.as_ref() == Some(&owner) {
            return Err(Error::BadParams);
        }
        laws::validate_keys(guardian.is_some(), notice, recovery)?;
        if let Some(g) = &guardian {
            if storage::guardian(&env).as_ref() != Some(g) {
                g.require_auth();
            }
        }
        storage::set_guardian(&env, &guardian);
        storage::set_notice(&env, notice);
        storage::set_recovery(&env, recovery);
        withdraw_all(&env);
        events::GuardianSet { guardian, notice }.publish(&env);
        storage::bump_instance(&env);
        Ok(())
    }

    /// The owner alone asks to replace the guardian, or to remove it (`None`):
    /// for a guardian that is lost, or vetoes everything. It applies after the
    /// recovery delay, and the guardian cannot stop it; with the guardian's
    /// signature, `set_guardian` does it at once. A new guardian signs here.
    pub fn propose_guardian(env: Env, guardian: Option<Address>) -> Result<u64, Error> {
        let owner = storage::owner(&env);
        owner.require_auth();
        let current = storage::guardian(&env).ok_or(Error::NoGuardian)?;
        if guardian.as_ref() == Some(&owner) || guardian.as_ref() == Some(&current) {
            return Err(Error::BadParams);
        }
        if let Some(g) = &guardian {
            g.require_auth();
        }
        Ok(propose(&env, false, guardian))
    }

    /// The guardian alone asks to replace the owner: for a passkey that is
    /// lost. It applies after the recovery delay unless the owner withdraws
    /// it, so a stolen guardian key cannot take the hub. The new owner signs.
    pub fn propose_owner(env: Env, new_owner: Address) -> Result<u64, Error> {
        let guardian = storage::guardian(&env).ok_or(Error::NoGuardian)?;
        guardian.require_auth();
        if new_owner == guardian || new_owner == storage::owner(&env) {
            return Err(Error::BadParams);
        }
        new_owner.require_auth();
        Ok(propose(&env, true, Some(new_owner)))
    }

    /// The owner withdraws a pending key change (`owner` or `guardian`): its
    /// own, or the guardian's proposal to replace it, which proves the owner
    /// still holds its key. The guardian cannot withdraw the owner's.
    pub fn withdraw_proposal(env: Env, change: Symbol) -> Result<(), Error> {
        storage::owner(&env).require_auth();
        let of_owner = change_kind(&env, &change)?;
        if storage::proposal(&env, of_owner).is_none() {
            return Err(Error::NoProposal);
        }
        storage::set_proposal(&env, of_owner, &None);
        events::Withdrawn { change }.publish(&env);
        Ok(())
    }

    /// Apply a key change whose delay has passed. Anyone may call it: the
    /// change was public, and signed, from the moment it was proposed.
    pub fn apply_proposal(env: Env, change: Symbol) -> Result<(), Error> {
        let of_owner = change_kind(&env, &change)?;
        let p = storage::proposal(&env, of_owner).ok_or(Error::NoProposal)?;
        if env.ledger().timestamp() < p.at {
            return Err(Error::TooEarly);
        }
        storage::set_proposal(&env, of_owner, &None);
        // The other key's proposal goes too: one of the two keys is now replaced.
        withdraw_all(&env);
        if of_owner {
            let owner = p.key.ok_or(Error::NoProposal)?;
            storage::set_owner(&env, &owner);
            events::OwnerChanged { owner }.publish(&env);
        } else {
            storage::set_guardian(&env, &p.key);
            events::GuardianSet { guardian: p.key, notice: storage::notice(&env) }.publish(&env);
        }
        storage::bump_instance(&env);
        Ok(())
    }

    /// Accept a venue's loss: its breaker's mark becomes its rate now, so it
    /// takes deposits again. A rule change, so the guardian signs too.
    pub fn rearm_venue(env: Env, pocket: Symbol) -> Result<i128, Error> {
        require_rules_auth(&env);
        let i = index_of(&env, &pocket)?;
        let PocketKind::Venue(v) = storage::pocket(&env, i).kind else { return Err(Error::UnknownPocket) };
        let rate = VenueClient::new(&env, &v).rate();
        storage::set_venue_mark(&env, i, rate);
        events::Rearmed { pocket, rate }.publish(&env);
        Ok(rate)
    }

    /// Close the breaker on a rail after reviewing why it opened.
    pub fn unquarantine(env: Env, pocket: Symbol) -> Result<(), Error> {
        storage::owner(&env).require_auth();
        let i = index_of(&env, &pocket)?;
        storage::set_mask(&env, storage::mask(&env) & !(1u32 << i));
        events::Unquarantined { pocket }.publish(&env);
        Ok(())
    }

    /// Stop (or resume) permissionless moves. Receipts, settlements and
    /// obligations keep working.
    pub fn freeze(env: Env, frozen: bool) {
        storage::owner(&env).require_auth();
        storage::set_frozen(&env, frozen);
        events::FreezeSet { frozen }.publish(&env);
    }

    /// Freeze moves, withdraw everything from the venues, and command every
    /// spoke to send its landed money home, whatever the bands say. Returns
    /// the flight ids. A venue that fails to pay is skipped, not fatal. So is
    /// a spoke while `MAX_FLIGHTS` flights are open: call it again once some
    /// have landed.
    pub fn evacuate(env: Env) -> Result<Vec<u64>, Error> {
        let owner = storage::owner(&env);
        owner.require_auth();
        storage::set_frozen(&env, true);
        events::FreezeSet { frozen: true }.publish(&env);
        let now = env.ledger().timestamp();
        let me = env.current_contract_address();
        let usdc = token::Client::new(&env, &storage::usdc(&env));
        let mut flights = storage::flights(&env);
        let mut ids = Vec::new(&env);
        for i in 1..storage::count(&env) {
            let p = storage::pocket(&env, i);
            if let PocketKind::Venue(v) = &p.kind {
                let venue = VenueClient::new(&env, v);
                let all = venue.try_balance(&me).ok().and_then(|r| r.ok()).unwrap_or(0);
                let before = usdc.balance(&me);
                if all > 0 && venue.try_withdraw(&me, &all).is_ok() {
                    // What came in, not what the venue was asked for.
                    let amount = usdc.balance(&me) - before;
                    events::Evacuated { pocket: p.name, id: 0, amount }.publish(&env);
                }
                continue;
            }
            let PocketKind::Spoke(addr) = &p.kind else { continue };
            let mut book = storage::book(&env, i);
            let (_, w) = ledger::spoke_base(&book);
            let amount = ledger::whole_units(w);
            if amount <= p.route.max_fee_home || flights.len() >= MAX_FLIGHTS {
                continue;
            }
            let id = storage::take_id(&env);
            send_command(&env, addr, cctp::KIND_RECALL, id, amount, p.route.max_fee_home);
            book.recalled += amount;
            storage::set_book(&env, i, &book);
            flights.push_back(Flight {
                id,
                stage: Stage::Recall,
                from: i,
                to: VAULT,
                amount,
                fee1: p.route.max_fee_home,
                fee2: 0,
                deadline: now + p.band.sla_secs,
                mover: owner.clone(),
                tip: 0,
            });
            events::Evacuated { pocket: p.name, id, amount }.publish(&env);
            ids.push_back(id);
        }
        storage::set_flights(&env, &flights);
        storage::bump_instance(&env);
        Ok(ids)
    }

    /// Hand the treasury to a new owner (for example a passkey smart account).
    pub fn transfer_ownership(env: Env, new_owner: Address) -> Result<(), Error> {
        let owner = require_rules_auth(&env);
        // The guardian stays a second key: it cannot become the owner.
        if Some(&new_owner) == storage::guardian(&env).as_ref() {
            return Err(Error::BadParams);
        }
        if new_owner != owner {
            new_owner.require_auth();
        }
        storage::set_owner(&env, &new_owner);
        withdraw_all(&env);
        events::OwnerChanged { owner: new_owner }.publish(&env);
        Ok(())
    }

    // ------------------------------------------------------------------
    // Anyone
    // ------------------------------------------------------------------

    /// Move `amount` from pocket `from` to pocket `to`. Open to anyone.
    ///
    /// A move between two spokes is one logical move: the hub recalls the
    /// money and sends it on inside `settle_inbound`, and credits the final
    /// destination from the start. A rejected move is not an error: it is
    /// recorded (event `rejected` with the law's code), changes no state, and
    /// returns `accepted = false`. Use `quote_move` to check without sending.
    pub fn move_funds(env: Env, mover: Address, from: Symbol, to: Symbol, amount: i128) -> MoveResult {
        mover.require_auth();
        let mut ctx = load_ctx(&env);
        match plan_move(&env, &ctx, &from, &to, amount) {
            Err(e) => {
                events::Rejected { mover, code: e as u32, from, to, amount }.publish(&env);
                MoveResult { accepted: false, code: e as u32, id: 0, quote: Quote::default() }
            }
            Ok(plan) => {
                let (id, landed) = execute_move(&env, &mut ctx, &plan, &mover);
                events::Moved {
                    mover,
                    id,
                    from,
                    to,
                    amount: plan.quote.amount,
                    fee: plan.quote.fee,
                    credit: plan.quote.credit,
                    gain: plan.quote.gain,
                    tip: plan.quote.tip,
                    deadline: plan.quote.deadline,
                }
                .publish(&env);
                if let Some(tip) = landed {
                    events::Landed { id, pocket: storage::pocket(&env, plan.to).name, on_time: true, tip }.publish(&env);
                }
                storage::bump_instance(&env);
                MoveResult { accepted: true, code: 0, id, quote: plan.quote }
            }
        }
    }

    /// What `move_funds` would do now, or the law code that would refuse it.
    pub fn quote_move(env: Env, from: Symbol, to: Symbol, amount: i128) -> Result<Quote, Error> {
        let ctx = load_ctx(&env);
        plan_move(&env, &ctx, &from, &to, amount).map(|p| p.quote)
    }

    /// Complete a CCTP burn addressed to the hub (`destination_caller` = hub, so
    /// only the hub can mint it, and every inbound dollar passes this ledger).
    /// Anyone may call it with Circle's attestation.
    ///
    /// If the burn is the first hop of a spoke-to-spoke move, the second hop
    /// leaves in this same transaction, to the destination the hub recorded.
    /// Money in transit therefore never sits in the vault where another move
    /// could spend it (found by experiments/ledger-model/multihop.py).
    pub fn settle_inbound(env: Env, message: Bytes, attestation: Bytes) -> Result<i128, Error> {
        let header = cctp::parse_header(&message)?;
        let burn = cctp::parse_burn(&message)?;
        // Anyone may send any message through CCTP, and Circle signs it. Only
        // one addressed to Circle's token minter is a burn, and mints what it says.
        if header.recipient != id32(&storage::messenger(&env)) || burn.mint_recipient != storage::self_id(&env) {
            return Err(Error::WrongRecipient);
        }
        let me = env.current_contract_address();
        let usdc = token::Client::new(&env, &storage::usdc(&env));
        let before = usdc.balance(&me);
        MessageTransmitterClient::new(&env, &storage::transmitter(&env)).receive_message(&me, &message, &attestation);
        let received = usdc.balance(&me) - before;

        let spoke = storage::spokes(&env).get(SpokeAddr { domain: header.source_domain, address: burn.message_sender.clone() });
        let Some(j) = spoke else {
            // Not from a spoke: a donation or a customer paying the hub directly.
            events::Inflow { source_domain: header.source_domain, sender: burn.message_sender, amount: received }.publish(&env);
            return Ok(received);
        };
        let mut ctx = load_ctx(&env);
        let found = burn.hook_id.and_then(|id| {
            position_flight(&ctx.flights, id).filter(|at| {
                let f = ctx.flights.get_unchecked(*at);
                f.from == j && (f.stage == Stage::Recall || f.stage == Stage::Hop1)
            })
        });
        let Some(at) = found else {
            // A registered spoke burned home without a command of ours: our
            // spoke never does that, so treat it as an anomaly and stop the rail.
            quarantine(&env, &mut ctx, j, symbol_short!("no_cmd"), burn.hook_id.unwrap_or(0));
            events::Inflow { source_domain: header.source_domain, sender: burn.message_sender, amount: received }.publish(&env);
            return Ok(received);
        };
        let mut f = ctx.flights.get_unchecked(at);
        if cctp::to7(burn.amount6) != f.amount {
            quarantine(&env, &mut ctx, j, symbol_short!("amount"), f.id);
        }
        match f.stage {
            Stage::Recall => {
                ctx.flights.remove(at);
                land(&env, &ctx, &f, VAULT);
            }
            _ => {
                // Hop1: send the second hop now, or stop in the vault.
                let k = f.to;
                let dest = storage::pocket(&env, k);
                let amount = ledger::whole_units(received);
                let open = ctx.mask & (1 << k) == 0;
                match (&dest.kind, open && amount > f.fee2) {
                    (PocketKind::Spoke(addr), true) => {
                        burn_to_spoke(&env, addr, amount, f.fee2, f.id);
                        let mut book = storage::book(&env, k);
                        book.pushed_min += amount - f.fee2;
                        storage::set_book(&env, k, &book);
                        f.stage = Stage::Hop2;
                        f.amount = amount;
                        ctx.flights.set(at, f.clone());
                        events::Forwarded { id: f.id, to: dest.name, amount, max_fee: f.fee2 }.publish(&env);
                    }
                    _ => {
                        ctx.flights.remove(at);
                        events::Redirected { id: f.id, intended: dest.name, received }.publish(&env);
                    }
                }
            }
        }
        storage::set_flights(&env, &ctx.flights);
        storage::bump_instance(&env);
        Ok(received)
    }

    /// Pay a due obligation. Anyone may call it; the payee, amount and route
    /// come from the owner's approval. Payouts to other chains use Circle's
    /// Forwarding Service, so Circle itself mints at the payee.
    pub fn execute_obligation(env: Env, id: u64) -> Result<(), Error> {
        let mut obs = storage::obligations(&env);
        let at = position_obligation(&obs, id).ok_or(Error::UnknownObligation)?;
        let mut o = obs.get_unchecked(at);
        if env.ledger().timestamp() < o.due {
            return Err(Error::NotDue);
        }
        let total = o.amount + o.max_fee;
        if vault_base(&env) < total {
            return Err(Error::Unfunded);
        }
        let me = env.current_contract_address();
        match &o.payee {
            Payee::Stellar(to) => token::Client::new(&env, &storage::usdc(&env)).transfer(&me, to, &o.amount),
            Payee::Cctp(dest) => burn(&env, total, dest.domain, &dest.address, &cctp::zero32(&env), o.max_fee, cctp::forward_hook(&env)),
        }
        let due = o.due;
        obs.remove(at);
        if o.left > 1 {
            // The next instalment keeps the schedule, even if this one was late.
            o.due += o.every;
            o.left -= 1;
            insert_by_due(&mut obs, o.clone());
        } else {
            o.left = 0;
        }
        storage::set_obligations(&env, &obs);
        events::Paid { id, payee: o.payee, amount: o.amount, max_fee: o.max_fee, due, left: o.left }.publish(&env);
        storage::bump_instance(&env);
        Ok(())
    }

    /// Open the breaker on the rail a late flight is waiting on. Anyone may
    /// call it once the deadline has passed. (Late money already stopped
    /// counting in D at the deadline; this stops new moves on that rail.)
    pub fn flag_overdue(env: Env, id: u64) -> Result<(), Error> {
        let mut ctx = load_ctx(&env);
        let at = position_flight(&ctx.flights, id).ok_or(Error::UnknownFlight)?;
        let f = ctx.flights.get_unchecked(at);
        if ctx.now <= f.deadline {
            return Err(Error::NotOverdue);
        }
        quarantine(&env, &mut ctx, ledger::late_rail(&f), symbol_short!("late"), id);
        Ok(())
    }

    /// Ask a spoke for a fresh receipt (rate limited per spoke).
    pub fn request_report(env: Env, pocket: Symbol) -> Result<(), Error> {
        let i = index_of(&env, &pocket)?;
        let p = storage::pocket(&env, i);
        let PocketKind::Spoke(addr) = &p.kind else { return Err(Error::UnknownPocket) };
        let now = env.ledger().timestamp();
        let mut book = storage::book(&env, i);
        if book.last_report != 0 && now < book.last_report + REPORT_INTERVAL {
            return Err(Error::RateLimited);
        }
        book.last_report = now;
        storage::set_book(&env, i, &book);
        send_command(&env, addr, cctp::KIND_REPORT, 0, 0, 0);
        events::ReportRequested { pocket }.publish(&env);
        Ok(())
    }

    /// Pay a mover the tips their landed moves earned. Tips accrue instead of
    /// being paid inside receipts, so a mover that cannot receive USDC can never
    /// block a receipt.
    pub fn claim_tips(env: Env, mover: Address) -> i128 {
        let amount = storage::tip_of(&env, &mover);
        if amount > 0 {
            storage::add_tip(&env, &mover, -amount);
            token::Client::new(&env, &storage::usdc(&env)).transfer(&env.current_contract_address(), &mover, &amount);
            events::TipClaimed { mover, amount }.publish(&env);
        }
        amount
    }

    /// Write the treasury's books to the ledger: D, the vault's USDC, the tips
    /// owed, and every pocket's counted balance against its band. Anyone may
    /// call it, once per `CHECKPOINT_INTERVAL`; the history of these events is
    /// the treasury's balance sheet over time, readable without trusting anyone.
    pub fn checkpoint(env: Env) -> Result<i128, Error> {
        let ctx = load_ctx(&env);
        let last = storage::last_checkpoint(&env);
        if last != 0 && ctx.now < last + CHECKPOINT_INTERVAL {
            return Err(Error::RateLimited);
        }
        storage::set_last_checkpoint(&env, ctx.now);
        let mut d = 0i128;
        let mut pockets = Vec::new(&env);
        for i in 0..storage::count(&env) {
            let v = view(&env, &ctx, i);
            d += v.dev;
            pockets.push_back(Mark { pocket: v.pocket.name, e: v.e, lo: v.lo_eff, hi: v.hi_eff });
        }
        let vault_balance = token::Client::new(&env, &storage::usdc(&env)).balance(&env.current_contract_address());
        events::Checkpoint { d, vault_balance, tips_owed: storage::tips_owed_total(&env), pockets }.publish(&env);
        storage::bump_instance(&env);
        Ok(d)
    }

    // ------------------------------------------------------------------
    // CCTP message handlers (only Circle's MessageTransmitter may call them)
    // ------------------------------------------------------------------

    /// A spoke receipt: `seq`, an optional flight id, and one snapshot of the
    /// spoke's balance and cumulative counters, read in one EVM transaction.
    /// The snapshot with the highest `seq` wins; in-flight money is then
    /// *counted* from the counters, so receipts may arrive in any order.
    pub fn handle_recv_finalized_message(
        env: Env,
        source_domain: u32,
        sender: BytesN<32>,
        finality_threshold_executed: u32,
        message_body: Bytes,
    ) -> Result<bool, Error> {
        storage::transmitter(&env).require_auth();
        let _ = finality_threshold_executed;
        let j = storage::spokes(&env)
            .get(SpokeAddr { domain: source_domain, address: sender })
            .ok_or(Error::UnknownSender)?;
        let r = cctp::parse_receipt(&message_body)?;
        let mut ctx = load_ctx(&env);
        let mut book = storage::book(&env, j);
        let fresh = r.seq > book.seq;
        if fresh {
            book.seq = r.seq;
            book.bal = cctp::to7(r.bal6);
            book.in_min_total = cctp::to7(r.in_min6);
            book.out_total = cctp::to7(r.out6);
            storage::set_book(&env, j, &book);
            if book.in_min_total > book.pushed_min || book.out_total > book.recalled {
                // The spoke claims more than the hub ever sent or commanded.
                quarantine(&env, &mut ctx, j, symbol_short!("overclaim"), r.id);
            }
        }
        // Land the flight this receipt names, and every push the counters show
        // as landed when nothing is left in flight to this spoke.
        let all_in = book.in_min_total == book.pushed_min;
        let mut i = 0;
        while i < ctx.flights.len() {
            let f = ctx.flights.get_unchecked(i);
            let push_here = f.to == j && (f.stage == Stage::Push || f.stage == Stage::Hop2);
            if push_here && (all_in || (r.id != 0 && f.id == r.id)) {
                ctx.flights.remove(i);
                land(&env, &ctx, &f, j);
            } else {
                i += 1;
            }
        }
        storage::set_flights(&env, &ctx.flights);
        let name = storage::pocket(&env, j).name;
        events::ReceiptIn {
            pocket: name,
            seq: r.seq,
            id: r.id,
            bal: book.bal,
            in_min_total: book.in_min_total,
            out_total: book.out_total,
            fresh,
        }
        .publish(&env);
        storage::bump_instance(&env);
        Ok(true)
    }

    /// Fast (unfinalized) messages are shown as provisional and never booked:
    /// a source chain could still reorg them.
    pub fn handle_recv_unfinalized_message(
        env: Env,
        source_domain: u32,
        sender: BytesN<32>,
        finality_threshold_executed: u32,
        message_body: Bytes,
    ) -> Result<bool, Error> {
        storage::transmitter(&env).require_auth();
        let _ = message_body;
        let j = storage::spokes(&env)
            .get(SpokeAddr { domain: source_domain, address: sender })
            .ok_or(Error::UnknownSender)?;
        events::Provisional { pocket: storage::pocket(&env, j).name, finality: finality_threshold_executed }.publish(&env);
        Ok(true)
    }

    // ------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------

    /// Everything the hub knows, with D and each pocket's numbers. For
    /// simulations: a full hub's answer is larger than the 16 KB a
    /// transaction may return.
    pub fn state(env: Env) -> HubState {
        let ctx = load_ctx(&env);
        let mut pockets = Vec::new(&env);
        let mut d = 0i128;
        for i in 0..storage::count(&env) {
            let v = view(&env, &ctx, i);
            d += v.dev;
            pockets.push_back(v);
        }
        HubState {
            now: ctx.now,
            d,
            pockets,
            flights: ctx.flights,
            obligations: ctx.obligations,
            params: ctx.params,
            budget: ctx.budget,
            frozen: storage::frozen(&env),
            tips_owed: storage::tips_owed_total(&env),
            vault_balance: token::Client::new(&env, &storage::usdc(&env)).balance(&env.current_contract_address()),
            owner: storage::owner(&env),
            guardian: storage::guardian(&env),
            notice: storage::notice(&env),
            recovery: storage::recovery(&env),
            proposals: {
                let mut v = Vec::new(&env);
                for of_owner in [true, false] {
                    if let Some(p) = storage::proposal(&env, of_owner) {
                        v.push_back(p);
                    }
                }
                v
            },
        }
    }

    /// D, the distance to the owner's target, in weighted stroops.
    pub fn distance(env: Env) -> i128 {
        let ctx = load_ctx(&env);
        (0..storage::count(&env)).map(|i| view(&env, &ctx, i).dev).sum()
    }

    pub fn tips_owed(env: Env, mover: Address) -> i128 {
        storage::tip_of(&env, &mover)
    }

    /// The hub's own id as a 32-byte CCTP address (what spokes store as `hub`).
    pub fn cctp_address(env: Env) -> BytesN<32> {
        storage::self_id(&env)
    }
}

// ----------------------------------------------------------------------
// Decision
// ----------------------------------------------------------------------

fn load_ctx(env: &Env) -> Ctx {
    let now = env.ledger().timestamp();
    let params = storage::params(env);
    let day = now / DAY;
    let budget = match storage::budget(env) {
        Some(b) if b.day == day => b,
        _ => Budget { day, fee_left: params.fee_budget, tip_left: params.tip_budget },
    };
    Ctx {
        now,
        params,
        budget,
        flights: storage::flights(env),
        obligations: storage::obligations(env),
        mask: storage::mask(env),
    }
}

/// The checks of `move_funds`, in order: Perimeter, the breaker and route
/// limits, then the Three Laws in `laws::check_move`.
fn plan_move(env: &Env, ctx: &Ctx, from: &Symbol, to: &Symbol, amount: i128) -> Result<Plan, Error> {
    let from = index_of(env, from)?;
    let to = index_of(env, to)?;
    if from == to {
        return Err(Error::SamePocket);
    }
    if storage::frozen(env) {
        return Err(Error::Frozen);
    }
    let p = storage::pocket(env, from);
    let q = storage::pocket(env, to);
    let (leg, fee1, fee2) = match (&p.kind, &q.kind) {
        (PocketKind::Vault, PocketKind::Venue(_)) | (PocketKind::Venue(_), PocketKind::Vault) => (Leg::Venue, 0, 0),
        (PocketKind::Venue(_), _) | (_, PocketKind::Venue(_)) => return Err(Error::VenueRoute),
        (PocketKind::Vault, _) => (Leg::Flight(Stage::Push), q.route.max_fee_out, 0),
        (_, PocketKind::Vault) => (Leg::Flight(Stage::Recall), p.route.max_fee_home, 0),
        _ => (Leg::Flight(Stage::Hop1), p.route.max_fee_home, q.route.max_fee_out),
    };
    let amount = ledger::whole_units(amount);
    if amount <= 0 {
        return Err(Error::BadAmount);
    }
    if is_quarantined(ctx, from) || is_quarantined(ctx, to) {
        return Err(Error::Quarantined);
    }
    if matches!(leg, Leg::Flight(_)) && ctx.flights.len() >= MAX_FLIGHTS {
        return Err(Error::TooManyFlights);
    }
    for (i, pk) in [(from, &p), (to, &q)] {
        if i != VAULT && ledger::in_flight_through(i, ctx.flights.iter()) + amount > pk.route.cap {
            return Err(Error::RouteCapExceeded);
        }
    }
    if is_impaired(env, to, &q) {
        return Err(Error::VenueImpaired);
    }
    let fee = fee1 + fee2;
    let ps = side(env, ctx, from, &p);
    let qs = side(env, ctx, to, &q);
    let credit = amount - fee;
    let verdict = laws::check_move(&ctx.params, ctx.budget.fee_left, ctx.now, &ps, &qs, credit, fee)?;
    let tip = laws::tip_for(&ctx.params, verdict.gain).min(ctx.budget.tip_left);
    let deadline = ctx.now + p.band.sla_secs + q.band.sla_secs;
    Ok(Plan {
        from,
        to,
        leg,
        fee1,
        fee2,
        quote: Quote { amount, fee, credit, gain: verdict.gain, required: verdict.required, tip, deadline },
    })
}

/// Send an accepted move on its way and record the flight. A venue move
/// completes here instead, and returns the tip it earned on landing.
fn execute_move(env: &Env, ctx: &mut Ctx, plan: &Plan, mover: &Address) -> (u64, Option<i128>) {
    let id = storage::take_id(env);
    let q = &plan.quote;
    let stage = match plan.leg {
        Leg::Venue => {
            venue_move(env, plan);
            // Landed in this transaction, so on time: the tip is earned now.
            let tip = pay_tip(env, mover, q.tip);
            ctx.budget.tip_left -= q.tip;
            storage::set_budget(env, &ctx.budget);
            return (id, Some(tip));
        }
        Leg::Flight(stage) => stage,
    };
    match stage {
        Stage::Push => {
            let PocketKind::Spoke(addr) = storage::pocket(env, plan.to).kind else { unreachable!() };
            burn_to_spoke(env, &addr, q.amount, plan.fee1, id);
            let mut book = storage::book(env, plan.to);
            book.pushed_min += q.amount - plan.fee1;
            storage::set_book(env, plan.to, &book);
        }
        _ => {
            // Recall and Hop1 both start with a RECALL command to the source spoke.
            let PocketKind::Spoke(addr) = storage::pocket(env, plan.from).kind else { unreachable!() };
            send_command(env, &addr, cctp::KIND_RECALL, id, q.amount, plan.fee1);
            let mut book = storage::book(env, plan.from);
            book.recalled += q.amount;
            storage::set_book(env, plan.from, &book);
        }
    }
    ctx.flights.push_back(Flight {
        id,
        stage,
        from: plan.from,
        to: plan.to,
        amount: q.amount,
        fee1: plan.fee1,
        fee2: plan.fee2,
        deadline: q.deadline,
        mover: mover.clone(),
        tip: q.tip,
    });
    storage::set_flights(env, &ctx.flights);
    ctx.budget.fee_left -= q.fee;
    ctx.budget.tip_left -= q.tip;
    storage::set_budget(env, &ctx.budget);
    (id, None)
}

/// Deposit into or withdraw from a venue. The hub authorizes exactly one USDC
/// transfer, of exactly this amount, to exactly this venue, and checks what
/// moved: a withdrawal must deliver the whole amount, and a deposit must be
/// credited (to within one CCTP unit of rounding). A venue that does less
/// fails the whole move (206), so the books never count money that is not there.
fn venue_move(env: &Env, plan: &Plan) {
    let me = env.current_contract_address();
    let amount = plan.quote.amount;
    let usdc = token::Client::new(env, &storage::usdc(env));
    if plan.to == VAULT {
        let PocketKind::Venue(v) = storage::pocket(env, plan.from).kind else { unreachable!() };
        let venue = VenueClient::new(env, &v);
        let before = usdc.balance(&me);
        venue.withdraw(&me, &amount);
        if usdc.balance(&me) - before != amount {
            panic_with_error!(env, Error::VenueShort);
        }
        mark_venue(env, plan.from, venue.rate());
    } else {
        let PocketKind::Venue(v) = storage::pocket(env, plan.to).kind else { unreachable!() };
        let venue = VenueClient::new(env, &v);
        // Read first: the authorization below covers only the next call out of the hub.
        let before = venue.balance(&me);
        env.authorize_as_current_contract(vec![
            env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: usdc.address.clone(),
                    fn_name: symbol_short!("transfer"),
                    args: (me.clone(), v.clone(), amount).into_val(env),
                },
                sub_invocations: Vec::new(env),
            }),
        ]);
        venue.deposit(&me, &amount);
        if venue.balance(&me) - before < amount - VENUE_DUST {
            panic_with_error!(env, Error::VenueShort);
        }
        mark_venue(env, plan.to, venue.rate());
    }
}

/// The venue breaker: no new money into a venue whose share rate fell below
/// the hub's mark, or that does not answer.
fn is_impaired(env: &Env, i: u32, p: &Pocket) -> bool {
    let PocketKind::Venue(v) = &p.kind else { return false };
    let rate = VenueClient::new(env, v).try_rate().ok().and_then(|r| r.ok());
    rate.map_or(true, |r| r < storage::venue_mark(env, i))
}

/// The breaker's reference only ever rises.
fn mark_venue(env: &Env, i: u32, rate: i128) {
    if rate > storage::venue_mark(env, i) {
        storage::set_venue_mark(env, i, rate);
    }
}

/// One end of a move as the laws see it.
fn side(env: &Env, ctx: &Ctx, i: u32, p: &Pocket) -> laws::Side {
    let b = balances(env, ctx, i, p);
    let (owed, next_due) = owed_at(ctx, i, &p.band);
    laws::Side { band: p.band.clone(), e: b.e, w: b.w, owed, next_due, backlog: b.backlog }
}

fn balances(env: &Env, ctx: &Ctx, i: u32, p: &Pocket) -> Balances {
    let base = match &p.kind {
        PocketKind::Vault => {
            let v = vault_base(env);
            (v, v)
        }
        PocketKind::Spoke(_) => ledger::spoke_base(&storage::book(env, i)),
        // What the hub's shares are worth now; a venue that does not answer counts as empty.
        PocketKind::Venue(v) => {
            let b = VenueClient::new(env, v).try_balance(&env.current_contract_address()).ok().and_then(|r| r.ok()).unwrap_or(0);
            (b, b)
        }
    };
    let mask = ctx.mask;
    ledger::balances(i, base, ctx.flights.iter(), ctx.now, move |k| mask & (1 << k) != 0)
}

/// Payouts leave from the vault, so only the vault's band is shifted by them.
fn owed_at(ctx: &Ctx, i: u32, band: &Band) -> (i128, Option<u64>) {
    if i != VAULT {
        return (0, None);
    }
    laws::owed_and_next_due(ctx.obligations.iter().map(|o| (o.due, o.amount + o.max_fee, o.every, o.left)), band.lead_secs, ctx.now)
}

fn view(env: &Env, ctx: &Ctx, i: u32) -> PocketView {
    let p = storage::pocket(env, i);
    let b = balances(env, ctx, i, &p);
    let (owed, _) = owed_at(ctx, i, &p.band);
    PocketView {
        index: i,
        e: b.e,
        w: b.w,
        owed,
        lo_eff: laws::lo_eff(&p.band, owed),
        hi_eff: laws::hi_eff(&p.band, owed),
        dev: laws::weighted_deviation(&p.band, b.e, owed),
        suspense: b.suspense,
        backlog: b.backlog,
        quarantined: is_quarantined(ctx, i),
        impaired: is_impaired(env, i, &p),
        book: storage::book(env, i),
        pocket: p,
    }
}

// ----------------------------------------------------------------------
// Ledger effects
// ----------------------------------------------------------------------

/// The vault's own money: its USDC balance minus tips already owed to movers.
fn vault_base(env: &Env) -> i128 {
    token::Client::new(env, &storage::usdc(env)).balance(&env.current_contract_address()) - storage::tips_owed_total(env)
}

/// A flight arrived. Money that lands by its deadline earns the mover the
/// promised tip; late money earns nothing.
fn land(env: &Env, ctx: &Ctx, f: &Flight, pocket: u32) {
    let on_time = ctx.now <= f.deadline;
    let tip = if on_time { pay_tip(env, &f.mover, f.tip) } else { 0 };
    events::Landed { id: f.id, pocket: storage::pocket(env, pocket).name, on_time, tip }.publish(env);
}

/// Credit a promised tip, never more than the vault holds.
fn pay_tip(env: &Env, mover: &Address, promised: i128) -> i128 {
    if promised <= 0 {
        return 0;
    }
    let available = vault_base(env);
    let tip = if promised < available { promised } else { available.max(0) };
    if tip > 0 {
        storage::add_tip(env, mover, tip);
    }
    tip
}

fn quarantine(env: &Env, ctx: &mut Ctx, pocket: u32, reason: Symbol, flight: u64) {
    if pocket == VAULT {
        return;
    }
    ctx.mask |= 1 << pocket;
    storage::set_mask(env, ctx.mask);
    events::Quarantined { pocket: storage::pocket(env, pocket).name, reason, flight }.publish(env);
}

fn is_quarantined(ctx: &Ctx, i: u32) -> bool {
    ctx.mask & (1 << i) != 0
}

// ----------------------------------------------------------------------
// CCTP
// ----------------------------------------------------------------------

/// Burn to a spoke. Both the mint recipient and the destination caller are
/// the spoke, so only the spoke can complete the mint and count it.
fn burn_to_spoke(env: &Env, to: &SpokeAddr, amount: i128, max_fee: i128, id: u64) {
    burn(env, amount, to.domain, &to.address, &to.address, max_fee, cctp::hook(env, id));
}

/// Approve and burn the hub's own USDC in one invocation.
fn burn(env: &Env, amount: i128, domain: u32, recipient: &BytesN<32>, caller: &BytesN<32>, max_fee: i128, hook: Bytes) {
    let me = env.current_contract_address();
    let usdc = storage::usdc(env);
    let tmm = storage::messenger(env);
    token::Client::new(env, &usdc).approve(&me, &tmm, &amount, &(env.ledger().sequence() + 100));
    TokenMessengerMinterClient::new(env, &tmm).deposit_for_burn_with_hook(
        &me,
        &amount,
        &domain,
        recipient,
        &usdc,
        caller,
        &max_fee,
        &cctp::FINALIZED,
        &hook,
    );
}

/// Send an Orrery command to a spoke as a CCTP generic message.
fn send_command(env: &Env, to: &SpokeAddr, kind: u8, id: u64, amount: i128, max_fee: i128) {
    let body = cctp::command(env, kind, id, cctp::to6(amount), cctp::to6(max_fee));
    MessageTransmitterClient::new(env, &storage::transmitter(env)).send_message(
        &env.current_contract_address(),
        &to.domain,
        &to.address,
        &cctp::zero32(env),
        &cctp::FINALIZED,
        &body,
    );
}

// ----------------------------------------------------------------------
// Small helpers
// ----------------------------------------------------------------------

/// Rules and the perimeter change only with the owner's signature, and the
/// guardian's when there is one.
fn require_rules_auth(env: &Env) -> Address {
    let owner = storage::owner(env);
    owner.require_auth();
    if let Some(g) = storage::guardian(env) {
        if g != owner {
            g.require_auth();
        }
    }
    owner
}

/// Record a key change asked for by one key alone, due after the recovery delay.
fn propose(env: &Env, of_owner: bool, key: Option<Address>) -> u64 {
    let at = env.ledger().timestamp().saturating_add(storage::recovery(env));
    let change = if of_owner { symbol_short!("owner") } else { symbol_short!("guardian") };
    storage::set_proposal(env, of_owner, &Some(Proposal { change: change.clone(), key: key.clone(), at }));
    events::Proposed { change, key, at }.publish(env);
    storage::bump_instance(env);
    at
}

/// `owner` → true, `guardian` → false.
fn change_kind(env: &Env, change: &Symbol) -> Result<bool, Error> {
    if *change == Symbol::new(env, "owner") {
        Ok(true)
    } else if *change == Symbol::new(env, "guardian") {
        Ok(false)
    } else {
        Err(Error::NoProposal)
    }
}

/// Drop both pending key changes (a decision of both keys, or an applied one, overtakes them).
fn withdraw_all(env: &Env) {
    for (of_owner, change) in [(true, symbol_short!("owner")), (false, symbol_short!("guardian"))] {
        if storage::proposal(env, of_owner).is_some() {
            storage::set_proposal(env, of_owner, &None);
            events::Withdrawn { change }.publish(env);
        }
    }
}

/// Record an approved payout (validated here) and announce it.
fn approve(env: &Env, payee: Payee, amount: i128, max_fee: i128, due: u64, every: u64, left: u32) -> Result<u64, Error> {
    if amount <= 0 || max_fee < 0 {
        return Err(Error::BadAmount);
    }
    match &payee {
        Payee::Stellar(_) => {
            if max_fee != 0 {
                return Err(Error::BadPayee);
            }
        }
        Payee::Cctp(dest) => {
            if dest.domain == cctp::STELLAR_DOMAIN || amount % 10 != 0 || max_fee % 10 != 0 {
                return Err(Error::BadPayee);
            }
        }
    }
    // The owner signs `due`, and cannot know the second the ledger will close at.
    let earliest = env.ledger().timestamp().saturating_add(storage::notice(env));
    let due = if due == 0 { earliest } else { due };
    if due < earliest {
        return Err(Error::NoticeTooShort);
    }
    let mut obs = storage::obligations(env);
    if obs.len() >= MAX_OBLIGATIONS {
        return Err(Error::TooManyObligations);
    }
    let id = storage::take_id(env);
    insert_by_due(&mut obs, Obligation { id, payee: payee.clone(), amount, max_fee, due, every, left });
    storage::set_obligations(env, &obs);
    events::ObligationApproved { id, payee, amount, max_fee, due, every, left }.publish(env);
    storage::bump_instance(env);
    Ok(id)
}

/// Keep the list sorted by due time (ties keep their order).
fn insert_by_due(obs: &mut Vec<Obligation>, o: Obligation) {
    let at = obs.iter().position(|x| x.due > o.due).map_or(obs.len(), |i| i as u32);
    obs.insert(at, o);
}

fn remove_obligation(env: &Env, id: u64) -> Result<(), Error> {
    let mut obs = storage::obligations(env);
    let at = position_obligation(&obs, id).ok_or(Error::UnknownObligation)?;
    obs.remove(at);
    storage::set_obligations(env, &obs);
    Ok(())
}

/// A contract's address as CCTP writes it: 32 bytes.
fn id32(contract: &Address) -> BytesN<32> {
    match contract.to_payload() {
        Some(AddressPayload::ContractIdHash(id)) => id,
        _ => panic!("not a contract"),
    }
}

fn index_of(env: &Env, name: &Symbol) -> Result<u32, Error> {
    storage::names(env).get(name.clone()).ok_or(Error::UnknownPocket)
}

fn position_flight(flights: &Vec<Flight>, id: u64) -> Option<u32> {
    flights.iter().position(|f| f.id == id).map(|i| i as u32)
}

fn position_obligation(obs: &Vec<Obligation>, id: u64) -> Option<u32> {
    obs.iter().position(|o| o.id == id).map(|i| i as u32)
}

/// Fees must be whole CCTP units (multiples of 10 stroops); the cap positive.
/// A venue is on Stellar: no CCTP fees, and its cap bounds each move.
fn validate_venue_route(r: &Route) -> Result<(), Error> {
    if r.max_fee_out == 0 && r.max_fee_home == 0 && r.cap > 0 {
        Ok(())
    } else {
        Err(Error::BadRoute)
    }
}

fn validate_route(r: &Route) -> Result<(), Error> {
    let ok = r.max_fee_out >= 0 && r.max_fee_home >= 0 && r.max_fee_out % 10 == 0 && r.max_fee_home % 10 == 0 && r.cap > 0;
    if ok {
        Ok(())
    } else {
        Err(Error::BadRoute)
    }
}
