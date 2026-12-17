//! SessionHub tests.
//!
//! Attestation tests use REAL Intel-signed TDX quotes from Phala's dcap-qvl
//! (fixtures/dcap). Session tests need an attested enclave key we hold the
//! private half of; nobody can get Intel to sign a quote for a test key, so
//! those tests write the enclave record straight into contract storage from
//! the test (`attest_test_key`). That helper exists only in this test file and
//! is not part of the deployed WASM.
extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use lathra_beacon::{Beacon, BeaconClient as BeaconContractClient, GENESIS, PERIOD};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env, String,
};
use std::vec::Vec as StdVec;

const SAMPLE_V4: &[u8] = include_bytes!("../../../fixtures/dcap/tdx_quote");
const SAMPLE_V5_OUTDATED: &[u8] = include_bytes!("../../../fixtures/dcap/tdx_quote_outdated");
const SAMPLE_V5_TD15EX: &[u8] = include_bytes!("../../../fixtures/dcap/tdx_quote_td15ex");

/// 2026-12-17T00:00:00Z: inside every sample PCK certificate's validity.
const NOW: u64 = 1_797_465_600;

fn hex(s: &str) -> StdVec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

struct Round {
    round: u64,
    sig: [u8; 96],
}

fn drand_round() -> Round {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/drand/quicknet.json"))
        .expect("fixtures/drand/quicknet.json missing: run `pnpm fixtures:drand`");
    let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
    let r = &v["rounds"][4];
    Round {
        round: r["round"].as_u64().unwrap(),
        sig: hex(r["signature_uncompressed"].as_str().unwrap()).try_into().unwrap(),
    }
}

struct T {
    env: Env,
    hub: SessionHubClient<'static>,
    hub_id: Address,
    beacon: BeaconContractClient<'static>,
    admin: Address,
}

fn setup() -> T {
    let env = Env::default();
    env.ledger().set_timestamp(NOW);
    env.cost_estimate().budget().reset_unlimited();
    let admin = Address::generate(&env);
    let beacon_id = env.register(Beacon, ());
    let hub_id = env.register(SessionHub, (admin.clone(), beacon_id.clone()));
    T {
        hub: SessionHubClient::new(&env, &hub_id),
        beacon: BeaconContractClient::new(&env, &beacon_id),
        hub_id,
        admin,
        env,
    }
}

fn quote(t: &T, raw: &[u8]) -> Bytes {
    Bytes::from_slice(&t.env, raw)
}

fn tampered(raw: &[u8], at: usize) -> StdVec<u8> {
    let mut q = raw.to_vec();
    q[at] ^= 0x01;
    q
}

// ---------------------------------------------------------------- attestation

#[test]
fn verifies_a_real_intel_signed_tdx_v4_quote() {
    let t = setup();
    let a = t.hub.verify_quote(&quote(&t, SAMPLE_V4));
    assert_eq!(a.version, 4);
    assert_eq!(&a.mrtd.to_array()[..8], &hex("91eb2b44d141d4ec")[..]);
    assert_eq!(a.fmspc.to_array(), [0xb0, 0xc0, 0x6f, 0, 0, 0]);
    assert!(!a.debug);
    assert_eq!(&a.report_data.to_array()[..4], &hex("9a9d48e7")[..]);
    assert_eq!(t.hub.attestation_count(), 1);
    assert_eq!(t.hub.attestation_at(&0), Some(a.quote_hash.clone()));
    assert_eq!(t.hub.get_attestation(&a.quote_hash), Some(a));
}

#[test]
fn verifies_real_tdx_v5_quotes_tdx15_and_tdx15ex() {
    let t = setup();
    let a = t.hub.verify_quote(&quote(&t, SAMPLE_V5_OUTDATED));
    assert_eq!(a.version, 5);
    assert_eq!(a.fmspc.to_array(), [0x90, 0xc0, 0x6f, 0, 0, 0]);
    let b = t.hub.verify_quote(&quote(&t, SAMPLE_V5_TD15EX));
    assert_eq!(b.version, 5);
    assert_eq!(&b.rtmr3.to_array()[..4], &hex("556d4986")[..]);
    assert_eq!(t.hub.attestation_count(), 2);
}

