//! Tests of the UNATTESTED practice build (`cargo test --features practice`).
extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use lathra_beacon::{Beacon, BeaconClient as BeaconContractClient, GENESIS, PERIOD};
use ml_dsa::{MlDsa65, SigningKey as PqSigningKey};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec,
};

const STAKE: i128 = 50_000_000;

struct Keys {
    ed: SigningKey,
    pq: PqSigningKey<MlDsa65>,
}

impl Keys {
    fn new(seed: u8) -> Self {
        Keys {
            ed: SigningKey::from_bytes(&[seed; 32]),
            pq: PqSigningKey::<MlDsa65>::from_seed(&[seed ^ 0xff; 32].into()),
        }
    }
    fn public(&self, env: &Env) -> (BytesN<32>, BytesN<1952>) {
        let pq = self.pq.expanded_key().verifying_key().encode();
        (
            BytesN::from_array(env, &self.ed.verifying_key().to_bytes()),
            BytesN::from_array(env, &<[u8; 1952]>::try_from(pq.as_slice()).unwrap()),
        )
    }
    fn sign(&self, env: &Env, digest: &BytesN<32>) -> (BytesN<64>, Option<BytesN<3309>>) {
        let pq = self.pq.expanded_key().sign_deterministic(&digest.to_array(), PQ_CONTEXT).unwrap().encode();
        (
            BytesN::from_array(env, &self.ed.sign(&digest.to_array()).to_bytes()),
            Some(BytesN::from_array(env, &<[u8; 3309]>::try_from(pq.as_slice()).unwrap())),
        )
    }
}

fn setup() -> (Env, SessionHubClient<'static>, BeaconContractClient<'static>, Address) {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_797_465_600);
    let beacon = env.register(Beacon, ());
    let hub = env.register(SessionHub, (Address::generate(&env), beacon.clone()));
    (env.clone(), SessionHubClient::new(&env, &hub), BeaconContractClient::new(&env, &beacon), hub)
}

fn register(env: &Env, hub: &SessionHubClient, k: &Keys) -> Enclave {
    let (ed, pq) = k.public(env);
    let sig = k.sign(env, &hub.practice_digest_for(&ed, &pq));
    hub.register_practice_key(&ed, &pq, &sig.0, &sig.1)
}

#[test]
fn this_build_says_it_is_the_practice_venue_and_marks_its_keys_unattested() {
    let (env, hub, _, _) = setup();
    assert_eq!(hub.venue(), symbol_short!("practice"));
    let e = register(&env, &hub, &Keys::new(1));
    assert!(!e.attested);
    assert_eq!(e.quote_hash.to_array(), [0u8; 32]);
    assert_eq!(e.measurement.to_array(), [0u8; 32]);
    assert_eq!(e.expires_at, env.ledger().timestamp() + PRACTICE_TTL_SECS);
    assert_eq!(hub.get_enclave(&e.session_key), Some(e.clone()));
    assert_eq!(hub.recent_enclaves(), vec![&env, e.session_key]);
    assert_eq!(hub.enclave_count(), 1);
}

#[test]
fn registering_needs_both_halves_of_the_key_pair() {
    let (env, hub, _, _) = setup();
    let (k, other) = (Keys::new(1), Keys::new(2));
    let (ed, pq) = k.public(&env);
    let d = hub.practice_digest_for(&ed, &pq);
    let good = k.sign(&env, &d);
    let bad = other.sign(&env, &d);
    assert_eq!(hub.try_register_practice_key(&ed, &pq, &good.0, &None), Err(Ok(Error::PqSignatureMissing)));
    assert!(hub.try_register_practice_key(&ed, &pq, &bad.0, &good.1).is_err());
    assert!(hub.try_register_practice_key(&ed, &pq, &good.0, &bad.1).is_err());
    // a proof made for another hub does not register here
    let twin = SessionHubClient::new(&env, &env.register(SessionHub, (Address::generate(&env), hub.beacon())));
    let elsewhere = k.sign(&env, &twin.practice_digest_for(&ed, &pq));
    assert!(hub.try_register_practice_key(&ed, &pq, &elsewhere.0, &elsewhere.1).is_err());
    assert_eq!(hub.enclave_count(), 0);
}

