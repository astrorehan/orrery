//! Every rejection names the law that made it.
//!
//! Codes are grouped by law so a failed attempt reads as an explanation:
//! 1xx Perimeter, 2xx Conservation, 3xx Convergence, 4xx Capacity (including
//! the timing rule), 5xx Mandate (owner parameters that would weaken a law).

use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    // --- 1xx Perimeter: money only moves between the treasury's own pockets.
    /// The pocket is not in the registry. Destinations never come from the caller.
    UnknownPocket = 101,
    /// A move needs two different pockets.
    SamePocket = 102,
    /// The registry is full (bounded so every check stays bounded).
    TooManyPockets = 103,
    /// A pocket with this name, or this chain address, already exists.
    DuplicatePocket = 104,
    /// No approved obligation with this id. Leaving the perimeter needs one.
    UnknownObligation = 105,
    /// The obligation is not due yet.
    NotDue = 106,
    /// The payee cannot be paid on the route given (domain, decimals).
    BadPayee = 107,
    /// A venue moves money only to and from the vault.
    VenueRoute = 108,
    /// A payout must be approved at least the guardian's notice ahead of its due time.
    NoticeTooShort = 109,
    /// There is no guardian to veto, or to remove.
    NoGuardian = 110,
    /// No key change of this kind is waiting.
    NoProposal = 111,
    /// A key change asked for by one key alone waits out the recovery delay.
    TooEarly = 112,

    // --- 2xx Conservation: every unit is at rest or in flight with a deadline.
    /// A CCTP message from a domain/sender that is not a registered spoke.
    UnknownSender = 201,
    /// A CCTP message the hub cannot parse (length, version, kind).
    BadMessage = 202,
    /// No open flight with this id.
    UnknownFlight = 203,
    /// The flight is still within its deadline: the breaker stays closed.
    NotOverdue = 204,
    /// The burn does not mint to this hub.
    WrongRecipient = 205,
    /// A venue paid out less than it was asked for, or credited less than it took.
    VenueShort = 206,

    // --- 3xx Convergence: every move must strictly reduce the distance D.
    /// D would not drop by at least max(epsilon, kappa * fee).
    NoImprovement = 301,

    // --- 4xx Capacity: limits that keep every move payable and on time.
    /// The amount credited to the destination is below `min_move`.
    BelowMinMove = 401,
    /// The source would fall below its floor.
    BelowFloor = 402,
    /// The worst-case fee is above what is left of today's fee budget.
    FeeOverBudget = 403,
    /// Too many open obligations (bounded so every check stays bounded).
    TooManyObligations = 404,
    /// Zero, negative or otherwise invalid amount.
    BadAmount = 405,
    /// A good move, but part of the money is still in flight: retry once it lands.
    NotLanded = 406,
    /// The destination has a payout ahead and this route would arrive after it.
    TooSlow = 407,
    /// A rail on this route is quarantined by the circuit breaker.
    Quarantined = 408,
    /// The route's in-flight cap would be exceeded.
    RouteCapExceeded = 409,
    /// Too many transfers in flight (bounded so every check stays bounded).
    TooManyFlights = 410,
    /// The owner froze permissionless moves.
    Frozen = 411,
    /// Not enough landed money in the vault to pay this obligation yet.
    Unfunded = 412,
    /// A report was requested for this spoke too recently.
    RateLimited = 413,
    /// The venue's share rate fell below its high-water mark (a loss, or a
    /// venue that does not answer): it takes no new money until the owner looks.
    VenueImpaired = 414,

    // --- 5xx Mandate: parameters that would weaken a law are refused.
    /// 2 * omega_max * (1/kappa + tip_rate) must be <= 1, or donations could farm fees and tips.
    DonationRule = 501,
    /// The vault's lead time must exceed the slowest rail's SLA, or a payout could be unfundable.
    LeadTooShort = 502,
    /// A band is malformed (negative values, hi below lo, weight out of range, SLA rules).
    BadBand = 503,
    /// Global parameters are malformed.
    BadParams = 504,
    /// Route fees or caps are malformed (fees must be whole CCTP units).
    BadRoute = 505,
    /// A standing order's schedule is malformed (2 to 10,000 instalments, 60 s to 30 days apart).
    BadSchedule = 506,
}

impl Error {
    /// The law a code belongs to, for events and explanations.
    pub fn law(self) -> u32 {
        (self as u32) / 100
    }
}
