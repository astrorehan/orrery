//! A stand-in for Circle CCTP V2 on Stellar, faithful in the parts the hub
//! relies on:
//! - messages carry the real V2 header and burn body layout;
//! - `receive_message` requires an attestation ("Circle's signature"), uses
//!   each nonce once, and enforces `destination_caller`;
//! - burns pull the caller's USDC through an allowance;
//! - a burn is a message to the token minter from one of its counterparts, and
//!   mints `amount - fee_executed` to the mint recipient;
//! - any other message calls its recipient's `handle_recv_finalized_message`,
//!   whatever its body says.

use soroban_sdk::address_payload::AddressPayload;
use soroban_sdk::{
    contract, contractimpl, contracttype, token, Address, Bytes, BytesN, Env, IntoVal, Symbol, Val, Vec,
};

/// TokenMessenger of every simulated EVM chain (sender of burn messages).
pub const REMOTE_MESSENGER: [u8; 32] = [0xee; 32];
pub const STELLAR: u32 = 27;

#[contracttype]
#[derive(Clone)]
enum MKey {
    Usdc,
    Messenger,
    Nonce,
    Outbox,
    Attested(BytesN<32>),
    Used(BytesN<32>),
}

pub fn payload(a: &Address) -> BytesN<32> {
    match a.to_payload() {
        Some(AddressPayload::ContractIdHash(b)) => b,
        Some(AddressPayload::AccountIdPublicKeyEd25519(b)) => b,
        None => panic!("unsupported address"),
    }
}

pub fn contract_at(env: &Env, b: &BytesN<32>) -> Address {
    Address::from_payload(env, AddressPayload::ContractIdHash(b.clone()))
}

pub fn u256(env: &Env, v: i128) -> Bytes {
    let mut b = Bytes::from_array(env, &[0u8; 16]);
    b.extend_from_array(&(v as u128).to_be_bytes());
    b
}

fn nonce32(env: &Env, domain: u32, n: u64) -> BytesN<32> {
    let mut a = [0u8; 32];
    a[..4].copy_from_slice(&domain.to_be_bytes());
    a[24..].copy_from_slice(&n.to_be_bytes());
    BytesN::from_array(env, &a)
}

/// A CCTP V2 header (148 bytes) followed by `body`.
#[allow(clippy::too_many_arguments)]
pub fn message(
    env: &Env,
    source: u32,
    dest: u32,
    nonce: &BytesN<32>,
    sender: &BytesN<32>,
    recipient: &BytesN<32>,
    dest_caller: &BytesN<32>,
    finality: u32,
    body: &Bytes,
) -> Bytes {
    let mut m = Bytes::new(env);
    m.extend_from_array(&1u32.to_be_bytes());
    m.extend_from_array(&source.to_be_bytes());
    m.extend_from_array(&dest.to_be_bytes());
    m.append(&Bytes::from(nonce.clone()));
    m.append(&Bytes::from(sender.clone()));
    m.append(&Bytes::from(recipient.clone()));
    m.append(&Bytes::from(dest_caller.clone()));
    m.extend_from_array(&2000u32.to_be_bytes());
    m.extend_from_array(&finality.to_be_bytes());
    m.append(body);
    m
}

/// A CCTP V2 burn message body (228 bytes + hook).
#[allow(clippy::too_many_arguments)]
pub fn burn_body(
    env: &Env,
    burn_token: &BytesN<32>,
    mint_recipient: &BytesN<32>,
    amount6: i128,
    message_sender: &BytesN<32>,
    max_fee6: i128,
    fee_executed6: i128,
    hook: &Bytes,
) -> Bytes {
    let mut b = Bytes::new(env);
    b.extend_from_array(&1u32.to_be_bytes());
    b.append(&Bytes::from(burn_token.clone()));
    b.append(&Bytes::from(mint_recipient.clone()));
    b.append(&u256(env, amount6));
    b.append(&Bytes::from(message_sender.clone()));
    b.append(&u256(env, max_fee6));
    b.append(&u256(env, fee_executed6));
    b.append(&u256(env, 0));
    b.append(hook);
    b
}

#[contract]
pub struct MockTransmitter;

#[contractimpl]
impl MockTransmitter {
    pub fn init(env: Env, usdc: Address, messenger: Address) {
        env.storage().instance().set(&MKey::Usdc, &usdc);
        env.storage().instance().set(&MKey::Messenger, &messenger);
        env.storage().instance().set(&MKey::Nonce, &0u64);
        env.storage().instance().set(&MKey::Outbox, &Vec::<Bytes>::new(&env));
    }

