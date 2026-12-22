//! The desk against the hub's deployed wasm (`testdata/orrery_hub.wasm`, whose
//! hash is `hub.wasmHash` in deployments.json; `ts/test/desk.test.ts` checks
//! that). Circle's contracts are small stand-ins: the hub's own tests cover
//! CCTP in depth.

use crate::{Card, Desk, DeskClient, Error, Giver, Party, Payout, SpokeAddr, ABOUT_MAX, GIVERS_MAX, NAME_HOOK, NAME_MAX, PLAN_MAX};
use soroban_sdk::address_payload::AddressPayload;
use soroban_sdk::testutils::{Address as _, AuthorizedFunction, EnvTestConfig, Events as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::{contract, contractimpl, contracttype, token, vec, Address, Bytes, BytesN, Env, IntoVal, InvokeError, Map, String, Symbol, TryFromVal, Val, Vec};
use std::string::{String as StdString, ToString};
use std::vec::Vec as StdVec;

const HUB_WASM: &[u8] = include_bytes!("../testdata/orrery_hub.wasm");
const U: i128 = 10_000_000;
const T0: u64 = 1_766_000_000;
const DAY: u64 = 86_400;

// ----------------------------------------------------------------------
// Stand-ins for Circle's contracts
// ----------------------------------------------------------------------

#[contracttype]
#[derive(Clone)]
enum CKey {
    Usdc,
    Burned,
}

/// Mints what a burn message says to its recipient. The attestation is "ok".
#[contract]
struct Transmitter;

#[contractimpl]
impl Transmitter {
    pub fn __constructor(env: Env, usdc: Address) {
        env.storage().instance().set(&CKey::Usdc, &usdc);
    }

    pub fn receive_message(env: Env, caller: Address, message: Bytes, attestation: Bytes) -> bool {
        caller.require_auth();
        assert!(attestation == Bytes::from_slice(&env, b"ok"), "invalid attestation");
        let mut amount = [0u8; 16];
        message.slice(148 + 68 + 16..148 + 100).copy_into_slice(&mut amount);
        let usdc: Address = env.storage().instance().get(&CKey::Usdc).unwrap();
        token::StellarAssetClient::new(&env, &usdc).mint(&caller, &(i128::from_be_bytes(amount) * 10));
        true
    }
}

/// Burns a payout and remembers its domain, recipient and amount.
#[contract]
struct Messenger;

#[contractimpl]
impl Messenger {
    #[allow(clippy::too_many_arguments)]
    pub fn deposit_for_burn_with_hook(
        env: Env,
        caller: Address,
        amount: i128,
        destination_domain: u32,
        mint_recipient: BytesN<32>,
        burn_token: Address,
        destination_caller: BytesN<32>,
        max_fee: i128,
        min_finality_threshold: u32,
        hook_data: Bytes,
    ) {
        caller.require_auth();
        let _ = (destination_caller, max_fee, min_finality_threshold, hook_data);
        token::Client::new(&env, &burn_token).burn_from(&env.current_contract_address(), &caller, &amount);
        env.storage().instance().set(&CKey::Burned, &(destination_domain, mint_recipient, amount));
    }

    pub fn burned(env: Env) -> (u32, BytesN<32>, i128) {
        env.storage().instance().get(&CKey::Burned).unwrap()
    }
}

// ----------------------------------------------------------------------
// Setup
// ----------------------------------------------------------------------

struct Setup {
    env: Env,
    desk: DeskClient<'static>,
    usdc: Address,
    messenger: Address,
    owner: Address,
}

fn setup() -> Setup {
    let env = Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false });
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().with_mut(|l| {
        l.timestamp = T0;
        l.sequence_number = 1_000;
    });
    env.mock_all_auths();
    let usdc = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
    let transmitter = env.register(Transmitter, (usdc.clone(),));
    token::StellarAssetClient::new(&env, &usdc).set_admin(&transmitter);
    let messenger = env.register(Messenger, ());
    let hub = env.deployer().upload_contract_wasm(HUB_WASM);
    let desk = env.register(Desk, (hub, usdc.clone(), transmitter, messenger.clone(), Vec::<(Address, Card)>::new(&env)));
    let owner = Address::generate(&env);
    Setup { desk: DeskClient::new(&env, &desk), env, usdc, messenger, owner }
}

impl Setup {
    fn text(&self, s: &str) -> String {
        String::from_str(&self.env, s)
    }

    fn card(&self, name: &str) -> Card {
        Card { name: self.text(name), about: self.text("Prizes for a weekend of building."), kind: Symbol::new(&self.env, "prizes"), goal: 500 * U }
    }

