//! CCTP V2 message layout and Orrery's own command/receipt bodies.
//!
//! Offsets were checked against live testnet messages (see
//! experiments/cctp-control-plane/evidence). CCTP amounts are 6-decimal
//! uint256 values; the hub keeps 7-decimal stroops and converts at the edge.

use crate::errors::Error;
use soroban_sdk::{contractclient, Address, Bytes, BytesN, Env};

/// CCTP domain of Stellar.
pub const STELLAR_DOMAIN: u32 = 27;
/// `min_finality_threshold` for finalized (standard) messages and burns.
pub const FINALIZED: u32 = 2000;

// --- CCTP V2 header (148 bytes) ---
pub const HEADER_LEN: u32 = 148;
const SOURCE_DOMAIN_AT: u32 = 4;
const DESTINATION_DOMAIN_AT: u32 = 8;
const NONCE_AT: u32 = 12;
const SENDER_AT: u32 = 44;
const RECIPIENT_AT: u32 = 76;
const DESTINATION_CALLER_AT: u32 = 108;

// --- CCTP V2 burn message body, offsets from the start of the full message ---
const MINT_RECIPIENT_AT: u32 = HEADER_LEN + 36;
const AMOUNT_AT: u32 = HEADER_LEN + 68;
const MESSAGE_SENDER_AT: u32 = HEADER_LEN + 100;
const MAX_FEE_AT: u32 = HEADER_LEN + 132;
const FEE_EXECUTED_AT: u32 = HEADER_LEN + 164;
pub const HOOK_AT: u32 = HEADER_LEN + 228;

// --- Orrery bodies ---
pub const VERSION: u8 = 1;
pub const KIND_RECALL: u8 = 1;
pub const KIND_REPORT: u8 = 2;
pub const KIND_RECEIPT: u8 = 3;
pub const COMMAND_LEN: u32 = 74;
pub const RECEIPT_LEN: u32 = 114;

/// The Circle MessageTransmitter on Stellar. Interface copied from the live
/// testnet contract spec (`stellar contract info interface`).
#[allow(dead_code)]
#[contractclient(name = "MessageTransmitterClient")]
pub trait MessageTransmitter {
    fn send_message(
        env: Env,
        caller: Address,
        destination_domain: u32,
        recipient: BytesN<32>,
        destination_caller: BytesN<32>,
        min_finality_threshold: u32,
        message_body: Bytes,
    );
    fn receive_message(env: Env, caller: Address, message: Bytes, attestation: Bytes) -> bool;
}

/// The Circle TokenMessengerMinter on Stellar.
#[allow(dead_code)]
#[contractclient(name = "TokenMessengerMinterClient")]
pub trait TokenMessengerMinter {
    #[allow(clippy::too_many_arguments)]
    fn deposit_for_burn_with_hook(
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
    );
}

/// The CCTP header fields the hub uses.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Header {
    pub source_domain: u32,
    pub destination_domain: u32,
    pub nonce: BytesN<32>,
    pub sender: BytesN<32>,
    pub recipient: BytesN<32>,
    pub destination_caller: BytesN<32>,
}

/// The burn fields the hub uses (amounts in CCTP's 6 decimals).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Burn {
    pub mint_recipient: BytesN<32>,
    pub amount6: i128,
    pub message_sender: BytesN<32>,
    pub max_fee6: i128,
    pub fee_executed6: i128,
    /// Our flight id, if the hook carries one.
    pub hook_id: Option<u64>,
}

/// A spoke's receipt (amounts in CCTP's 6 decimals).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub seq: u64,
    pub id: u64,
    pub bal6: i128,
    pub in_min6: i128,
    pub out6: i128,
}

pub fn parse_header(m: &Bytes) -> Result<Header, Error> {
    if m.len() < HEADER_LEN {
        return Err(Error::BadMessage);
    }
    Ok(Header {
        source_domain: be_u32(m, SOURCE_DOMAIN_AT),
        destination_domain: be_u32(m, DESTINATION_DOMAIN_AT),
        nonce: b32(m, NONCE_AT),
        sender: b32(m, SENDER_AT),
        recipient: b32(m, RECIPIENT_AT),
        destination_caller: b32(m, DESTINATION_CALLER_AT),
    })
}

