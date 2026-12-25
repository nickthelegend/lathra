//! Real drand quicknet rounds (fixtures/drand), the real beacon contract, and
//! proofs made by another library (fixtures/vrf, scripts/vrf-vectors.ts).
extern crate std;

use super::*;
use lathra_beacon::{Beacon, BeaconClient as RealBeacon};
use soroban_sdk::{
    crypto::bls12_381::Bls12381Fr,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, Ledger,
    },
    U256,
};
use std::{panic::catch_unwind, string::String, vec::Vec};

fn hex<const N: usize>(s: &serde_json::Value) -> [u8; N] {
    let s = s.as_str().unwrap();
    let bytes: Vec<u8> = (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect();
    bytes.try_into().unwrap()
}

fn fixture(name: &str) -> serde_json::Value {
    let path = String::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/")) + name;
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// A real drand round: its number, signature and randomness.
fn drand(nth: usize) -> (u64, [u8; 96], [u8; 32]) {
    let r = &fixture("drand/quicknet.json")["rounds"][nth];
    (r["round"].as_u64().unwrap(), hex(&r["signature_uncompressed"]), hex(&r["randomness"]))
}

/// The one the draws here wait for.
const ROUND: usize = 4;

struct World {
    env: Env,
    vrf: VrfClient<'static>,
    beacon: RealBeacon<'static>,
    secret: [u8; 32],
}

fn quiet() -> Env {
    Env::new_with_config(EnvTestConfig { capture_snapshot_at_drop: false })
}

/// The contract with the vectors' key, at the first second in which prove() names ROUND.
fn world() -> World {
    let (env, v) = (quiet(), fixture("vrf/vectors.json"));
    env.mock_all_auths();
    let beacon = env.register(Beacon, ());
    let key: [u8; 192] = hex(&v["public_key"]);
    let vrf = env.register(Vrf, (BytesN::from_array(&env, &key), beacon.clone()));
    env.ledger().set_timestamp(GENESIS + (drand(ROUND).0 - 1) * PERIOD - 12);
    World {
        vrf: VrfClient::new(&env, &vrf),
        beacon: RealBeacon::new(&env, &beacon),
        secret: hex(&v["secret_key"]),
        env,
    }
}

impl World {
    fn seed(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }
    fn draw(&self, n: u8) -> BytesN<32> {
        self.vrf.draw(&Address::generate(&self.env), &self.seed(n))
    }
    fn sign_as(&self, secret: &[u8; 32], id: &BytesN<32>, dst: &[u8]) -> BytesN<96> {
        let bls = self.env.crypto().bls12_381();
        let h = bls.hash_to_g1(id.as_ref(), &Bytes::from_slice(&self.env, dst));
        bls.g1_mul(&h, &Bls12381Fr::from_bytes(BytesN::from_array(&self.env, secret))).to_bytes()
    }
    fn sign(&self, id: &BytesN<32>) -> BytesN<96> {
        self.sign_as(&self.secret, id, DST)
    }
    fn drand(&self, nth: usize) -> Option<BytesN<96>> {
        Some(BytesN::from_array(&self.env, &drand(nth).1))
    }
    fn sha(&self, parts: &[&[u8]]) -> BytesN<32> {
        self.env.crypto().sha256(&Bytes::from_slice(&self.env, &parts.concat())).to_bytes()
    }
    fn g1(&self, bytes: [u8; 96]) -> Bls12381G1Affine {
        Bls12381G1Affine::from_bytes(BytesN::from_array(&self.env, &bytes))
    }
}

#[test]
fn a_draw_from_start_to_number() {
    let w = world();
    let id = w.draw(1);
    let asked = w.vrf.get_draw(&id).unwrap();
    assert_eq!(asked.drawn_at, w.env.ledger().timestamp());
    assert_eq!((asked.proof, asked.round, asked.value), (None, None, None));

    assert_eq!(w.vrf.round_at(&id), None);
    let proof = w.sign(&id);
    let (round, _, randomness) = drand(ROUND);
    assert_eq!(w.vrf.prove(&id, &proof), round);
    let round_at = GENESIS + (round - 1) * PERIOD;
    let proved = w.vrf.get_draw(&id).unwrap();
    assert_eq!((proved.proof, proved.round), (Some(proof.clone()), Some(round)));
    assert_eq!((w.vrf.round_at(&id), w.vrf.value(&id)), (Some(round_at), None));
    assert_eq!(w.vrf.try_number(&id, &1, &100), Err(Ok(Error::NotFinished)));

    let value = w.vrf.finish(&id, &w.drand(ROUND));
    let proof_hash = w.sha(&[&proof.to_array()]).to_array();
    assert_eq!(value, w.sha(&[b"lathra/vrf/value/v1", &id.to_array(), &proof_hash, &randomness]));
    assert_eq!(w.vrf.value(&id), Some(value.clone()));
    assert_eq!(w.vrf.check(&id, &proof, &round, &w.drand(ROUND).unwrap()), value);
    let n = w.vrf.number(&id, &1, &100);
    assert!((1..=100).contains(&n));
    assert_eq!(w.vrf.number(&id, &1, &100), n);
}

#[test]
fn the_id_binds_network_contract_caller_and_seed() {
    let w = world();
    let caller = Address::generate(&w.env);
    let id = w.vrf.draw_id(&caller, &w.seed(1));
    let xdr = |a: &Address| a.to_xdr(&w.env).iter().collect::<Vec<u8>>();
    let network = w.env.ledger().network_id().to_array();
    let by_hand = w.sha(&[b"lathra/vrf/id/v1", &network, &xdr(&w.vrf.address), &xdr(&caller), &[1; 32]]);
    assert_eq!(id, by_hand);
    assert_eq!(w.vrf.draw(&caller, &w.seed(1)), id);

    let twin = VrfClient::new(&w.env, &w.env.register(Vrf, (w.vrf.key(), w.vrf.beacon())));
    let mut ids = std::vec![
        id,
        w.vrf.draw_id(&caller, &w.seed(2)),
        w.vrf.draw_id(&Address::generate(&w.env), &w.seed(1)),
        twin.draw_id(&caller, &w.seed(1)),
    ];
    w.env.ledger().with_mut(|l| l.network_id = [9; 32]);
    ids.push(w.vrf.draw_id(&caller, &w.seed(1)));
    for (i, a) in ids.iter().enumerate() {
        assert!(ids[i + 1..].iter().all(|b| a != b));
    }
}

#[test]
fn a_seed_is_drawn_once_for_good() {
    let w = world();
    let caller = Address::generate(&w.env);
    let again = || assert_eq!(w.vrf.try_draw(&caller, &w.seed(1)), Err(Ok(Error::AlreadyDrawn)));
    let id = w.vrf.draw(&caller, &w.seed(1));
    again();
    w.vrf.prove(&id, &w.sign(&id));
    again();
    let value = w.vrf.finish(&id, &w.drand(ROUND));
    again();
    // Past the paid rent the entry is archived, not gone.
    let key = Key::Draw(id.clone());
    let left = w.env.as_contract(&w.vrf.address, || w.env.storage().persistent().get_ttl(&key));
    assert_eq!(left, KEEP_LEDGERS);
    w.env.ledger().with_mut(|l| l.sequence_number += left + 1_000);
    again();
    assert_eq!(w.vrf.value(&id), Some(value));
}

/// Whoever draws after a quiet week must not find the rent of the code on the bill.
#[test]
fn only_prove_pays_for_the_contracts_own_storage() {
    let w = world();
    let left = || w.env.as_contract(&w.vrf.address, || w.env.storage().instance().get_ttl());
    let before = left();
    let id = w.draw(1);
    assert_eq!(left(), before);
    w.vrf.prove(&id, &w.sign(&id));
    assert_eq!(left(), KEEP_LEDGERS);
    w.env.ledger().with_mut(|l| l.sequence_number += 2 * DAY_LEDGERS);
    w.vrf.finish(&id, &w.drand(ROUND));
    assert_eq!(left(), KEEP_LEDGERS - 2 * DAY_LEDGERS);
}

#[test]
fn only_the_caller_draws_for_itself() {
    let w = world();
    w.env.set_auths(&[]);
    assert!(w.vrf.try_draw(&Address::generate(&w.env), &w.seed(1)).is_err());
}

mod dice {
    use super::super::VrfClient;
    use soroban_sdk::{contract, contractimpl, Address, BytesN, Env};

    #[contract]
    pub struct Dice;
    #[contractimpl]
    impl Dice {
        pub fn roll(env: Env, vrf: Address, game: BytesN<32>) -> BytesN<32> {
            VrfClient::new(&env, &vrf).draw(&env.current_contract_address(), &game)
        }
    }
}

#[test]
fn a_contract_draws_for_itself_without_any_signature() {
    let w = world();
    w.env.set_auths(&[]);
    let dice = w.env.register(dice::Dice, ());
    let id = dice::DiceClient::new(&w.env, &dice).roll(&w.vrf.address, &w.seed(6));
    assert_eq!(id, w.vrf.draw_id(&dice, &w.seed(6)));
    assert_eq!(w.vrf.get_draw(&id).unwrap().caller, dice);
}

#[test]
fn every_step_happens_once_and_in_order() {
    let w = world();
    let unknown = w.seed(8);
    assert_eq!(w.vrf.try_prove(&unknown, &w.sign(&unknown)), Err(Ok(Error::UnknownDraw)));
    assert_eq!(w.vrf.try_finish(&unknown, &w.drand(ROUND)), Err(Ok(Error::UnknownDraw)));
    assert_eq!(w.vrf.try_number(&unknown, &1, &2), Err(Ok(Error::UnknownDraw)));
    assert_eq!((w.vrf.value(&unknown), w.vrf.get_draw(&unknown)), (None, None));

    let id = w.draw(1);
    assert_eq!(w.vrf.try_finish(&id, &w.drand(ROUND)), Err(Ok(Error::NotProved)));
    let round = w.vrf.prove(&id, &w.sign(&id));
    // A later ledger would name another round. The first one stays.
    w.env.ledger().set_timestamp(w.env.ledger().timestamp() + 60);
    assert_eq!(w.vrf.try_prove(&id, &w.sign(&id)), Err(Ok(Error::AlreadyProved)));
    assert_eq!(w.vrf.get_draw(&id).unwrap().round, Some(round));
    let value = w.vrf.finish(&id, &w.drand(ROUND));
    assert_eq!(w.vrf.try_finish(&id, &w.drand(ROUND)), Err(Ok(Error::AlreadyFinished)));
    assert_eq!(w.vrf.try_finish(&id, &None), Err(Ok(Error::AlreadyFinished)));
    assert_eq!(w.vrf.value(&id), Some(value));
}

#[test]
fn only_drands_signature_for_that_round_finishes() {
    let w = world();
    let id = w.draw(1);
    let proof = w.sign(&id);
    let round = w.vrf.prove(&id, &proof);
    assert_eq!(w.vrf.try_finish(&id, &None), Err(Ok(Error::RoundNotPosted)));
    let mut bent = drand(ROUND).1;
    bent[95] ^= 1;
    let bent = Some(BytesN::from_array(&w.env, &bent));
    let ours = Some(w.sign_as(&w.secret, &id, lathra_beacon::DST));
    for wrong in [w.drand(3), w.drand(0), bent, ours, Some(proof.clone())] {
        assert_eq!(w.vrf.try_finish(&id, &wrong), Err(Ok(Error::InvalidRoundSignature)));
        assert_eq!(w.vrf.try_check(&id, &proof, &round, &wrong.unwrap()), Err(Ok(Error::InvalidRoundSignature)));
    }
    assert_eq!(w.vrf.value(&id), None);
    w.vrf.finish(&id, &w.drand(ROUND));
}

#[test]
fn a_round_on_the_beacon_gives_the_same_value() {
    let w = world();
    let id = w.draw(1);
    let proof = w.sign(&id);
    let round = w.vrf.prove(&id, &proof);
    w.beacon.submit(&round, &w.drand(ROUND).unwrap());
    assert_eq!(w.vrf.finish(&id, &None), w.vrf.check(&id, &proof, &round, &w.drand(ROUND).unwrap()));
}

#[test]
fn the_round_is_nine_to_twelve_seconds_ahead() {
    let w = world();
    let start = w.env.ledger().timestamp();
    for n in 0..30u8 {
        let now = start + n as u64;
        w.env.ledger().set_timestamp(now);
        let id = w.draw(n);
        let round = w.vrf.prove(&id, &w.sign(&id));
        assert_eq!(round, w.beacon.current_round() + LEAD_ROUNDS);
        let ahead = w.vrf.round_at(&id).unwrap() - now;
        assert!((10..=12).contains(&ahead), "{ahead} s");
    }
}

#[test]
fn proofs_of_another_library_fit() {
    let (w, v) = (world(), fixture("vrf/vectors.json"));
    let key = w.vrf.key();
    for p in v["proofs"].as_array().unwrap() {
        let id = BytesN::from_array(&w.env, &hex(&p["id"]));
        let proof = BytesN::from_array(&w.env, &hex(&p["proof"]));
        assert_eq!(w.sign(&id), proof);
        assert!(w.env.as_contract(&w.vrf.address, || is_proof(&w.env, key.clone(), &id, &proof)));
    }
}

#[test]
fn a_proof_by_another_key_or_for_something_else_is_refused() {
    let w = world();
    let (id, other_callers) = (w.draw(1), w.draw(1));
    let own = w.sign(&id).to_array();
    let changed = |byte: usize, bits: u8| {
        let mut p = own;
        p[byte] ^= bits;
        BytesN::from_array(&w.env, &p)
    };
    let mut other_key = w.secret;
    other_key[31] ^= 1;
    let mut infinity = [0; 96];
    infinity[0] = 0x40;
    let wrong = [
        w.sign_as(&other_key, &id, DST),
        w.sign(&other_callers),
        w.sign_as(&w.secret, &id, lathra_beacon::DST),
        (-w.g1(own)).to_bytes(),
        BytesN::from_array(&w.env, &infinity),
        changed(0, 0x80),
        changed(0, 0x40),
        changed(0, 0x20),
    ];
    let (round, sig) = (drand(ROUND).0, w.drand(ROUND).unwrap());
    for proof in wrong {
        assert_eq!(w.vrf.try_prove(&id, &proof), Err(Ok(Error::InvalidProof)));
        assert_eq!(w.vrf.try_check(&id, &proof, &round, &sig), Err(Ok(Error::InvalidProof)));
    }
    // One bit off is off the curve: there the host itself stops the call.
    assert!(w.vrf.try_prove(&id, &changed(95, 1)).is_err());
    assert_eq!(w.vrf.get_draw(&id).unwrap().proof, None);
    w.vrf.prove(&id, &w.sign(&id));
}

/// (0, 2) is on the curve and has order 3, so a proof plus it satisfies the pairing
/// equation as well. If such points passed, an id would have three proofs and values.
#[test]
fn a_point_outside_the_subgroup_is_refused() {
    let w = world();
    let id = w.draw(1);
    let bls = w.env.crypto().bls12_381();
    let mut order_three = [0; 96];
    order_three[95] = 2;
    let shifted = bls.g1_add(&w.g1(w.sign(&id).to_array()), &w.g1(order_three));
    assert!(bls.g1_is_on_curve(&shifted) && !bls.g1_is_in_subgroup(&shifted));
    assert_eq!(w.vrf.try_prove(&id, &shifted.to_bytes()), Err(Ok(Error::InvalidProof)));
    assert_eq!(w.vrf.try_prove(&id, &w.g1(order_three).to_bytes()), Err(Ok(Error::InvalidProof)));
}

/// x and x + p are the same field element. If both were read, one proof would have
/// two encodings, so two hashes and two values.
#[test]
fn a_second_encoding_of_the_right_proof_is_refused() {
    let w = world();
    let plus_p = |coordinate: &[u8]| {
        let (mut out, mut carry) = ([0u8; 48], 1u16); // p = 2 * FP_HALF + 1
        for i in (0..48).rev() {
            let sum = coordinate[i] as u16 + 2 * consts::FP_HALF[i] as u16 + carry;
            out[i] = sum as u8;
            carry = sum >> 8;
        }
        assert_eq!(carry, 0);
        out
    };
    let mut tried = [0; 2];
    for n in 0..40u8 {
        let id = w.draw(n);
        let own = w.sign(&id).to_array();
        for half in 0..2 {
            let mut proof = own;
            proof[half * 48..][..48].copy_from_slice(&plus_p(&own[half * 48..][..48]));
            if proof[0] & 0xe0 == 0 {
                tried[half] += 1; // x + p stays below the flags for about one x in four
                assert!(w.vrf.try_prove(&id, &BytesN::from_array(&w.env, &proof)).is_err());
            }
        }
        w.vrf.prove(&id, &BytesN::from_array(&w.env, &own));
    }
    assert!(tried[0] >= 1 && tried[1] == 40, "{tried:?}");
}

#[test]
fn numbers_stay_in_their_range() {
    let w = world();
    let id = w.draw(1);
    w.vrf.prove(&id, &w.sign(&id));
    let value = w.vrf.finish(&id, &w.drand(ROUND));
    assert_eq!(w.vrf.try_number(&id, &5, &4), Err(Ok(Error::EmptyRange)));
    assert_eq!(w.vrf.number(&id, &7, &7), 7);
    assert_eq!(w.vrf.number(&id, &u64::MAX, &u64::MAX), u64::MAX);
    assert_eq!(w.vrf.number(&id, &0, &u64::MAX), u64::from_be_bytes(value.to_array()[24..].try_into().unwrap()));

    // Against the host's own 256-bit arithmetic, up to the widest range.
    let widths = [(0, 1), (1, 100), (1, 6), (0, u64::MAX), (1, u64::MAX), (u64::MAX - 9, u64::MAX), (3, 1 << 40)];
    for n in 0..200u8 {
        let value = w.sha(&[&[n]]);
        let big = U256::from_be_bytes(&w.env, value.as_ref());
        for (min, max) in widths {
            let span = U256::from_u128(&w.env, (max - min) as u128 + 1);
            let expected = min + big.rem_euclid(&span).to_u128().unwrap() as u64;
            assert_eq!(in_range(&value, min, max), expected);
            assert!((min..=max).contains(&expected));
        }
    }
    let ones = BytesN::from_array(&w.env, &[0xff; 32]);
    assert_eq!((in_range(&ones, 0, u64::MAX), in_range(&ones, 1, u64::MAX)), (u64::MAX, 1));
}

#[test]
fn an_unusable_key_is_refused_at_deployment() {
    let deploy = |key: [u8; 192]| {
        catch_unwind(move || {
            let env = quiet();
            let beacon = env.register(Beacon, ());
            env.register(Vrf, (BytesN::from_array(&env, &key), beacon));
        })
    };
    let v = fixture("vrf/vectors.json");
    assert!(deploy(hex(&v["public_key"])).is_ok());
    let mut infinity = [0; 192];
    infinity[0] = 0x40;
    assert!(deploy(infinity).is_err());
    assert!(deploy([0; 192]).is_err());
    assert!(deploy(hex(&v["g2_outside_the_subgroup"])).is_err());
}

#[test]
fn the_clock_is_the_beacons() {
    assert_eq!((GENESIS, PERIOD), (lathra_beacon::GENESIS, lathra_beacon::PERIOD));
}