#[test]
fn a_tampered_td_report_fails_the_quote_signature() {
    let t = setup();
    // byte 48 + 136: first byte of MRTD
    let q = tampered(SAMPLE_V4, 48 + 136);
    assert!(t.hub.try_verify_quote(&quote(&t, &q)).is_err());
    // report_data (where a session key would be bound)
    let q = tampered(SAMPLE_V4, 48 + 520);
    assert!(t.hub.try_verify_quote(&quote(&t, &q)).is_err());
}

#[test]
fn a_tampered_quote_signature_or_attestation_key_is_rejected() {
    let t = setup();
    let auth = 48 + 584 + 4;
    assert!(t.hub.try_verify_quote(&quote(&t, &tampered(SAMPLE_V4, auth + 5))).is_err());
    assert!(t.hub.try_verify_quote(&quote(&t, &tampered(SAMPLE_V4, auth + 64 + 5))).is_err());
}

#[test]
fn a_qe_report_that_does_not_bind_the_attestation_key_is_rejected() {
    let t = setup();
    let qe_report = 48 + 584 + 4 + 128 + 6;
    // QE report_data byte: binding check fails first
    assert_eq!(
        t.hub.try_verify_quote(&quote(&t, &tampered(SAMPLE_V4, qe_report + 320))),
        Err(Ok(Error::QeReportDataMismatch))
    );
    // QE auth data byte: changes the expected binding
    let auth_data = qe_report + 384 + 64 + 2;
    assert_eq!(
        t.hub.try_verify_quote(&quote(&t, &tampered(SAMPLE_V4, auth_data))),
        Err(Ok(Error::QeReportDataMismatch))
    );
    // QE report body (cpu_svn): the PCK signature over it fails
    assert!(t.hub.try_verify_quote(&quote(&t, &tampered(SAMPLE_V4, qe_report))).is_err());
}

#[test]
fn a_tampered_pck_certificate_is_rejected() {
    let t = setup();
    let pem_at = SAMPLE_V4.windows(5).position(|w| w == b"MIIE8").expect("leaf cert");
    let mut q = SAMPLE_V4.to_vec();
    // change one base64 character well inside the leaf's TBS
    let i = pem_at + 200;
    q[i] = if q[i] == b'A' { b'B' } else { b'A' };
    assert!(t.hub.try_verify_quote(&quote(&t, &q)).is_err());
}

#[test]
fn a_chain_whose_root_is_not_intels_is_rejected() {
    let t = setup();
    // corrupt the root certificate (third PEM block): its hash no longer matches the pin
    let begins: StdVec<usize> = SAMPLE_V4
        .windows(11)
        .enumerate()
        .filter(|(_, w)| *w == b"-----BEGIN ")
        .map(|(i, _)| i)
        .collect();
    assert_eq!(begins.len(), 3);
    let mut q = SAMPLE_V4.to_vec();
    let i = begins[2] + 28 + 300;
    q[i] = if q[i] == b'A' { b'B' } else { b'A' };
    assert_eq!(t.hub.try_verify_quote(&quote(&t, &q)), Err(Ok(Error::PckRootNotIntel)));
}

#[test]
fn certificates_outside_their_validity_are_rejected() {
    let t = setup();
    t.env.ledger().set_timestamp(1_600_000_000); // 2020: before the PCK leaf existed
    assert_eq!(
        t.hub.try_verify_quote(&quote(&t, SAMPLE_V4)),
        Err(Ok(Error::PckCertificateExpired))
    );
    t.env.ledger().set_timestamp(2_000_000_000); // 2033: after it expired
    assert_eq!(
        t.hub.try_verify_quote(&quote(&t, SAMPLE_V4)),
        Err(Ok(Error::PckCertificateExpired))
    );
}

