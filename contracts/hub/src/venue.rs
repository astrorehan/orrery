//! What the hub expects from a yield venue. On mainnet this is an adapter
//! over a lending market (Blend, DeFindex); on testnet it is a labeled mock
//! (`contracts/venue-mock`). The owner approves each venue, so the interface
//! is trusted to report its own value; the breaker covers it losing value.

use soroban_sdk::{contractclient, Address, Env};

#[allow(dead_code)]
#[contractclient(name = "VenueClient")]
pub trait Venue {
    /// Take `amount` USDC from `from`, who authorizes the transfer, and credit shares.
    fn deposit(env: Env, from: Address, amount: i128);
    /// Pay `amount` USDC to `to`, who authorizes, burning the shares it is worth.
    fn withdraw(env: Env, to: Address, amount: i128);
    /// What `owner`'s shares are worth now, in USDC.
    fn balance(env: Env, owner: Address) -> i128;
    /// USDC per share, scaled by 10^7. It rises with interest and falls only with a loss.
    fn rate(env: Env) -> i128;
}