    pub fn send_message(
        env: Env,
        caller: Address,
        destination_domain: u32,
        recipient: BytesN<32>,
        destination_caller: BytesN<32>,
        min_finality_threshold: u32,
        message_body: Bytes,
    ) {
        caller.require_auth();
        let _ = min_finality_threshold;
        let n: u64 = env.storage().instance().get(&MKey::Nonce).unwrap();
        env.storage().instance().set(&MKey::Nonce, &(n + 1));
        let m = message(
            &env,
            STELLAR,
            destination_domain,
            &nonce32(&env, STELLAR, n),
            &payload(&caller),
            &recipient,
            &destination_caller,
            0,
            &message_body,
        );
        let mut out: Vec<Bytes> = env.storage().instance().get(&MKey::Outbox).unwrap();
        out.push_back(m);
        env.storage().instance().set(&MKey::Outbox, &out);
    }

    pub fn receive_message(env: Env, caller: Address, message: Bytes, attestation: Bytes) -> bool {
        caller.require_auth();
        let hash: BytesN<32> = env.crypto().sha256(&message).into();
        let att: Option<Bytes> = env.storage().instance().get(&MKey::Attested(hash.clone()));
        if att != Some(attestation) {
            panic!("invalid attestation");
        }
        let h = crate::cctp::parse_header(&message).unwrap();
        if env.storage().instance().has(&MKey::Used(h.nonce.clone())) {
            panic!("nonce already used");
        }
        env.storage().instance().set(&MKey::Used(h.nonce.clone()), &true);
        if h.destination_caller != BytesN::from_array(&env, &[0u8; 32]) && h.destination_caller != payload(&caller) {
            panic!("invalid destination caller");
        }
        assert_eq!(h.destination_domain, STELLAR);
        let messenger: Address = env.storage().instance().get(&MKey::Messenger).unwrap();
        if h.recipient == payload(&messenger) {
            assert_eq!(h.sender, BytesN::from_array(&env, &REMOTE_MESSENGER));
            let b = crate::cctp::parse_burn(&message).unwrap();
            let usdc: Address = env.storage().instance().get(&MKey::Usdc).unwrap();
            let to = contract_at(&env, &b.mint_recipient);
            let minted = (b.amount6 - b.fee_executed6) * 10;
            token::StellarAssetClient::new(&env, &usdc).mint(&to, &minted);
        } else {
            let body = message.slice(crate::cctp::HEADER_LEN..);
            let finality = u32::from_be_bytes({
                let mut x = [0u8; 4];
                message.slice(144..148).copy_into_slice(&mut x);
                x
            });
            let target = contract_at(&env, &h.recipient);
            let f = if finality >= 2000 { "handle_recv_finalized_message" } else { "handle_recv_unfinalized_message" };
            let args: Vec<Val> = (h.source_domain, h.sender, finality, body).into_val(&env);
            let ok: bool = env.invoke_contract(&target, &Symbol::new(&env, f), args);
            assert!(ok);
        }
        true
    }

    /// Test helper: Circle attests a message (returns the attestation).
    pub fn attest(env: Env, message: Bytes) -> Bytes {
        let hash: BytesN<32> = env.crypto().sha256(&message).into();
        let mut att = Bytes::from_slice(&env, b"circle:");
        att.append(&Bytes::from(hash.clone()));
        env.storage().instance().set(&MKey::Attested(hash), &att);
        att
    }

    /// Test helper: take every message sent since the last call.
    pub fn drain(env: Env) -> Vec<Bytes> {
        let out: Vec<Bytes> = env.storage().instance().get(&MKey::Outbox).unwrap();
        env.storage().instance().set(&MKey::Outbox, &Vec::<Bytes>::new(&env));
        out
    }

    pub fn is_nonce_used(env: Env, nonce: BytesN<32>) -> bool {
        env.storage().instance().has(&MKey::Used(nonce))
    }
}

#[contract]
pub struct MockMessenger;

#[contracttype]
#[derive(Clone)]
enum TKey {
    Transmitter,
}

#[contractimpl]
impl MockMessenger {
    pub fn init(env: Env, transmitter: Address) {
        env.storage().instance().set(&TKey::Transmitter, &transmitter);
    }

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
        assert!(amount > 0 && amount % 10 == 0 && max_fee % 10 == 0 && max_fee < amount, "bad burn");
        let me = env.current_contract_address();
        token::Client::new(&env, &burn_token).burn_from(&me, &caller, &amount);
        let body = burn_body(
            &env,
            &payload(&burn_token),
            &mint_recipient,
            amount / 10,
            &payload(&caller),
            max_fee / 10,
            0,
            &hook_data,
        );
        let mt: Address = env.storage().instance().get(&TKey::Transmitter).unwrap();
        MockTransmitterClient::new(&env, &mt).send_message(
            &me,
            &destination_domain,
            &BytesN::from_array(&env, &REMOTE_MESSENGER),
            &destination_caller,
            &min_finality_threshold,
            &body,
        );
    }
}

/// An attacker's CCTP receiver: it takes every message.
#[contract]
pub struct Accomplice;

#[contractimpl]
impl Accomplice {
    pub fn handle_recv_finalized_message(_env: Env, _source: u32, _sender: BytesN<32>, _finality: u32, _body: Bytes) -> bool {
        true
    }
}