#[test]
fn malformed_quotes_fail_with_readable_errors() {
    let t = setup();
    assert_eq!(
        t.hub.try_verify_quote(&quote(&t, &SAMPLE_V4[..1000])),
        Err(Ok(Error::QuoteTruncated))
    );
    assert_eq!(
        t.hub.try_verify_quote(&quote(&t, &[0u8; 9000])),
        Err(Ok(Error::QuoteTooLarge))
    );
    let mut q = SAMPLE_V4.to_vec();
    q[0] = 3;
    assert_eq!(t.hub.try_verify_quote(&quote(&t, &q)), Err(Ok(Error::QuoteUnsupportedVersion)));
    let mut q = SAMPLE_V4.to_vec();
    q[4] = 0; // tee_type = SGX
    assert_eq!(t.hub.try_verify_quote(&quote(&t, &q)), Err(Ok(Error::QuoteNotTdx)));
    let mut q = SAMPLE_V4.to_vec();
    q[12] ^= 0xff;
    assert_eq!(t.hub.try_verify_quote(&quote(&t, &q)), Err(Ok(Error::QuoteUnknownQeVendor)));
    let not_a_quote = include_bytes!("../../../fixtures/dcap/README.md");
    assert!(t.hub.try_verify_quote(&quote(&t, not_a_quote)).is_err());
}

#[test]
fn register_rejects_a_measurement_not_on_the_allowlist() {
    let t = setup();
    let key = BytesN::from_array(&t.env, &[1u8; 32]);
    assert_eq!(
        t.hub.try_register_enclave(&quote(&t, SAMPLE_V4), &key),
        Err(Ok(Error::MeasurementNotAllowed))
    );
}

#[test]
fn register_rejects_a_quote_that_does_not_commit_to_the_key() {
    let t = setup();
    t.env.mock_all_auths();
    let a = t.hub.verify_quote(&quote(&t, SAMPLE_V4));
    t.hub
        .allow_measurement(&a.measurement, &String::from_str(&t.env, "dcap-qvl sample (not ours)"));
    let key = BytesN::from_array(&t.env, &[1u8; 32]);
    assert_eq!(
        t.hub.try_register_enclave(&quote(&t, SAMPLE_V4), &key),
        Err(Ok(Error::ReportDataMismatch))
    );
    t.hub.disallow_measurement(&a.measurement);
    assert_eq!(
        t.hub.try_register_enclave(&quote(&t, SAMPLE_V4), &key),
        Err(Ok(Error::MeasurementNotAllowed))
    );
    assert_eq!(t.hub.enclave_count(), 0);
}

#[test]
fn only_the_admin_can_allow_measurements() {
    let t = setup();
    let m = BytesN::from_array(&t.env, &[5u8; 32]);
    assert!(t
        .hub
        .try_allow_measurement(&m, &String::from_str(&t.env, "x"))
        .is_err());
    assert_eq!(t.hub.admin(), t.admin);
}

#[test]
fn low_s_normalisation_is_exact() {
    // n - s for s = n - 1 is 1; s <= n/2 is untouched.
    let mut sig = [0u8; 64];
    sig[32..].copy_from_slice(&hex("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632550"));
    assert!(dcap::normalize_low_s(&mut sig));
    let mut one = [0u8; 32];
    one[31] = 1;
    assert_eq!(sig[32..], one);
    assert!(!dcap::normalize_low_s(&mut sig));
}

// ---------------------------------------------------------------- sessions

struct S {
    t: T,
    sk: SigningKey,
    key: BytesN<32>,
    token: Address,
    players: [Address; 2],
    round: Round,
    id: u64,
}

const STAKE: i128 = 50_000_000;

/// Test-only: writes an Enclave record for a key we hold (see module docs).
fn attest_test_key(t: &T, sk: &SigningKey) -> BytesN<32> {
    let key = BytesN::from_array(&t.env, &sk.verifying_key().to_bytes());
    let e = Enclave {
        session_key: key.clone(),
        measurement: BytesN::from_array(&t.env, &[0xaa; 32]),
        quote_hash: BytesN::from_array(&t.env, &[0xbb; 32]),
        fmspc: BytesN::from_array(&t.env, &[0; 6]),
        registered_at: t.env.ledger().timestamp(),
        expires_at: t.env.ledger().timestamp() + ENCLAVE_TTL_SECS,
        revoked: false,
    };
    t.env.as_contract(&t.hub_id, || {
        t.env.storage().persistent().set(&Key::Enclave(key.clone()), &e);
    });
    key
}

fn round_time(round: u64) -> u64 {
    GENESIS + (round - 1) * PERIOD
}

