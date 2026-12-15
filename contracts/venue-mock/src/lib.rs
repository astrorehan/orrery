#![no_std]
//! # MOCK yield venue (testnet only)
//!
//! **Not a real yield source.** Blend's and DeFindex's testnet deployments use
//! their own USDC rather than Circle's, so Orrery's testnet treasury parks
//! money here. The venue pays a fixed APR, accrued linearly, out of a reserve
//! its deployer funds. The share rate only rises, except through `haircut`,
//! which exists to exercise the hub's venue breaker.
//!
//! It implements the interface the hub expects from any venue (`deposit`,
//! `withdraw`, `balance`, `rate`); on mainnet that would be an adapter over a
//! real lending market.

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, panic_with_error, token, Address, Env};

/// Rates are USDC per share, scaled by this.
pub const SCALE: i128 = 10_000_000;
const YEAR: i128 = 31_536_000;
const BPS: i128 = 10_000;
/// Storage lives about 30 days past the last write, like the hub's.
const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND_TO: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VenueError {
    /// Zero or negative amount.
    BadAmount = 1,
    /// The caller's shares are worth less than the amount asked for.
    InsufficientShares = 2,
    /// A haircut must be between 1 and 10,000 basis points.
    BadHaircut = 3,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Token,
    Admin,
    AprBps,
    /// The rate at `Since`; accrual starts again from here after a haircut.
    Base,
    Since,
    Shares(Address),
    TotalShares,
}

#[contract]
pub struct MockVenue;

fn get<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key) -> T {
    env.storage().instance().get(k).unwrap()
}

fn shares_of(env: &Env, who: &Address) -> i128 {
    env.storage().persistent().get(&Key::Shares(who.clone())).unwrap_or(0)
}

fn set_shares(env: &Env, who: &Address, v: i128) {
    let total: i128 = get(env, &Key::TotalShares);
    let old = shares_of(env, who);
    env.storage().instance().set(&Key::TotalShares, &(total - old + v));
    let k = Key::Shares(who.clone());
    env.storage().persistent().set(&k, &v);
    env.storage().persistent().extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[contractimpl]
impl MockVenue {
    pub fn __constructor(env: Env, token: Address, admin: Address, apr_bps: u32) {
        let s = env.storage().instance();
        s.set(&Key::Token, &token);
        s.set(&Key::Admin, &admin);
        s.set(&Key::AprBps, &(apr_bps as i128));
        s.set(&Key::Base, &SCALE);
        s.set(&Key::Since, &env.ledger().timestamp());
        s.set(&Key::TotalShares, &0i128);
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    /// USDC per share, scaled by `SCALE`: rises linearly at the APR.
    pub fn rate(env: Env) -> i128 {
        let base: i128 = get(&env, &Key::Base);
        let since: u64 = get(&env, &Key::Since);
        let apr: i128 = get(&env, &Key::AprBps);
        let elapsed = env.ledger().timestamp().saturating_sub(since) as i128;
        base + base * apr * elapsed / (BPS * YEAR)
    }

    /// What `owner`'s shares are worth now, in USDC (rounded down).
    pub fn balance(env: Env, owner: Address) -> i128 {
        shares_of(&env, &owner) * Self::rate(env) / SCALE
    }

    /// Take `amount` USDC from `from`, who must authorize, and credit shares.
    pub fn deposit(env: Env, from: Address, amount: i128) {
        from.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, VenueError::BadAmount);
        }
        let token = token::Client::new(&env, &get(&env, &Key::Token));
        token.transfer(&from, &env.current_contract_address(), &amount);
        let minted = amount * SCALE / Self::rate(env.clone());
        set_shares(&env, &from, shares_of(&env, &from) + minted);
    }

    /// Pay `amount` USDC to `to`, who must authorize, burning the shares it is
    /// worth (rounded up, so the venue never pays out more than it holds for them).
    pub fn withdraw(env: Env, to: Address, amount: i128) {
        to.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, VenueError::BadAmount);
        }
        let rate = Self::rate(env.clone());
        let burn = (amount * SCALE + rate - 1) / rate;
        let held = shares_of(&env, &to);
        if burn > held {
            panic_with_error!(&env, VenueError::InsufficientShares);
        }
        set_shares(&env, &to, held - burn);
        token::Client::new(&env, &get(&env, &Key::Token)).transfer(&env.current_contract_address(), &to, &amount);
    }

    /// Cut the share rate by `bps` (admin only): a stand-in for a loss, so the
    /// hub's breaker can be shown refusing new deposits.
    pub fn haircut(env: Env, bps: u32) {
        get::<Address>(&env, &Key::Admin).require_auth();
        if bps == 0 || bps as i128 > BPS {
            panic_with_error!(&env, VenueError::BadHaircut);
        }
        let now = Self::rate(env.clone()) * (BPS - bps as i128) / BPS;
        env.storage().instance().set(&Key::Base, &now);
        env.storage().instance().set(&Key::Since, &env.ledger().timestamp());
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn total_shares(env: Env) -> i128 {
        get(&env, &Key::TotalShares)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, EnvTestConfig, Ledger};

    fn setup() -> (Env, Address, MockVenueClient<'static>, token::StellarAssetClient<'static>) {
        let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let usdc = env.register_stellar_asset_contract_v2(admin.clone()).address();
        let id = env.register(MockVenue, (usdc.clone(), admin.clone(), 1_000u32));
        let venue = MockVenueClient::new(&env, &id);
        let mint = token::StellarAssetClient::new(&env, &usdc);
        mint.mint(&id, &(100 * SCALE)); // the reserve that pays the interest
        (env, admin, venue, mint)
    }

    #[test]
    fn deposits_accrue_and_withdraw_with_interest() {
        let (env, _admin, venue, mint) = setup();
        let user = Address::generate(&env);
        mint.mint(&user, &(1_000 * SCALE));
        venue.deposit(&user, &(1_000 * SCALE));
        assert_eq!(venue.balance(&user), 1_000 * SCALE);
        env.ledger().with_mut(|l| l.timestamp += 31_536_000 / 2);
        // 10% APR for half a year.
        assert_eq!(venue.balance(&user), 1_050 * SCALE);
        venue.withdraw(&user, &(1_050 * SCALE));
        assert_eq!(venue.balance(&user), 0);
        assert_eq!(token::Client::new(&env, &mint.address).balance(&user), 1_050 * SCALE);
    }

    #[test]
    fn cannot_withdraw_more_than_the_shares_are_worth() {
        let (env, _admin, venue, mint) = setup();
        let user = Address::generate(&env);
        mint.mint(&user, &(10 * SCALE));
        venue.deposit(&user, &(10 * SCALE));
        assert_eq!(venue.try_withdraw(&user, &(10 * SCALE + 1)), Err(Ok(VenueError::InsufficientShares.into())));
        assert_eq!(venue.try_deposit(&user, &0), Err(Ok(VenueError::BadAmount.into())));
    }

    #[test]
    fn a_haircut_lowers_the_rate_then_accrual_resumes() {
        let (env, _admin, venue, _mint) = setup();
        venue.haircut(&200);
        assert_eq!(venue.rate(), SCALE * 98 / 100);
        env.ledger().with_mut(|l| l.timestamp += 31_536_000);
        assert_eq!(venue.rate(), SCALE * 98 / 100 * 110 / 100);
    }
}
