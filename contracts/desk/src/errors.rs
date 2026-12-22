//! The desk's own refusals, numbered after the hub's (1xx to 5xx). A call that
//! a hub or the USDC contract refuses fails with that contract's code.

use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// This desk did not open that treasury.
    UnknownTreasury = 601,
    /// A name or a label is longer than 48 bytes, what the money is for longer than 160, or one is not UTF-8.
    BadText = 602,
    /// A treasury needs a name, and a goal of zero or more.
    BadCard = 603,
    /// A contribution must be more than zero.
    BadAmount = 604,
    /// A plan holds 1 to 16 payouts, each paid at least once; 16 at most are sent at a time.
    BadPlan = 605,
    /// Not a CCTP burn message.
    BadMessage = 606,
}
