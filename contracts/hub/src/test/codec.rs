//! Message layouts. The two burns below are real CCTP V2 messages attested by
//! Iris on testnet (experiments/cctp-control-plane/evidence), so the offsets
//! are checked against Circle, not against our own encoder.

use super::mock;
use super::world::{quiet_env, receipt_body};
use crate::cctp::{self, *};
use crate::errors::Error;
use crate::ledger::whole_units;
use soroban_sdk::{Bytes, BytesN, Env};

/// Arc -> Stellar burn of 0.25 USDC from a spoke, hook = flight id 2
/// (evidence/iris_recall2_burn.json).
const ARC_TO_STELLAR: &str = "000000010000001a0000001bbbe1fdfe91317ac663549bde1861db57468e8242bb54697283184e7fd37992320000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daada6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b85767bce19e40997470c18d04437523650e0ddcf802b2c07ee6ac0faf83eb81fd000007d0000007d00000000100000000000000000000000036000000000000000000000000000000000000005767bce19e40997470c18d04437523650e0ddcf802b2c07ee6ac0faf83eb81fd000000000000000000000000000000000000000000000000000000000003d0900000000000000000000000006a6ddf9c464596e272e577bb13152844fca847170000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000002";

/// Stellar -> Arc burn of 0.3 USDC from a Soroban contract to a spoke, hook =
/// flight id 1 (evidence/iris_push_to_spoke.json).
const STELLAR_TO_ARC: &str = "000000010000001b0000001af7fb7ae56306747b012825e959bd3065fd3aa05481020371b23ef4696ee785e9da6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b80000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daa0000000000000000000000006a6ddf9c464596e272e577bb13152844fca84717000007d0000007d0000000015045cd5ec0729a768fd5ad02505852df4f028dce830e5ac52209ba48483b2f010000000000000000000000006a6ddf9c464596e272e577bb13152844fca8471700000000000000000000000000000000000000000000000000000000000493e05767bce19e40997470c18d04437523650e0ddcf802b2c07ee6ac0faf83eb81fd0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001";