pub fn parse_burn(m: &Bytes) -> Result<Burn, Error> {
    if m.len() < HOOK_AT {
        return Err(Error::BadMessage);
    }
    let hook_id = if m.len() >= HOOK_AT + 8 { Some(be_u64(m, HOOK_AT)) } else { None };
    Ok(Burn {
        mint_recipient: b32(m, MINT_RECIPIENT_AT),
        amount6: be_u256(m, AMOUNT_AT)?,
        message_sender: b32(m, MESSAGE_SENDER_AT),
        max_fee6: be_u256(m, MAX_FEE_AT)?,
        fee_executed6: be_u256(m, FEE_EXECUTED_AT)?,
        hook_id,
    })
}

/// version | kind | seq (8) | id (8) | balance (32) | in_min_total (32) | out_total (32)
pub fn parse_receipt(body: &Bytes) -> Result<Receipt, Error> {
    if body.len() != RECEIPT_LEN || body.get_unchecked(0) != VERSION || body.get_unchecked(1) != KIND_RECEIPT {
        return Err(Error::BadMessage);
    }
    Ok(Receipt {
        seq: be_u64(body, 2),
        id: be_u64(body, 10),
        bal6: be_u256(body, 18)?,
        in_min6: be_u256(body, 50)?,
        out6: be_u256(body, 82)?,
    })
}

/// version | kind | id (8) | amount (32) | max_fee (32), amounts in 6 decimals.
pub fn command(env: &Env, kind: u8, id: u64, amount6: i128, max_fee6: i128) -> Bytes {
    let mut b = Bytes::new(env);
    b.push_back(VERSION);
    b.push_back(kind);
    b.extend_from_array(&id.to_be_bytes());
    b.append(&u256(env, amount6));
    b.append(&u256(env, max_fee6));
    debug_assert!(b.len() == COMMAND_LEN);
    b
}

/// Hook data on our burns: id (8) | version (1). Spokes read the id back.
pub fn hook(env: &Env, id: u64) -> Bytes {
    let mut b = Bytes::from_array(env, &id.to_be_bytes());
    b.push_back(VERSION);
    b
}

/// Circle Forwarding Service hook: "cctp-forward" padded to 32 bytes. Circle
/// then mints on the destination chain itself, so payouts need no relayer.
pub fn forward_hook(env: &Env) -> Bytes {
    let mut b = Bytes::from_slice(env, b"cctp-forward");
    while b.len() < 32 {
        b.push_back(0);
    }
    b
}

pub fn zero32(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0u8; 32])
}

/// Stroops (7 decimals) to CCTP units (6 decimals). Callers round first.
pub fn to6(stroops: i128) -> i128 {
    stroops / 10
}

/// CCTP units (6 decimals) to stroops (7 decimals).
pub fn to7(units: i128) -> i128 {
    units * 10
}

fn u256(env: &Env, v: i128) -> Bytes {
    let mut b = Bytes::from_array(env, &[0u8; 16]);
    b.extend_from_array(&(v as u128).to_be_bytes());
    b
}

fn be_u32(b: &Bytes, at: u32) -> u32 {
    let mut buf = [0u8; 4];
    b.slice(at..at + 4).copy_into_slice(&mut buf);
    u32::from_be_bytes(buf)
}

fn be_u64(b: &Bytes, at: u32) -> u64 {
    let mut buf = [0u8; 8];
    b.slice(at..at + 8).copy_into_slice(&mut buf);
    u64::from_be_bytes(buf)
}

/// A uint256 that must fit a non-negative i128 (any real USDC amount does).
fn be_u256(b: &Bytes, at: u32) -> Result<i128, Error> {
    let mut buf = [0u8; 32];
    b.slice(at..at + 32).copy_into_slice(&mut buf);
    if buf[..16].iter().any(|x| *x != 0) || buf[16] & 0x80 != 0 {
        return Err(Error::BadMessage);
    }
    let mut lo = [0u8; 16];
    lo.copy_from_slice(&buf[16..]);
    Ok(u128::from_be_bytes(lo) as i128)
}

fn b32(b: &Bytes, at: u32) -> BytesN<32> {
    let mut buf = [0u8; 32];
    b.slice(at..at + 32).copy_into_slice(&mut buf);
    BytesN::from_array(b.env(), &buf)
}