fn open() -> S {
    let t = setup();
    t.env.mock_all_auths();
    let round = drand_round();
    t.env.ledger().set_timestamp(round_time(round.round) - 120);
    let sk = SigningKey::from_bytes(&[42u8; 32]);
    let key = attest_test_key(&t, &sk);
    let issuer = Address::generate(&t.env);
    let token = t.env.register_stellar_asset_contract_v2(issuer).address();
    let players = [Address::generate(&t.env), Address::generate(&t.env)];
    for p in &players {
        StellarAssetClient::new(&t.env, &token).mint(p, &(STAKE * 4));
    }
    let id = t.hub.open_session(
        &players[0],
        &key,
        &token,
        &vec![&t.env, players[0].clone(), players[1].clone()],
        &STAKE,
        &round.round,
        &BytesN::from_array(&t.env, &[3u8; 32]),
        &600,
    );
    S {
        t,
        sk,
        key,
        token,
        players,
        round,
        id,
    }
}

fn fund(s: &S) {
    for p in &s.players {
        s.t.hub.deposit(&s.id, p);
    }
}

fn post_round(s: &S) {
    s.t.env.ledger().set_timestamp(round_time(s.round.round) + 3);
    s.t
        .beacon
        .submit(&s.round.round, &BytesN::from_array(&s.t.env, &s.round.sig));
}

fn sign(s: &S, sk: &SigningKey, digest: &BytesN<32>) -> BytesN<64> {
    BytesN::from_array(&s.t.env, &sk.sign(&digest.to_array()).to_bytes())
}

fn settle_sig(s: &S, sk: &SigningKey, payouts: &soroban_sdk::Vec<i128>, root: &BytesN<32>, nonce: u64, deadline: u64) -> BytesN<64> {
    let d = s.t.hub.settle_digest(&s.id, payouts, root, &nonce, &deadline);
    sign(s, sk, &d)
}

fn balance(s: &S, who: &Address) -> i128 {
    TokenClient::new(&s.t.env, &s.token).balance(who)
}

#[test]
fn deposit_then_one_settle_pays_the_signed_result() {
    let s = open();
    fund(&s);
    assert_eq!(balance(&s, &s.t.hub_id), STAKE * 2);
    post_round(&s);
    let payouts = vec![&s.t.env, STAKE * 2, 0];
    let root = BytesN::from_array(&s.t.env, &[9u8; 32]);
    let deadline = s.t.env.ledger().timestamp() + 60;
    let sig = settle_sig(&s, &s.sk, &payouts, &root, 1, deadline);
    s.t.hub.settle(&s.id, &payouts, &root, &1, &deadline, &sig);
    assert_eq!(balance(&s, &s.players[0]), STAKE * 5);
    assert_eq!(balance(&s, &s.players[1]), STAKE * 3);
    assert_eq!(balance(&s, &s.t.hub_id), 0);
    let session = s.t.hub.get_session(&s.id);
    assert_eq!(session.status, Status::Settled);
    assert_eq!(session.state_root, root);
    assert_eq!(session.payouts, payouts);

    // replaying the same signed result does nothing
    assert_eq!(
        s.t.hub.try_settle(&s.id, &payouts, &root, &1, &deadline, &sig),
        Err(Ok(Error::SessionNotOpen))
    );
}

#[test]
fn settle_rejects_a_wrong_signer() {
    let s = open();
    fund(&s);
    post_round(&s);
    let payouts = vec![&s.t.env, 0, STAKE * 2];
    let root = BytesN::from_array(&s.t.env, &[1u8; 32]);
    let deadline = s.t.env.ledger().timestamp() + 60;
    let mallory = SigningKey::from_bytes(&[7u8; 32]);
    let sig = settle_sig(&s, &mallory, &payouts, &root, 1, deadline);
    assert!(s.t.hub.try_settle(&s.id, &payouts, &root, &1, &deadline, &sig).is_err());
    assert_eq!(s.t.hub.get_session(&s.id).status, Status::Open);
}