fn hex(env: &Env, s: &str) -> Bytes {
    let v: std::vec::Vec<u8> = (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect();
    Bytes::from_slice(env, &v)
}

fn b32(env: &Env, s: &str) -> BytesN<32> {
    let b = hex(env, s);
    let mut a = [0u8; 32];
    b.copy_into_slice(&mut a);
    BytesN::from_array(env, &a)
}

const EVM_MESSENGER: &str = "0000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daa";
const STELLAR_MESSENGER: &str = "da6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b8";
const STELLAR_PROBE: &str = "5767bce19e40997470c18d04437523650e0ddcf802b2c07ee6ac0faf83eb81fd";
const ARC_SPOKE: &str = "0000000000000000000000006a6ddf9c464596e272e577bb13152844fca84717";

#[test]
fn reads_a_real_burn_from_arc() {
    let env = quiet_env();
    let m = hex(&env, ARC_TO_STELLAR);
    let h = parse_header(&m).unwrap();
    assert_eq!((h.source_domain, h.destination_domain), (26, 27));
    assert_eq!(h.sender, b32(&env, EVM_MESSENGER));
    assert_eq!(h.recipient, b32(&env, STELLAR_MESSENGER));
    assert_eq!(h.destination_caller, b32(&env, STELLAR_PROBE));
    let b = parse_burn(&m).unwrap();
    assert_eq!(b.mint_recipient, b32(&env, STELLAR_PROBE));
    assert_eq!(b.amount6, 250_000);
    assert_eq!(b.message_sender, b32(&env, ARC_SPOKE));
    assert_eq!((b.max_fee6, b.fee_executed6), (0, 0));
    assert_eq!(b.hook_id, Some(2));
}

#[test]
fn reads_a_real_burn_from_stellar() {
    let env = quiet_env();
    let m = hex(&env, STELLAR_TO_ARC);
    let h = parse_header(&m).unwrap();
    assert_eq!((h.source_domain, h.destination_domain), (27, 26));
    assert_eq!(h.sender, b32(&env, STELLAR_MESSENGER));
    assert_eq!(h.destination_caller, b32(&env, ARC_SPOKE));
    let b = parse_burn(&m).unwrap();
    assert_eq!(b.mint_recipient, b32(&env, ARC_SPOKE));
    assert_eq!(b.amount6, 300_000);
    assert_eq!(b.message_sender, b32(&env, STELLAR_PROBE));
    assert_eq!(b.hook_id, Some(1));
}

/// The mock CCTP encodes exactly what Circle does, so world tests exercise
/// the real layout.
#[test]
fn the_mock_encodes_like_circle() {
    let env = quiet_env();
    let real = hex(&env, ARC_TO_STELLAR);
    let h = parse_header(&real).unwrap();
    let token = b32(&env, "0000000000000000000000003600000000000000000000000000000000000000");
    let hook = Bytes::from_array(&env, &2u64.to_be_bytes());
    let body = mock::burn_body(&env, &token, &b32(&env, STELLAR_PROBE), 250_000, &b32(&env, ARC_SPOKE), 0, 0, &hook);
    let rebuilt = mock::message(&env, 26, 27, &h.nonce, &h.sender, &h.recipient, &h.destination_caller, 2000, &body);
    assert_eq!(rebuilt, real);
}

#[test]
fn commands_hooks_and_receipts_have_fixed_layouts() {
    let env = quiet_env();
    let c = command(&env, KIND_RECALL, 7, 1_234_567, 89);
    assert_eq!(c.len(), COMMAND_LEN);
    assert_eq!((c.get_unchecked(0), c.get_unchecked(1)), (VERSION, KIND_RECALL));
    assert_eq!(c.slice(2..10), Bytes::from_array(&env, &7u64.to_be_bytes()));
    assert_eq!(c.slice(10..42), mock::u256(&env, 1_234_567));
    assert_eq!(c.slice(42..74), mock::u256(&env, 89));

    let mut h = Bytes::from_array(&env, &7u64.to_be_bytes());
    h.push_back(VERSION);
    assert_eq!(hook(&env, 7), h);

    let f = forward_hook(&env);
    assert_eq!(f.len(), 32);
    assert_eq!(f.slice(0..12), Bytes::from_slice(&env, b"cctp-forward"));
    assert_eq!(f.slice(12..32), Bytes::from_array(&env, &[0u8; 20]));

    let r = receipt_body(&env, 3, 9, 1_000_000, 2_000_000, 500_000);
    assert_eq!(r.len(), RECEIPT_LEN);
    let p = parse_receipt(&r).unwrap();
    assert_eq!((p.seq, p.id, p.bal6, p.in_min6, p.out6), (3, 9, 1_000_000, 2_000_000, 500_000));
}

#[test]
fn malformed_messages_are_refused() {
    let env = quiet_env();
    let good = receipt_body(&env, 1, 0, 1, 1, 1);
    // Wrong length, version or kind.
    assert_eq!(parse_receipt(&good.slice(0..113)), Err(Error::BadMessage));
    let mut long = good.clone();
    long.push_back(0);
    assert_eq!(parse_receipt(&long), Err(Error::BadMessage));
    let mut v = good.clone();
    v.set(0, 2);
    assert_eq!(parse_receipt(&v), Err(Error::BadMessage));
    let mut k = good.clone();
    k.set(1, KIND_RECALL);
    assert_eq!(parse_receipt(&k), Err(Error::BadMessage));
    // An amount that does not fit a non-negative i128.
    let mut big = good.clone();
    big.set(18, 1);
    assert_eq!(parse_receipt(&big), Err(Error::BadMessage));
    let mut neg = good.clone();
    neg.set(18 + 16, 0x80);
    assert_eq!(parse_receipt(&neg), Err(Error::BadMessage));
    // Too short for a header or a burn.
    assert_eq!(parse_header(&Bytes::from_array(&env, &[0u8; 147])), Err(Error::BadMessage));
    let real = hex(&env, ARC_TO_STELLAR);
    assert_eq!(parse_burn(&real.slice(0..HOOK_AT - 1)), Err(Error::BadMessage));
    // A burn without a hook carries no flight id.
    assert_eq!(parse_burn(&real.slice(0..HOOK_AT)).unwrap().hook_id, None);
}

#[test]
fn units_convert_at_the_edge() {
    assert_eq!(to6(1_234_560), 123_456);
    assert_eq!(to7(123_456), 1_234_560);
    assert_eq!(whole_units(1_234_567), 1_234_560);
    assert_eq!(whole_units(10), 10);
    assert_eq!(whole_units(9), 0);
    let env = quiet_env();
    assert_eq!(cctp::zero32(&env), BytesN::from_array(&env, &[0u8; 32]));
}
