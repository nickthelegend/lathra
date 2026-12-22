//! Tests against REAL drand quicknet rounds saved from api.drand.sh
//! (fixtures/drand/quicknet.json, written by scripts/fetch-drand-fixtures.ts).
extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use std::vec::Vec;

struct Fx {
    round: u64,
    sig: [u8; 96],
    randomness: [u8; 32],
}

fn hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

fn fixtures() -> Vec<Fx> {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/drand/quicknet.json"))
        .expect("fixtures/drand/quicknet.json missing: run `pnpm fixtures:drand`");
    let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
    v["rounds"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| Fx {
            round: r["round"].as_u64().unwrap(),
            sig: hex(r["signature_uncompressed"].as_str().unwrap()).try_into().unwrap(),
            randomness: hex(r["randomness"].as_str().unwrap()).try_into().unwrap(),
        })
        .collect()
}

fn setup() -> (Env, BeaconClient<'static>) {
    let env = Env::default();
    let id = env.register(Beacon, ());
    let client = BeaconClient::new(&env, &id);
    (env, client)
}

fn time_of(round: u64) -> u64 {
    GENESIS + (round - 1) * PERIOD
}

#[test]
fn every_real_round_verifies_and_matches_drands_randomness() {
    let (env, c) = setup();
    let fx = fixtures();
    assert!(fx.len() >= 5);
    for f in &fx {
        let r = c.verify_round(&f.round, &BytesN::from_array(&env, &f.sig));
        assert_eq!(r.to_array(), f.randomness, "round {}", f.round);
    }
}

#[test]
fn a_signature_for_another_round_is_rejected() {
    let (env, c) = setup();
    let fx = fixtures();
    let sig = BytesN::from_array(&env, &fx[1].sig);
    assert_eq!(c.try_verify_round(&fx[0].round, &sig), Err(Ok(Error::InvalidSignature)));
}

#[test]
fn a_tampered_signature_is_rejected() {
    let (env, c) = setup();
    let fx = fixtures();
    let mut sig = fx[2].sig;
    sig[95] ^= 0x01; // y no longer on the curve: the host refuses the point
    assert!(c.try_verify_round(&fx[2].round, &BytesN::from_array(&env, &sig)).is_err());
    let mut sig = fx[2].sig;
    sig[0] |= 0x80; // compressed flag on an uncompressed point
    assert_eq!(
        c.try_verify_round(&fx[2].round, &BytesN::from_array(&env, &sig)),
        Err(Ok(Error::InvalidSignature))
    );
}

#[test]
fn round_zero_is_invalid() {
    let (env, c) = setup();
    let fx = fixtures();
    assert_eq!(
        c.try_verify_round(&0, &BytesN::from_array(&env, &fx[0].sig)),
        Err(Ok(Error::InvalidRound))
    );
}

#[test]
fn submit_stores_a_round_and_tracks_latest() {
    let (env, c) = setup();
    let fx = fixtures();
    assert_eq!(c.latest(), 0);
    assert_eq!(c.randomness(&fx[3].round), None);
    let rec = c.submit(&fx[3].round, &BytesN::from_array(&env, &fx[3].sig));
    assert_eq!(rec.randomness.to_array(), fx[3].randomness);
    assert_eq!(c.latest(), fx[3].round);
    c.submit(&fx[1].round, &BytesN::from_array(&env, &fx[1].sig));
    assert_eq!(c.latest(), fx[3].round, "an older round must not move latest back");
    assert_eq!(c.randomness(&fx[1].round).unwrap().to_array(), fx[1].randomness);
    // resubmitting is a no-op and still returns the record
    let again = c.submit(&fx[3].round, &BytesN::from_array(&env, &fx[3].sig));
    assert_eq!(again, rec);
}

#[test]
fn current_round_follows_ledger_time() {
    let (env, c) = setup();
    env.ledger().set_timestamp(GENESIS - 1);
    assert_eq!(c.current_round(), 0);
    env.ledger().set_timestamp(GENESIS);
    assert_eq!(c.current_round(), 1);
    env.ledger().set_timestamp(GENESIS + 3 * 1000);
    assert_eq!(c.current_round(), 1001);
}

#[test]
fn commit_refuses_a_round_that_is_already_public() {
    let (env, c) = setup();
    env.mock_all_auths();
    let fx = fixtures();
    let target = fx[4].round;
    let owner = Address::generate(&env);
    let tag = BytesN::from_array(&env, &[7u8; 32]);
    env.ledger().set_timestamp(time_of(target)); // target is the current round
    assert_eq!(c.try_commit(&owner, &target, &tag), Err(Ok(Error::RoundNotInFuture)));
    env.ledger().set_timestamp(time_of(target) - PERIOD); // one round early: still too close
    assert_eq!(c.try_commit(&owner, &target, &tag), Err(Ok(Error::RoundNotInFuture)));
    env.ledger().set_timestamp(time_of(target) - 30);
    assert!(c.try_commit(&owner, &(target + MAX_LEAD_ROUNDS + 100), &tag).is_err());
    assert_eq!(c.commit(&owner, &target, &tag), c.commit_id_for(&owner, &target, &tag));
}