#[test]
fn settle_rejects_a_result_altered_after_signing() {
    let s = open();
    fund(&s);
    post_round(&s);
    let payouts = vec![&s.t.env, STAKE, STAKE];
    let root = BytesN::from_array(&s.t.env, &[1u8; 32]);
    let deadline = s.t.env.ledger().timestamp() + 60;
    let sig = settle_sig(&s, &s.sk, &payouts, &root, 1, deadline);
    let flipped = vec![&s.t.env, STAKE * 2, 0];
    assert!(s.t.hub.try_settle(&s.id, &flipped, &root, &1, &deadline, &sig).is_err());
    let other_root = BytesN::from_array(&s.t.env, &[2u8; 32]);
    assert!(s.t.hub.try_settle(&s.id, &payouts, &other_root, &1, &deadline, &sig).is_err());
}

#[test]
fn settle_rejects_an_expired_deadline_and_a_bad_nonce() {
    let s = open();
    fund(&s);
    post_round(&s);
    let payouts = vec![&s.t.env, STAKE, STAKE];
    let root = BytesN::from_array(&s.t.env, &[1u8; 32]);
    let deadline = s.t.env.ledger().timestamp() - 1;
    let sig = settle_sig(&s, &s.sk, &payouts, &root, 1, deadline);
    assert_eq!(
        s.t.hub.try_settle(&s.id, &payouts, &root, &1, &deadline, &sig),
        Err(Ok(Error::DeadlinePassed))
    );
    let deadline = s.t.env.ledger().timestamp() + 60;
    let sig = settle_sig(&s, &s.sk, &payouts, &root, 5, deadline);
    assert_eq!(
        s.t.hub.try_settle(&s.id, &payouts, &root, &5, &deadline, &sig),
        Err(Ok(Error::BadNonce))
    );
}

#[test]
fn a_signature_for_one_session_does_not_settle_another() {
    let s = open();
    fund(&s);
    // a second session with the same players, enclave and round
    let id2 = s.t.hub.open_session(
        &s.players[0],
        &s.key,
        &s.token,
        &vec![&s.t.env, s.players[0].clone(), s.players[1].clone()],
        &STAKE,
        &s.round.round,
        &BytesN::from_array(&s.t.env, &[3u8; 32]),
        &600,
    );
    for p in &s.players {
        s.t.hub.deposit(&id2, p);
    }
    post_round(&s);
    let payouts = vec![&s.t.env, STAKE * 2, 0];
    let root = BytesN::from_array(&s.t.env, &[1u8; 32]);
    let deadline = s.t.env.ledger().timestamp() + 60;
    let sig = settle_sig(&s, &s.sk, &payouts, &root, 1, deadline);
    assert!(s.t.hub.try_settle(&id2, &payouts, &root, &1, &deadline, &sig).is_err());
    s.t.hub.settle(&s.id, &payouts, &root, &1, &deadline, &sig);
}

#[test]
fn settle_needs_every_deposit_valid_payouts_and_the_verified_round() {
    let s = open();
    s.t.hub.deposit(&s.id, &s.players[0]);
    let root = BytesN::from_array(&s.t.env, &[1u8; 32]);
    let deadline = s.t.env.ledger().timestamp() + 600;
    let sig = BytesN::from_array(&s.t.env, &[0u8; 64]);
    let even = vec![&s.t.env, STAKE, STAKE];
    assert_eq!(
        s.t.hub.try_settle(&s.id, &even, &root, &1, &deadline, &sig),
        Err(Ok(Error::NotFunded))
    );
    s.t.hub.deposit(&s.id, &s.players[1]);
    let too_much = vec![&s.t.env, STAKE * 2, 1];
    assert_eq!(
        s.t.hub.try_settle(&s.id, &too_much, &root, &1, &deadline, &sig),
        Err(Ok(Error::BadPayouts))
    );
    let negative = vec![&s.t.env, STAKE * 3, -STAKE];
    assert_eq!(
        s.t.hub.try_settle(&s.id, &negative, &root, &1, &deadline, &sig),
        Err(Ok(Error::BadPayouts))
    );
    let short = vec![&s.t.env, STAKE * 2];
    assert_eq!(
        s.t.hub.try_settle(&s.id, &short, &root, &1, &deadline, &sig),
        Err(Ok(Error::BadPayouts))
    );
    // the drand round is not on chain yet
    assert_eq!(
        s.t.hub.try_settle(&s.id, &even, &root, &1, &deadline, &sig),
        Err(Ok(Error::BeaconRoundNotVerified))
    );
}