#[test]
fn a_registered_key_cannot_be_repointed_at_another_pq_key() {
    let (env, hub, _, _) = setup();
    let k = Keys::new(1);
    let first = register(&env, &hub, &k);
    let twin = Keys { ed: SigningKey::from_bytes(&[1; 32]), pq: Keys::new(9).pq };
    let (ed, pq) = twin.public(&env);
    let sig = twin.sign(&env, &hub.practice_digest_for(&ed, &pq));
    assert_eq!(hub.try_register_practice_key(&ed, &pq, &sig.0, &sig.1), Err(Ok(Error::PracticeKeyTaken)));
    // the same pair may renew; it is still one key
    env.ledger().set_timestamp(env.ledger().timestamp() + 1000);
    assert_eq!(register(&env, &hub, &k).expires_at, first.expires_at + 1000);
    assert_eq!(hub.enclave_count(), 1);
}

#[test]
fn a_practice_session_settles_with_the_same_checks_as_the_attested_one() {
    let (env, hub, beacon, hub_id) = setup();
    env.mock_all_auths();
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/drand/quicknet.json")).unwrap();
    let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
    let r = &v["rounds"][4];
    let round = r["round"].as_u64().unwrap();
    let hexed = r["signature_uncompressed"].as_str().unwrap();
    let sig: std::vec::Vec<u8> = (0..192).step_by(2).map(|i| u8::from_str_radix(&hexed[i..i + 2], 16).unwrap()).collect();
    let at = GENESIS + (round - 1) * PERIOD;
    env.ledger().set_timestamp(at - 60);

    let k = Keys::new(1);
    let e = register(&env, &hub, &k);
    let token = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
    let players = vec![&env, Address::generate(&env), Address::generate(&env)];
    for p in players.iter() {
        StellarAssetClient::new(&env, &token).mint(&p, &STAKE);
    }
    let id = hub.open_session(
        &players.get_unchecked(0),
        &e.session_key,
        &token,
        &players,
        &STAKE,
        &round,
        &BytesN::from_array(&env, &[3u8; 32]),
        &600,
        &Oracle::None,
        &BytesN::from_array(&env, &[4u8; 32]),
    );
    for p in players.iter() {
        hub.deposit(&id, &p);
    }
    env.ledger().set_timestamp(at + 3);
    beacon.submit(&round, &BytesN::from_array(&env, &<[u8; 96]>::try_from(sig.as_slice()).unwrap()));
    let payouts = vec![&env, STAKE + 7, STAKE - 7];
    let root = BytesN::from_array(&env, &[9u8; 32]);
    let deadline = env.ledger().timestamp() + 60;
    let mark = PricePoint { price: 0, timestamp: 0 };
    let d = hub.settle_digest(&id, &payouts, &root, &1, &deadline, &mark);
    let s = k.sign(&env, &d);
    assert_eq!(
        hub.try_settle(&id, &payouts, &root, &1, &deadline, &mark, &s.0, &None),
        Err(Ok(Error::PqSignatureMissing))
    );
    let stranger = Keys::new(5).sign(&env, &d);
    assert!(hub.try_settle(&id, &payouts, &root, &1, &deadline, &mark, &stranger.0, &stranger.1).is_err());
    hub.settle(&id, &payouts, &root, &1, &deadline, &mark, &s.0, &s.1);
    assert_eq!(TokenClient::new(&env, &token).balance(&players.get_unchecked(0)), STAKE + 7);
    assert_eq!(TokenClient::new(&env, &token).balance(&hub_id), 0);
}

#[test]
fn a_practice_key_expires_after_a_day() {
    let (env, hub, _, _) = setup();
    let e = register(&env, &hub, &Keys::new(1));
    env.ledger().set_timestamp(e.expires_at);
    let gone = env.as_contract(&hub.address, || active_enclave(&env, &e.session_key));
    assert_eq!(gone, Err(Error::EnclaveExpired));
}
