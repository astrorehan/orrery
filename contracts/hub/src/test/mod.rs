//! Tests of the hub.
//!
//! - `codec`: CCTP and Orrery message layouts, checked against real testnet messages.
//! - `laws_props`: property tests of the pure laws and the ledger rules.
//! - `hub_unit`: one scenario per rule and one test per error code.
//! - `world_props`: P1-P5 and the ledger invariants on random multi-chain runs.
//! - `venue_unit`: the venue pocket against the testnet mock venue.
//! - `guard_unit`: hub v3: the guardian and its notice, standing orders, checkpoints, venues that do not deliver;
//!   hub v4: timed key recovery.
//! - `keys_props`: hub v4: random runs of key changes against a model of the rules.
//! - `mock`: a stand-in for Circle CCTP on Stellar; `world`: the simulated chains.

mod codec;
mod guard_unit;
mod hub_unit;
mod keys_props;
mod laws_props;
mod mock;
mod venue_unit;
mod world;
mod world_props;