#[test]
fn settle_refuses_unknown_revoked_and_expired_enclaves() {
    let s = open();
    fund(&s);
    post_round(&s);
    let payouts = vec![&s.t.env, STAKE, STAKE];
    let root = BytesN::from_array(&s.t.env, &[1u8; 32]);
    let deadline = s.t.env.ledger().timestamp() + 60;
    let sig = settle_sig(&s, &s.sk, &payouts, &root, 1, deadline);

    s.t.hub.revoke_enclave(&s.key);
    assert_eq!(
        s.t.hub.try_settle(&s.id, &payouts, &root, &1, &deadline, &sig),
        Err(Ok(Error::EnclaveRevoked))
    );

    // an enclave key that never attested
    let stranger = SigningKey::from_bytes(&[8u8; 32]);
    let id2 = s.t.hub.open_session(
        &s.players[0],
        &BytesN::from_array(&s.t.env, &stranger.verifying_key().to_bytes()),
        &s.token,
        &vec![&s.t.env, s.players[0].clone(), s.players[1].clone()],
        &STAKE,
        &(s.round.round + 100),
        &BytesN::from_array(&s.t.env, &[3u8; 32]),
        &600,
    );
    for p in &s.players {
        s.t.hub.deposit(&id2, p);
    }
    assert_eq!(
        s.t.hub.try_settle(&id2, &payouts, &root, &1, &deadline, &sig),
        Err(Ok(Error::UnknownEnclave))
    );
}

#[test]
fn an_enclave_attestation_expires() {
    let s = open();
    fund(&s);
    post_round(&s);
    // shorten this enclave's attestation to end 10 s from now, then let it lapse
    let now = s.t.env.ledger().timestamp();
    s.t.env.as_contract(&s.t.hub_id, || {
        let k = Key::Enclave(s.key.clone());
        let mut e: Enclave = s.t.env.storage().persistent().get(&k).unwrap();
        e.expires_at = now + 10;
        s.t.env.storage().persistent().set(&k, &e);
    });
    s.t.env.ledger().set_timestamp(now + 11);
    let payouts = vec![&s.t.env, STAKE, STAKE];
    let root = BytesN::from_array(&s.t.env, &[1u8; 32]);
    let deadline = now + 60;
    let sig = settle_sig(&s, &s.sk, &payouts, &root, 1, deadline);
    assert_eq!(
        s.t.hub.try_settle(&s.id, &payouts, &root, &1, &deadline, &sig),
        Err(Ok(Error::EnclaveExpired))
    );
}

#[test]
fn refund_returns_every_deposit_after_the_timeout_and_only_then() {
    let s = open();
    s.t.hub.deposit(&s.id, &s.players[0]); // player 1 never deposits
    assert_eq!(s.t.hub.try_refund(&s.id), Err(Ok(Error::TimeoutNotReached)));
    let session = s.t.hub.get_session(&s.id);
    s.t.env.ledger().set_timestamp(session.timeout_at);
    let payouts = vec![&s.t.env, STAKE, STAKE];
    let root = BytesN::from_array(&s.t.env, &[1u8; 32]);
    let sig = BytesN::from_array(&s.t.env, &[0u8; 64]);
    assert_eq!(
        s.t.hub.try_settle(&s.id, &payouts, &root, &1, &(session.timeout_at + 10), &sig),
        Err(Ok(Error::SessionTimedOut))
    );
    assert_eq!(
        s.t.hub.try_deposit(&s.id, &s.players[1]),
        Err(Ok(Error::SessionTimedOut))
    );
    assert_eq!(s.t.hub.refund(&s.id), STAKE);
    assert_eq!(balance(&s, &s.players[0]), STAKE * 4);
    assert_eq!(balance(&s, &s.players[1]), STAKE * 4);
    assert_eq!(balance(&s, &s.t.hub_id), 0);
    assert_eq!(s.t.hub.get_session(&s.id).status, Status::Refunded);
    assert_eq!(s.t.hub.try_refund(&s.id), Err(Ok(Error::SessionNotOpen)));
}