#[test]
fn commit_reveal_with_a_real_future_round() {
    let (env, c) = setup();
    env.mock_all_auths();
    let fx = fixtures();
    let f = &fx[4];
    let owner = Address::generate(&env);
    let tag = BytesN::from_array(&env, &[9u8; 32]);
    env.ledger().set_timestamp(time_of(f.round) - 60);
    let id = c.commit(&owner, &f.round, &tag);
    let stored = c.get_commitment(&id);
    assert_eq!(stored.round, f.round);
    assert!(stored.committed_round < f.round);
    assert_eq!(stored.output, None);

    // before the round is out nobody can reveal
    assert_eq!(c.try_reveal(&id, &None), Err(Ok(Error::RoundNotPublished)));
    // a real signature for a different round does not open it
    let wrong = BytesN::from_array(&env, &fx[3].sig);
    assert_eq!(c.try_reveal(&id, &Some(wrong)), Err(Ok(Error::InvalidSignature)));

    env.ledger().set_timestamp(time_of(f.round) + 1);
    let out = c.reveal(&id, &Some(BytesN::from_array(&env, &f.sig)));
    let mut pre = std::vec::Vec::from(f.randomness);
    pre.extend_from_slice(&id.to_be_bytes());
    pre.extend_from_slice(&[9u8; 32]);
    let expected = env.crypto().sha256(&Bytes::from_slice(&env, &pre)).to_array();
    assert_eq!(out.to_array(), expected);
    assert_eq!(c.get_commitment(&id).output, Some(out));
    assert_eq!(c.randomness(&f.round).unwrap().to_array(), f.randomness, "reveal records the round");
    assert_eq!(c.try_reveal(&id, &None), Err(Ok(Error::AlreadyRevealed)));
}

#[test]
fn reveal_uses_a_round_the_relayer_already_posted() {
    let (env, c) = setup();
    env.mock_all_auths();
    let fx = fixtures();
    let f = &fx[4];
    let owner = Address::generate(&env);
    env.ledger().set_timestamp(time_of(f.round) - 60);
    let id = c.commit(&owner, &f.round, &BytesN::from_array(&env, &[1u8; 32]));
    env.ledger().set_timestamp(time_of(f.round) + 5);
    c.submit(&f.round, &BytesN::from_array(&env, &f.sig));
    let out = c.reveal(&id, &None);
    assert_eq!(c.get_commitment(&id).output, Some(out));
}

/// Commit ids came from a counter once, so two commits in one ledger predicted
/// the same storage key and the second trapped. Now each id follows from its own arguments.
#[test]
fn commit_ids_do_not_depend_on_other_commits() {
    let (env, c) = setup();
    env.mock_all_auths();
    let f = &fixtures()[4];
    env.ledger().set_timestamp(time_of(f.round) - 60);
    let (a, b) = (Address::generate(&env), Address::generate(&env));
    let tag = BytesN::from_array(&env, &[1u8; 32]);
    let predicted = c.commit_id_for(&a, &f.round, &tag);
    let other = c.commit(&b, &f.round, &tag); // lands first
    assert_eq!(c.commit(&a, &f.round, &tag), predicted);
    assert_ne!(other, predicted);
    assert_eq!(c.try_commit(&a, &f.round, &tag), Err(Ok(Error::AlreadyCommitted)));
    assert_ne!(c.commit(&a, &f.round, &BytesN::from_array(&env, &[2u8; 32])), predicted);
}

#[test]
fn commit_needs_the_owners_auth() {
    let (env, c) = setup();
    let fx = fixtures();
    let owner = Address::generate(&env);
    env.ledger().set_timestamp(time_of(fx[4].round) - 60);
    assert!(c
        .try_commit(&owner, &fx[4].round, &BytesN::from_array(&env, &[0u8; 32]))
        .is_err());
}

#[test]
fn unknown_commitment() {
    let (_env, c) = setup();
    assert_eq!(c.try_get_commitment(&42), Err(Ok(Error::UnknownCommitment)));
    assert_eq!(c.try_reveal(&42, &None), Err(Ok(Error::UnknownCommitment)));
}

#[test]
fn round_message_is_sha256_of_the_big_endian_round() {
    let env = Env::default();
    let m = round_message(&env, 1);
    let expected = env
        .crypto()
        .sha256(&Bytes::from_array(&env, &[0, 0, 0, 0, 0, 0, 0, 1]))
        .to_array();
    let mut got = [0u8; 32];
    m.copy_into_slice(&mut got);
    assert_eq!(got, expected);
}