    fn salt(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }

    fn open(&self) -> Address {
        self.desk.open(&self.owner, &self.salt(1), &self.card("Comet Club"))
    }

    /// Someone with `amount` USDC.
    fn someone(&self, amount: i128) -> Address {
        let a = Address::generate(&self.env);
        token::StellarAssetClient::new(&self.env, &self.usdc).mint(&a, &amount);
        a
    }

    fn balance(&self, a: &Address) -> i128 {
        token::Client::new(&self.env, &self.usdc).balance(a)
    }

    fn fund(&self, treasury: &Address, amount: i128) {
        self.desk.put_in(&self.someone(amount), treasury, &amount, &self.text("Sponsor"));
    }

    fn payout(&self, label: &str, to: &Address, amount: i128, due: u64) -> Payout {
        Payout { label: self.text(label), payee: Party::Stellar(to.clone()), amount, max_fee: 0, due, every: 0, count: 1 }
    }

    /// Calls a function of the hub that the desk does not use.
    fn hub<T: TryFromVal<Env, Val>>(&self, treasury: &Address, f: &str, args: Vec<Val>) -> T {
        self.env.invoke_contract(treasury, &Symbol::new(&self.env, f), args)
    }

    fn state<T: TryFromVal<Env, Val>>(&self, treasury: &Address, name: &str) -> T {
        let state: Map<Symbol, Val> = self.hub(treasury, "state", Vec::new(&self.env));
        field(&self.env, &state, name)
    }

    /// The ids of the hub's open payouts, soonest first.
    fn open_ids(&self, treasury: &Address) -> StdVec<u64> {
        self.state::<Vec<Map<Symbol, Val>>>(treasury, "obligations").iter().map(|o| field(&self.env, &o, "id")).collect()
    }

    /// Only `who` signs, and only this call with these sub-calls.
    fn sign_only(&self, who: &Address, f: &str, args: Vec<Val>, subs: &[MockAuthInvoke]) {
        self.env.mock_auths(&[MockAuth { address: who, invoke: &MockAuthInvoke { contract: &self.desk.address, fn_name: f, args, sub_invokes: subs } }]);
    }

    fn event_names(&self) -> StdVec<StdString> {
        self.env
            .events()
            .all()
            .filter_by_contract(&self.desk.address)
            .events()
            .iter()
            .map(|e| match &e.body {
                soroban_sdk::xdr::ContractEventBody::V0(b) => match &b.topics[0] {
                    soroban_sdk::xdr::ScVal::Symbol(s) => s.0.to_string(),
                    other => std::format!("{other:?}"),
                },
            })
            .collect()
    }
}

fn field<T: TryFromVal<Env, Val>>(env: &Env, map: &Map<Symbol, Val>, name: &str) -> T {
    let v = map.get(Symbol::new(env, name)).unwrap_or_else(|| panic!("no field {name}"));
    T::try_from_val(env, &v).ok().unwrap_or_else(|| panic!("field {name} has another type"))
}