#[test]
fn open_session_validates_its_inputs() {
    let s = open();
    let env = &s.t.env;
    let two = vec![env, s.players[0].clone(), s.players[1].clone()];
    let seed = BytesN::from_array(env, &[3u8; 32]);
    let now_round = s.t.beacon.current_round();
    assert_eq!(
        s.t.hub
            .try_open_session(&s.players[0], &s.key, &s.token, &two, &STAKE, &now_round, &seed, &600),
        Err(Ok(Error::BeaconRoundNotInFuture))
    );
    assert_eq!(
        s.t.hub
            .try_open_session(&s.players[0], &s.key, &s.token, &two, &STAKE, &(now_round + 1), &seed, &600),
        Err(Ok(Error::BeaconRoundNotInFuture))
    );
    let dup = vec![env, s.players[0].clone(), s.players[0].clone()];
    assert_eq!(
        s.t.hub
            .try_open_session(&s.players[0], &s.key, &s.token, &dup, &STAKE, &s.round.round, &seed, &600),
        Err(Ok(Error::InvalidPlayers))
    );
    let one = vec![env, s.players[0].clone()];
    assert_eq!(
        s.t.hub
            .try_open_session(&s.players[0], &s.key, &s.token, &one, &STAKE, &s.round.round, &seed, &600),
        Err(Ok(Error::InvalidPlayers))
    );
    assert_eq!(
        s.t.hub
            .try_open_session(&s.players[0], &s.key, &s.token, &two, &0, &s.round.round, &seed, &600),
        Err(Ok(Error::InvalidStake))
    );
    assert_eq!(
        s.t.hub
            .try_open_session(&s.players[0], &s.key, &s.token, &two, &STAKE, &s.round.round, &seed, &10),
        Err(Ok(Error::InvalidTimeout))
    );
    assert_eq!(s.t.hub.session_count(), 1);
}

#[test]
fn deposit_rules() {
    let s = open();
    let outsider = Address::generate(&s.t.env);
    assert_eq!(s.t.hub.try_deposit(&s.id, &outsider), Err(Ok(Error::NotAPlayer)));
    s.t.hub.deposit(&s.id, &s.players[0]);
    assert_eq!(
        s.t.hub.try_deposit(&s.id, &s.players[0]),
        Err(Ok(Error::AlreadyDeposited))
    );
    assert_eq!(s.t.hub.try_deposit(&99, &s.players[0]), Err(Ok(Error::UnknownSession)));
    assert_eq!(s.t.hub.get_session(&s.id).deposited, vec![&s.t.env, true, false]);
}

#[test]
fn checkpoints_advance_the_nonce_and_cannot_be_replayed() {
    let s = open();
    fund(&s);
    let root1 = BytesN::from_array(&s.t.env, &[0x11; 32]);
    let deadline = s.t.env.ledger().timestamp() + 60;
    let d = s.t.env.as_contract(&s.t.hub_id, || checkpoint_digest(&s.t.env, s.id, 1, deadline, &root1));
    let sig = sign(&s, &s.sk, &d);
    s.t.hub.checkpoint(&s.id, &root1, &1, &deadline, &sig);
    let session = s.t.hub.get_session(&s.id);
    assert_eq!((session.nonce, session.state_root.clone()), (1, root1.clone()));
    assert_eq!(
        s.t.hub.try_checkpoint(&s.id, &root1, &1, &deadline, &sig),
        Err(Ok(Error::BadNonce))
    );
    // a checkpoint signature is not a settle signature (different domain)
    post_round(&s);
    let payouts = vec![&s.t.env, STAKE, STAKE];
    let wrong_kind = s.t.env.as_contract(&s.t.hub_id, || {
        checkpoint_digest(&s.t.env, s.id, 2, s.t.env.ledger().timestamp() + 60, &root1)
    });
    let deadline = s.t.env.ledger().timestamp() + 60;
    assert!(s
        .t
        .hub
        .try_settle(&s.id, &payouts, &root1, &2, &deadline, &sign(&s, &s.sk, &wrong_kind))
        .is_err());
    // settle continues the nonce sequence
    let sig = settle_sig(&s, &s.sk, &payouts, &root1, 2, deadline);
    s.t.hub.settle(&s.id, &payouts, &root1, &2, &deadline, &sig);
    assert_eq!(s.t.hub.get_session(&s.id).nonce, 2);
}
