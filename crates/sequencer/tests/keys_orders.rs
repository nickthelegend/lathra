//! Enclave keys: the hybrid signature the contract checks, the quote binding,
//! and sealed orders (cross-checked with @lathra/sdk's sealOrder).
use lathra_sequencer::{
    digest,
    keys::{message_aad, order_aad, seal, seal_order, EnclaveKeys, Line, MESSAGE_INFO, PQ_CONTEXT},
    perps::{Kind, Order, Side},
};
use ml_dsa::{EncodedSignature, EncodedVerifyingKey, MlDsa65, Signature, VerifyingKey};

fn keys() -> EnclaveKeys {
    EnclaveKeys::from_seeds([1; 32], [2; 32], [3; 32])
}

#[test]
fn the_ml_dsa_key_matches_noble_post_quantum_for_the_same_seed() {
    // packages/sdk/test/unit/pq.test.ts: ml_dsa65.keygen([2;32]) public key, first 16 bytes
    assert_eq!(hex::encode(&keys().pq_public[..16]), "0a41f2500f7e596301af6e292029162b");
    assert_eq!(keys().pq_public.len(), 1952);
}

#[test]
fn hybrid_signatures_verify_with_both_keys() {
    let k = keys();
    let d = [7u8; 32];
    let sig = k.sign_hybrid(&d);
    assert_eq!(sig.pq.len(), 3309);
    let vk = ed25519_dalek::VerifyingKey::from_bytes(&k.ed_public).unwrap();
    use ed25519_dalek::Verifier;
    vk.verify(&d, &ed25519_dalek::Signature::from_bytes(&sig.ed)).unwrap();
    let pk = VerifyingKey::<MlDsa65>::decode(&EncodedVerifyingKey::<MlDsa65>::try_from(k.pq_public.as_slice()).unwrap());
    let s = Signature::<MlDsa65>::decode(&EncodedSignature::<MlDsa65>::try_from(sig.pq.as_slice()).unwrap()).unwrap();
    assert!(pk.verify_with_context(&d, PQ_CONTEXT, &s));
    assert!(!pk.verify_with_context(&[8u8; 32], PQ_CONTEXT, &s));
    assert!(!pk.verify_with_context(&d, b"other", &s));
}

#[test]
fn report_data_binds_all_three_keys() {
    let k = keys();
    let rd = k.report_data();
    assert_eq!(rd[..32], digest::enclave_binding(&k.ed_public, &k.pq_public));
    assert_eq!(rd[32..], digest::order_key_binding(&k.order_public));
    let other = EnclaveKeys::from_seeds([1; 32], [9; 32], [3; 32]);
    assert_ne!(other.report_data()[..32], rd[..32], "a different ML-DSA key changes the binding");
}

fn order() -> Order {
    Order {
        side: Side::Long,
        kind: Kind::Limit,
        size: 250,
        limit: Some(119_500),
        leverage: 5,
    }
}

const TRADER: &str = "GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS";

#[test]
fn a_sealed_order_opens_only_for_its_market_and_trader() {
    let k = keys();
    let pt = serde_json::to_vec(&order()).unwrap();
    let aad = order_aad("m1", TRADER);
    let env = seal_order(&k.order_public, &pt, &aad, [4; 32], [5; 12]);
    assert_eq!(k.open_order(&env, &aad).unwrap(), pt);
    assert!(k.open_order(&env, &order_aad("m2", TRADER)).is_err());
    assert!(k
        .open_order(&env, &order_aad("m1", "GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z"))
        .is_err());
    let mut tampered = env.clone();
    tampered.ct[0] ^= 1;
    assert!(k.open_order(&tampered, &aad).is_err());
    let other = EnclaveKeys::from_seeds([1; 32], [2; 32], [6; 32]);
    assert!(other.open_order(&env, &aad).is_err(), "sealed to one enclave, opaque to another");
}

#[test]
fn sealed_order_matches_the_sdk_vector() {
    let k = keys();
    let pt = br#"{"side":"long","kind":"limit","size":250,"limit":119500,"leverage":5}"#;
    let env = seal_order(&k.order_public, pt, &order_aad("m1", TRADER), [4; 32], [5; 12]);
    // both values come from packages/sdk/test/unit/orders.test.ts (noble x25519 + hkdf + chacha20poly1305)
    assert_eq!(hex::encode(k.order_public), "5dfedd3b6bd47f6fa28ee15d969d5bb0ea53774d488bdaf9df1c6e0124b3ef22");
    assert_eq!(
        hex::encode(&env.ct),
        "a07a69baa1230e44880fb71a226b868ea3787d6b20fcca0ee6b811f4a0bc5557ece8961beaa8d522a938978f3e3d2900775a87c01a6f79da9014e1e103828745a8188b679c97a673d159fa0663424a2005223b76f5"
    );
    let o: Order = serde_json::from_slice(&k.open_order(&env, &order_aad("m1", TRADER)).unwrap()).unwrap();
    assert_eq!(o, order());
}