/// The error code a call was refused with, whichever contract refused it.
fn code<T: core::fmt::Debug, E: core::fmt::Debug>(r: Result<Result<T, E>, Result<Error, InvokeError>>) -> u32 {
    match r {
        Err(Ok(e)) => e as u32,
        Err(Err(InvokeError::Contract(c))) => c,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn names(list: &Vec<Giver>) -> StdVec<StdString> {
    list.iter().map(|g| g.name.to_string()).collect()
}

// ----------------------------------------------------------------------
// Opening
// ----------------------------------------------------------------------

#[test]
fn opening_creates_a_treasury_that_belongs_to_the_caller() {
    let s = setup();
    let t = s.open();
    assert_eq!(s.event_names(), ["opened"]);
    assert_eq!(s.state::<Address>(&t, "owner"), s.owner);
    assert_eq!(s.state::<Option<Address>>(&t, "guardian"), None);
    assert_eq!(s.state::<u64>(&t, "notice"), 0);
    assert_eq!(s.state::<Vec<Val>>(&t, "pockets").len(), 1, "only the vault");
    let page = s.desk.page(&t);
    assert_eq!(page.card, s.card("Comet Club"));
    assert_eq!((page.givers.list.len(), page.givers.others, page.labels.len()), (0, 0, 0));
    assert_eq!((s.desk.count(), s.desk.treasuries(&0, &10)), (1, vec![&s.env, t]));
}

#[test]
fn the_new_treasury_runs_the_deployed_hub_and_nothing_else() {
    let s = setup();
    let t = s.open();
    let hub = s.env.crypto().sha256(&Bytes::from_slice(&s.env, HUB_WASM));
    assert_eq!(t.executable(), Some(soroban_sdk::Executable::Wasm(hub.to_bytes())));
}

#[test]
fn opening_needs_the_owners_signature_and_an_address_cannot_be_taken_first() {
    let s = setup();
    let mallory = Address::generate(&s.env);
    // Mallory copies the salt: another owner gives another address.
    let hers = s.desk.open(&mallory, &s.salt(1), &s.card("Copycat"));
    let ours = s.open();
    assert_ne!(hers, ours);
    assert_eq!(s.desk.treasuries(&1, &5), vec![&s.env, ours]);
    // The same owner and salt again: that treasury exists.
    assert!(s.desk.try_open(&s.owner, &s.salt(1), &s.card("Again")).is_err());
    // Mallory cannot open one in the owner's name.
    let args: Vec<Val> = (&s.owner, s.salt(2), s.card("Fake")).into_val(&s.env);
    s.sign_only(&mallory, "open", args, &[]);
    assert!(s.desk.try_open(&s.owner, &s.salt(2), &s.card("Fake")).is_err());
}

#[test]
fn a_card_needs_a_short_name_and_a_goal_of_zero_or_more() {
    let s = setup();
    let open = |card: &Card| code(s.desk.try_open(&s.owner, &s.salt(9), card));
    assert_eq!(open(&Card { name: s.text(""), ..s.card("x") }), Error::BadCard as u32);
    assert_eq!(open(&Card { goal: -1, ..s.card("x") }), Error::BadCard as u32);
    assert_eq!(open(&s.card(&"x".repeat(NAME_MAX as usize + 1))), Error::BadText as u32);
    assert_eq!(open(&Card { about: s.text(&"x".repeat(ABOUT_MAX as usize + 1)), ..s.card("x") }), Error::BadText as u32);
    s.desk.open(&s.owner, &s.salt(9), &Card { about: s.text(&"x".repeat(ABOUT_MAX as usize)), ..s.card(&"x".repeat(NAME_MAX as usize)) });
}

#[test]
fn only_the_present_owner_rewrites_the_card_and_the_labels() {
    let s = setup();
    let t = s.open();
    let heir = Address::generate(&s.env);
    let mallory = Address::generate(&s.env);
    let card = s.card("Comet Club 2027");
    let args: Vec<Val> = (&t, card.clone()).into_val(&s.env);
    s.sign_only(&mallory, "describe", args.clone(), &[]);
    assert!(s.desk.try_describe(&t, &card).is_err());
    s.sign_only(&s.owner, "describe", args.clone(), &[]);
    s.desk.describe(&t, &card);
    assert_eq!(s.desk.page(&t).card, card);

    // The hub gets a new owner; the desk follows the hub.
    s.env.mock_all_auths();
    s.hub::<()>(&t, "transfer_ownership", (heir.clone(),).into_val(&s.env));
    s.sign_only(&s.owner, "describe", args.clone(), &[]);
    assert!(s.desk.try_describe(&t, &card).is_err(), "the old owner");
    s.sign_only(&heir, "label", (&t, 1u64, s.text("Rent")).into_val(&s.env), &[]);
    s.desk.label(&t, &1, &s.text("Rent"));
    assert_eq!(s.desk.labels(&t, &vec![&s.env, 1, 2]), vec![&s.env, s.text("Rent"), s.text("")]);
    s.sign_only(&mallory, "label", (&t, 1u64, s.text("Mine")).into_val(&s.env), &[]);
    assert!(s.desk.try_label(&t, &1, &s.text("Mine")).is_err());
}

#[test]
fn treasuries_named_at_deployment_are_served_too() {
    let s = setup();
    let t = s.open();
    let hub: BytesN<32> = s.env.deployer().upload_contract_wasm(HUB_WASM);
    let known = vec![&s.env, (t.clone(), s.card("From before"))];
    let other = s.env.register(Desk, (hub, s.usdc.clone(), s.messenger.clone(), s.messenger.clone(), known));
    let desk = DeskClient::new(&s.env, &other);
    assert_eq!(desk.page(&t).card, s.card("From before"));
    assert_eq!(desk.count(), 1);
}

// ----------------------------------------------------------------------
// Putting money in
// ----------------------------------------------------------------------

#[test]
fn a_contribution_goes_straight_to_the_treasury_and_keeps_its_name() {
    let s = setup();
    let t = s.open();
    let dinda = s.someone(80 * U);
    // The giver signs one call and the one transfer inside it.
    let amount = 50 * U;
    let transfer = MockAuthInvoke { contract: &s.usdc, fn_name: "transfer", args: (&dinda, &t, amount).into_val(&s.env), sub_invokes: &[] };
    s.sign_only(&dinda, "put_in", (&dinda, &t, amount, s.text("Dinda")).into_val(&s.env), &[transfer]);
    s.desk.put_in(&dinda, &t, &amount, &s.text("Dinda"));
    assert_eq!(s.event_names(), ["put_in"]);
    assert_eq!((s.balance(&t), s.balance(&dinda), s.balance(&s.desk.address)), (50 * U, 30 * U, 0));

    s.env.mock_all_auths();
    s.env.ledger().set_timestamp(T0 + DAY);
    // Without a name the first one stays; with one, it changes.
    s.desk.put_in(&dinda, &t, &(10 * U), &s.text(""));
    let giver = |name: &str, total| Giver { who: Party::Stellar(dinda.clone()), name: s.text(name), total, at: T0 + DAY };
    assert_eq!(s.desk.page(&t).givers.list, vec![&s.env, giver("Dinda", 60 * U)]);
    s.desk.put_in(&dinda, &t, &(5 * U), &s.text("Dinda R."));
    assert_eq!(s.desk.page(&t).givers.list, vec![&s.env, giver("Dinda R.", 65 * U)]);
}

#[test]
fn a_contribution_is_refused_when_it_would_go_astray() {
    let s = setup();
    let t = s.open();
    let dinda = s.someone(10 * U);
    let stranger = Address::generate(&s.env);
    assert_eq!(code(s.desk.try_put_in(&dinda, &stranger, &U, &s.text(""))), Error::UnknownTreasury as u32);
    assert_eq!(code(s.desk.try_put_in(&dinda, &t, &0, &s.text(""))), Error::BadAmount as u32);
    assert_eq!(code(s.desk.try_put_in(&dinda, &t, &-U, &s.text(""))), Error::BadAmount as u32);
    assert_eq!(code(s.desk.try_put_in(&dinda, &t, &U, &s.text(&"x".repeat(49)))), Error::BadText as u32);
    assert_eq!(code(s.desk.try_put_in(&dinda, &t, &U, &String::from_bytes(&s.env, b"D\xffnda"))), Error::BadText as u32);
    // More than they have: the USDC contract refuses, and nothing is written down.
    assert_eq!(code(s.desk.try_put_in(&dinda, &t, &(11 * U), &s.text(""))), 10);
    assert_eq!(s.desk.page(&t).givers.list.len(), 0);
    // Someone else cannot spend it.
    s.sign_only(&stranger, "put_in", (&dinda, &t, U, s.text("")).into_val(&s.env), &[]);
    assert!(s.desk.try_put_in(&dinda, &t, &U, &s.text("")).is_err());
}

#[test]
fn the_owner_can_blank_a_name_but_not_a_gift() {
    let s = setup();
    let t = s.open();
    let rude = s.someone(3 * U);
    s.desk.put_in(&rude, &t, &(3 * U), &s.text("something rude"));
    let who = Party::Stellar(rude.clone());
    s.sign_only(&rude, "unname", (&t, who.clone()).into_val(&s.env), &[]);
    assert!(s.desk.try_unname(&t, &who).is_err());
    s.sign_only(&s.owner, "unname", (&t, who.clone()).into_val(&s.env), &[]);
    s.desk.unname(&t, &who);
    assert_eq!(s.desk.page(&t).givers.list, vec![&s.env, Giver { who, name: s.text(""), total: 3 * U, at: T0 }]);
}

#[test]
fn the_list_keeps_the_largest_givers_and_the_books_balance() {
    let s = setup();
    let t = s.open();
    // 64 givers of 10 to 73 USDC, in a scrambled order.
    for i in 0..GIVERS_MAX as i128 {
        let amount = (10 + (i * 29) % 64) * U;
        s.desk.put_in(&s.someone(amount), &t, &amount, &s.text("real"));
    }
    // Two hundred specks change nothing on the list: they are smaller than everyone.
    let speck = s.someone(200);
    for _ in 0..3 {
        s.desk.put_in(&speck, &t, &1, &s.text("speck"));
    }
    let g = s.desk.page(&t).givers;
    assert_eq!((g.list.len(), g.others), (GIVERS_MAX, 3));
    assert!(names(&g.list).iter().all(|n| n == "real"));

    // A larger newcomer takes the place of the smallest, who joins `others`.
    let big = s.someone(100 * U);
    s.desk.put_in(&big, &t, &(100 * U), &s.text("big"));
    let g = s.desk.page(&t).givers;
    assert_eq!((g.list.len(), g.others), (GIVERS_MAX, 3 + 10 * U));
    assert_eq!(names(&g.list)[0], "big");
    let totals: StdVec<i128> = g.list.iter().map(|x| x.total).collect();
    assert!(totals.windows(2).all(|w| w[0] >= w[1]), "largest first");
    // Nothing is lost: the list and the rest add up to what the treasury holds.
    assert_eq!(totals.iter().sum::<i128>() + g.others, s.balance(&t));
}

/// Five hundred contributions from ninety people, against a plain model.
#[test]
fn the_list_agrees_with_a_model_on_random_contributions() {
    let s = setup();
    let t = s.open();
    let people: StdVec<Address> = (0..90).map(|_| s.someone(1_000_000 * U)).collect();
    let mut model: StdVec<(Address, i128)> = StdVec::new();
    let mut others = 0i128;
    let mut seed = 7u64;
    let mut next = |n: u64| {
        seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
        (seed >> 33) % n
    };
    for _ in 0..500 {
        let who = &people[next(90) as usize];
        let amount = (next(5_000) as i128 + 1) * [1, U / 100, U][next(3) as usize];
        s.desk.put_in(who, &t, &amount, &s.text(""));
        let before = model.iter().position(|(a, _)| a == who).map_or(0, |i| model.remove(i).1);
        let total = before + amount;
        let at = model.iter().position(|(_, x)| *x < total).unwrap_or(model.len());
        model.insert(at, (who.clone(), total));
        if model.len() > GIVERS_MAX as usize {
            others += model.pop().unwrap().1;
        }
    }
    let g = s.desk.page(&t).givers;
    let list: StdVec<(Address, i128)> = g.list.iter().map(|x| match x.who { Party::Stellar(a) => (a, x.total), _ => panic!() }).collect();
    assert_eq!((list, g.others), (model, others));
    assert!(g.others > 0, "the list overflowed, or this shows nothing");
    assert_eq!(g.list.iter().map(|x| x.total).sum::<i128>() + g.others, s.balance(&t));
}

/// A CCTP V2 burn message with only the fields the hub and the desk read.
fn burn(s: &Setup, domain: u32, burner: [u8; 32], to: &Address, amount6: i128, hook: &[u8]) -> Bytes {
    let env = &s.env;
    let hub: BytesN<32> = env.invoke_contract(to, &Symbol::new(env, "cctp_address"), Vec::new(env));
    let Some(AddressPayload::ContractIdHash(minter)) = s.messenger.to_payload() else { panic!() };
    let mut m = [0u8; 376];
    m[..4].copy_from_slice(&1u32.to_be_bytes());
    m[4..8].copy_from_slice(&domain.to_be_bytes());
    m[8..12].copy_from_slice(&27u32.to_be_bytes());
    m[76..108].copy_from_slice(&minter.to_array());
    m[148 + 36..148 + 68].copy_from_slice(&hub.to_array());
    m[148 + 84..148 + 100].copy_from_slice(&amount6.to_be_bytes());
    m[148 + 100..148 + 132].copy_from_slice(&burner);
    let mut out = Bytes::from_array(env, &m);
    out.append(&Bytes::from_slice(env, hook));
    out
}

#[test]
fn a_burn_on_another_chain_is_settled_in_the_name_it_carries() {
    let s = setup();
    let t = s.open();
    let ok = Bytes::from_slice(&s.env, b"ok");
    let hook = [&NAME_HOOK[..], b"Nebula Labs"].concat();
    let m = burn(&s, 6, [7; 32], &t, 25_000_000, &hook);
    assert_eq!(s.desk.settle(&t, &m, &ok), 25 * U);
    assert_eq!(s.balance(&t), 25 * U);
    let who = |b: u8| Party::Cctp(SpokeAddr { domain: 6, address: BytesN::from_array(&s.env, &[b; 32]) });
    let g = s.desk.page(&t).givers.list;
    assert_eq!(g, vec![&s.env, Giver { who: who(7), name: s.text("Nebula Labs"), total: 25 * U, at: T0 }]);

    // Other hook data, or none, is no name. A name is cut, not refused, where it
    // gets too long (whole characters only) or stops being text.
    let named = |name: &[u8]| [&NAME_HOOK[..], name].concat();
    let long = "é".repeat(40);
    for (burner, hook) in [(1u8, StdVec::new()), (2, named(b"")), (3, b"cctp-forward".to_vec()), (4, named(long.as_bytes())), (5, named(b"x")), (6, named(b"Io\xff\xfe"))] {
        s.desk.settle(&t, &burn(&s, 6, [burner; 32], &t, 1_000_000, &hook), &ok);
    }
    let found: StdVec<StdString> = names(&s.desk.page(&t).givers.list);
    assert_eq!(found, ["Nebula Labs", "", "", "", &"é".repeat(24), "x", "Io"]);
    let odd = named(["x", &long].concat().as_bytes());
    s.desk.settle(&t, &burn(&s, 6, [8; 32], &t, 1_000_000, &odd), &ok);
    assert_eq!(names(&s.desk.page(&t).givers.list)[7], ["x", &"é".repeat(23)].concat());

    // The hub decides: a burn to another treasury, or without Circle's word, is refused.
    let elsewhere = s.desk.open(&s.owner, &s.salt(2), &s.card("Elsewhere"));
    assert_eq!(code(s.desk.try_settle(&elsewhere, &m, &ok)), 205);
    assert!(s.desk.try_settle(&t, &m, &Bytes::from_slice(&s.env, b"no")).is_err());
    assert_eq!(code(s.desk.try_settle(&t, &m.slice(..300), &ok)), Error::BadMessage as u32);
}

#[test]
fn a_treasurys_own_money_coming_home_is_not_a_gift() {
    let s = setup();
    let t = s.open();
    // The owner adds a pocket on chain 26, at address 0x09…09.
    let env = &s.env;
    let address = BytesN::from_array(env, &[9; 32]);
    let band = Map::from_array(env, [
        (Symbol::new(env, "lo"), 0i128.into_val(env)),
        (Symbol::new(env, "hi"), (-1i128).into_val(env)),
        (Symbol::new(env, "floor"), 0i128.into_val(env)),
        (Symbol::new(env, "weight_bps"), 10_000i128.into_val(env)),
        (Symbol::new(env, "lead_secs"), 0u64.into_val(env)),
        (Symbol::new(env, "sla_secs"), 300u64.into_val(env)),
    ]) as Map<Symbol, Val>;
    let route = Map::from_array(env, [
        (Symbol::new(env, "max_fee_out"), 0i128.into_val(env)),
        (Symbol::new(env, "max_fee_home"), 0i128.into_val(env)),
        (Symbol::new(env, "cap"), (100 * U).into_val(env)),
    ]) as Map<Symbol, Val>;
    s.hub::<u32>(&t, "register_spoke", (Symbol::new(env, "arc"), 26u32, address, band, route).into_val(env));

    let ok = Bytes::from_slice(env, b"ok");
    let hook = [&NAME_HOOK[..], b"Not a sponsor"].concat();
    // A burn from the pocket itself is settled by the hub, and not written down.
    assert_eq!(s.desk.settle(&t, &burn(&s, 26, [9; 32], &t, 4_000_000, &hook), &ok), 4 * U);
    assert_eq!((s.balance(&t), s.desk.page(&t).givers.list.len()), (4 * U, 0));
    // The same address on another chain is somebody else.
    s.desk.settle(&t, &burn(&s, 6, [9; 32], &t, 1_000_000, b""), &ok);
    assert_eq!(s.desk.page(&t).givers.list.len(), 1);
}

// ----------------------------------------------------------------------
// Planning payouts
// ----------------------------------------------------------------------

#[test]
fn one_signature_approves_a_list_of_payouts() {
    let s = setup();
    let t = s.open();
    let (a, b, c) = (s.someone(0), s.someone(0), s.someone(0));
    let plan = vec![
        &s.env,
        s.payout("1st prize, Team Nova", &a, 150 * U, T0 + 2 * DAY),
        s.payout("2nd prize, Team Io", &b, 75 * U, T0 + 2 * DAY),
        s.payout("Venue", &c, 40 * U, T0 + DAY),
    ];
    let ids = s.desk.plan(&t, &plan);

    // One authorization, from the owner, with the hub's three approvals inside it.
    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    let (who, call) = &auths[0];
    assert_eq!(who, &s.owner);
    let AuthorizedFunction::Contract((contract, f, _)) = &call.function else { panic!() };
    assert_eq!((contract, f), (&s.desk.address, &Symbol::new(&s.env, "plan")));
    assert_eq!(call.sub_invocations.len(), 3);

    assert_eq!(ids, vec![&s.env, 1, 2, 3]);
    assert_eq!(s.open_ids(&t), [3, 1, 2], "soonest first");
    let page = s.desk.page(&t);
    assert_eq!(page.labels.get(1), Some(s.text("1st prize, Team Nova")));
    assert_eq!(page.labels.get(3), Some(s.text("Venue")));
    // D is what the treasury lacks for the next 30 days, in weighted stroops.
    assert_eq!(field::<i128>(&s.env, &page.state, "d"), 265 * U * 10_000);
    s.fund(&t, 265 * U);
    assert_eq!(s.state::<i128>(&t, "d"), 0);
}

#[test]
fn nobody_else_can_plan_and_a_refused_line_refuses_the_list() {
    let s = setup();
    let t = s.open();
    let mallory = s.someone(0);
    let one = vec![&s.env, s.payout("Mine", &mallory, U, T0 + DAY)];
    s.sign_only(&mallory, "plan", (&t, one.clone()).into_val(&s.env), &[]);
    assert!(s.desk.try_plan(&t, &one).is_err());
    // The owner's signature on the desk's call alone is not enough: the hub wants
    // it on the approval inside.
    s.sign_only(&s.owner, "plan", (&t, one.clone()).into_val(&s.env), &[]);
    assert!(s.desk.try_plan(&t, &one).is_err());
    s.env.mock_all_auths();
    // The second line pays nothing: the hub refuses it (405), and the first goes with it.
    let plan = vec![&s.env, s.payout("Fine", &mallory, U, T0 + DAY), s.payout("Zero", &mallory, 0, T0 + DAY)];
    assert_eq!(code(s.desk.try_plan(&t, &plan)), 405);
    assert!(s.open_ids(&t).is_empty());
    // A past due time is refused as on the hub (109), and an unknown treasury by the desk.
    assert_eq!(code(s.desk.try_plan(&t, &vec![&s.env, s.payout("Late", &mallory, U, T0 - 1)])), 109);
    assert_eq!(code(s.desk.try_plan(&mallory, &one)), Error::UnknownTreasury as u32);
}

#[test]
fn a_plan_holds_one_to_sixteen_payouts() {
    let s = setup();
    let t = s.open();
    let a = s.someone(0);
    let plan = |n: u32| {
        let mut v = Vec::new(&s.env);
        for _ in 0..n {
            v.push_back(s.payout("", &a, U, T0 + DAY));
        }
        v
    };
    assert_eq!(code(s.desk.try_plan(&t, &plan(0))), Error::BadPlan as u32);
    assert_eq!(code(s.desk.try_plan(&t, &plan(PLAN_MAX + 1))), Error::BadPlan as u32);
    let never = Payout { count: 0, ..s.payout("", &a, U, T0 + DAY) };
    assert_eq!(code(s.desk.try_plan(&t, &vec![&s.env, never])), Error::BadPlan as u32);
    let ids = Vec::from_iter(&s.env, 0..PLAN_MAX as u64 + 1);
    assert_eq!(code(s.desk.try_pay(&t, &ids)), Error::BadPlan as u32);
    s.desk.plan(&t, &plan(PLAN_MAX));
    s.desk.plan(&t, &plan(PLAN_MAX));
    assert_eq!(s.open_ids(&t).len(), 32);
    // A hub holds 32 open payouts.
    assert_eq!(code(s.desk.try_plan(&t, &plan(1))), 404);
}

#[test]
fn a_payout_for_now_is_paid_in_the_same_call() {
    let s = setup();
    let t = s.open();
    let dinda = s.someone(0);
    let now = vec![&s.env, s.payout("Taxi, Dinda", &dinda, 12 * U, 0)];
    // Nothing to pay with yet: the hub refuses (412) and nothing stays planned.
    assert_eq!(code(s.desk.try_plan(&t, &now)), 412);
    assert!(s.open_ids(&t).is_empty());
    s.fund(&t, 20 * U);
    // The owner signs before knowing which second the ledger will close at.
    let sub = MockAuthInvoke { contract: &t, fn_name: "approve_obligation", args: (Party::Stellar(dinda.clone()), 12 * U, 0i128, 0u64).into_val(&s.env), sub_invokes: &[] };
    s.sign_only(&s.owner, "plan", (&t, now.clone()).into_val(&s.env), &[sub]);
    let ids = s.desk.plan(&t, &now);
    s.env.mock_all_auths();
    assert_eq!((s.balance(&dinda), s.balance(&t)), (12 * U, 8 * U));
    assert!(s.open_ids(&t).is_empty());
    // The label outlives the payout, for the history; the page lists open ones only.
    assert_eq!(s.desk.labels(&t, &ids), vec![&s.env, s.text("Taxi, Dinda")]);
    assert_eq!(s.desk.page(&t).labels.len(), 0);

    // A treasury with a notice pays as soon as that is over, and not before.
    s.hub::<()>(&t, "set_guardian", (None::<Address>, 600u64, 0u64).into_val(&s.env));
    s.fund(&t, 20 * U);
    let ids = s.desk.plan(&t, &now);
    let open: Vec<Map<Symbol, Val>> = s.state(&t, "obligations");
    assert_eq!(field::<u64>(&s.env, &open.get_unchecked(0), "due"), T0 + 600);
    assert_eq!(s.desk.pay(&t, &ids).len(), 0);
    s.env.ledger().set_timestamp(T0 + 600);
    assert_eq!(s.desk.pay(&t, &ids), ids);
    assert_eq!(s.balance(&dinda), 24 * U);
}

#[test]
fn anyone_sends_what_is_due_and_one_stuck_payout_holds_up_nobody() {
    let s = setup();
    let t = s.open();
    let (a, b) = (s.someone(0), s.someone(0));
    s.fund(&t, 100 * U);
    let due = T0 + DAY;
    // The third asks for more than the treasury holds, the fourth is not due yet.
    let plan = vec![&s.env, s.payout("a", &a, 30 * U, due), s.payout("b", &b, 20 * U, due), s.payout("too much", &a, 900 * U, due), s.payout("later", &b, U, due + 1)];
    let ids = s.desk.plan(&t, &plan);
    s.env.ledger().set_timestamp(due);
    s.env.set_auths(&[]); // no signature at all
    assert_eq!(s.desk.pay(&t, &ids), vec![&s.env, 1, 2]);
    assert_eq!((s.balance(&a), s.balance(&b), s.balance(&t)), (30 * U, 20 * U, 50 * U));
    assert_eq!(s.open_ids(&t), [3, 4], "the others wait");
    // Again, or an id that never was: nothing is paid twice.
    assert_eq!(s.desk.pay(&t, &vec![&s.env, 1, 2, 99]).len(), 0);
    assert_eq!(code(s.desk.try_pay(&a, &ids)), Error::UnknownTreasury as u32);
}

#[test]
fn a_standing_order_and_a_payee_on_another_chain_pass_through_unchanged() {
    let s = setup();
    let t = s.open();
    s.fund(&t, 100 * U);
    let payee = Party::Cctp(SpokeAddr { domain: 6, address: BytesN::from_array(&s.env, &[0xab; 32]) });
    let monthly = Payout { label: s.text("Stipend, Raka"), payee: payee.clone(), amount: 10 * U, max_fee: 1_000_000, due: T0 + DAY, every: 30 * DAY, count: 3 };
    let ids = s.desk.plan(&t, &vec![&s.env, monthly.clone()]);
    let open: Vec<Map<Symbol, Val>> = s.state(&t, "obligations");
    let o = open.get_unchecked(0);
    assert_eq!(field::<Party>(&s.env, &o, "payee"), payee);
    assert_eq!((field::<u64>(&s.env, &o, "every"), field::<u32>(&s.env, &o, "left")), (30 * DAY, 3));

    // Anyone pays an instalment once it is due; Circle burns amount + fee for the payee's chain.
    s.env.ledger().set_timestamp(T0 + DAY);
    s.hub::<()>(&t, "execute_obligation", (1u64,).into_val(&s.env));
    let burned: (u32, BytesN<32>, i128) = s.env.invoke_contract(&s.messenger, &Symbol::new(&s.env, "burned"), Vec::new(&s.env));
    assert_eq!(burned, (6, BytesN::from_array(&s.env, &[0xab; 32]), 10 * U + 1_000_000));
    // The order goes on, and so does its label.
    assert_eq!(s.desk.page(&t).labels.get(ids.get_unchecked(0)), Some(s.text("Stipend, Raka")));
    // An empty label removes one, also when a plan brings it.
    s.desk.label(&t, &1, &s.text(""));
    assert_eq!(s.desk.page(&t).labels.len(), 0);
    s.desk.label(&t, &2, &s.text("Left over"));
    s.desk.plan(&t, &vec![&s.env, Payout { label: s.text(""), ..monthly }]);
    assert_eq!(s.desk.labels(&t, &vec![&s.env, 2]), vec![&s.env, s.text("")]);
}
