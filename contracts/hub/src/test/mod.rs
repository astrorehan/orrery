//! Tests of the hub.
//!
//! - `codec`: CCTP and Orrery message layouts, checked against real testnet messages.
//! - `laws_props`: property tests of the pure laws and the ledger rules.
//! - `hub_unit`: one scenario per rule and one test per error code.
//! - `world_props`: P1-P5 and the ledger invariants on random multi-chain runs.
//! - `venue_unit`: the venue pocket against the testnet mock venue.
//! - `mock`: a stand-in for Circle CCTP on Stellar; `world`: the simulated chains.

mod codec;
mod hub_unit;
mod laws_props;
mod mock;
mod venue_unit;
mod world;
mod world_props;