/// packages/sdk/test/unit/lathra.test.ts seals the same message with the same keys.
#[test]
fn a_sealed_message_matches_the_sdk_and_opens_only_where_it_belongs() {
    let k = keys();
    let mut pt = br#"{"bid":"7.5"}"#.to_vec();
    pt.resize(256, b' ');
    let session = "00000000000000ff";
    let env = seal(&k.order_public, &pt, MESSAGE_INFO, &message_aad(session, TRADER), [4; 32], [5; 12]);
    assert_eq!(hex::encode(env.hash()), "90cc5f66a2112b4d58f17024c42d432ab858f6c504e6d1595de1dd9ee9deab43");
    let v: serde_json::Value = serde_json::from_slice(&k.open_message(&env, session, TRADER).unwrap()).unwrap();
    assert_eq!(v["bid"], "7.5", "the spaces behind it are JSON too");
    assert!(k.open_message(&env, "00000000000000fe", TRADER).is_err());
    assert!(k.open_message(&env, session, "GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z").is_err());
    assert!(k.open_order(&env, &message_aad(session, TRADER)).is_err(), "a message is not an order");
}

/// `session_id_for` of the practice hub on testnet gives the same number.
#[test]
fn a_session_has_the_number_the_contract_will_give_it() {
    assert_eq!(format!("{:016x}", digest::session_id(TRADER, &[1; 32]).unwrap()), "94a94c5ee2a833bc");
}

// The same inputs as packages/sdk/test/unit/seal.test.ts "a line".
#[test]
fn a_line_matches_the_sdk_and_opens_in_order_only() {
    let k = keys();
    let mine = x25519_dalek::PublicKey::from(&x25519_dalek::StaticSecret::from([4; 32]));
    let line = || k.line(&hex::encode(mine.as_bytes()), "00000000000000aa", "0f0f").unwrap();
    let (mut player, mut machine) = line();
    let said = r#"{"type":"taken","bid":"12.5"}"#;
    let one = |line: &mut Line, text: &str| {
        let mut pieces = line.seal(text);
        assert_eq!(pieces.len(), 1);
        pieces.remove(0)
    };
    let first = one(&mut machine, said);
    let second = one(&mut machine, r#"{"type":"bidder"}"#);
    assert_eq!((first.len(), second.len()), (8224, 8224), "a longer answer looks the same");
    assert_eq!(hex::encode(digest::sha256(&[first.as_bytes()])), "fd352109edbf92787688365f829a1a0e331d980566b676c25fb505a102dade7a");
    let (mut p, mut m) = line();
    assert!(m.open(&second).is_err(), "one that comes too early");
    assert_eq!(line().1.open(&first).unwrap().unwrap().trim_end(), said);
    assert!(p.open(&first).is_err(), "each side has its own key, so nothing can be sent back");
    let up = one(&mut player, "{}");
    assert_eq!(line().0.open(&up).unwrap().unwrap().trim_end(), "{}");
    assert!(k.line(&hex::encode(mine.as_bytes()), "00000000000000aa", "0f0e").unwrap().0.open(&up).is_err(), "another socket has another key");
    // a long text in several pieces of the same size, whatever letter they part; and never more than three from a player
    let long = "é".repeat(5000);
    let pieces = line().0.seal(&long);
    assert!(pieces.len() == 3 && pieces.iter().all(|p| p.len() == 8224));
    let mut p = line().0;
    let heard: Vec<_> = pieces.iter().map(|x| p.open(x).unwrap()).collect();
    assert!(heard[0].is_none() && heard[1].is_none());
    assert_eq!(heard[2].as_deref().unwrap().trim_end(), long);
    let mut p = line().0;
    assert!(line().0.seal(&"x".repeat(12_286)).iter().map(|x| p.open(x)).last().unwrap().is_err(), "a fourth piece");
    assert!(line().0.open("00").is_err(), "a piece has one size");
    assert!(k.line(&"00".repeat(32), "00000000000000aa", "0f0f").is_err());
    assert!(k.line("abc", "00000000000000aa", "0f0f").is_err());
}
