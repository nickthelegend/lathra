//! dcap-qvl's full verification on the vendored Intel-signed samples, at a
//! time inside each sample's collateral validity.
use lathra_verifier::*;

fn read(f: &str) -> Vec<u8> {
    std::fs::read(format!("{}/../../fixtures/dcap/{f}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

#[test]
fn v4_sample_passes_tcb_and_crl_checks() {
    let c = parse_collateral(&String::from_utf8(read("tdx_quote_collateral.json")).unwrap()).unwrap();
    // 2025-07-01: between the collateral's issueDate and nextUpdate
    let r = verify_offchain(&read("tdx_quote"), &c, 1_751_328_000, None).unwrap();
    assert_eq!(r.measurement, "8ef444fda246f7e0d5f9a3ba0a2822ae0be7dbec5e321277d03b73b198fa2545");
    assert!(!r.tcb_status.is_empty());
    println!("v4 sample TCB status: {} {:?}", r.tcb_status, r.advisory_ids);
}

#[test]
fn outdated_sample_has_no_matching_tcb_level() {
    // The "outdated" sample's platform TCB is below every level in its own TCB
    // Info (dcap-qvl's own test needs danger-allow-tcb-override to pass it).
    // The on-chain check (signatures + PCK chain) still accepts this quote;
    // only this off-chain TCB check catches it. That is the split we document.
    let c = parse_collateral(&String::from_utf8(read("tdx_quote_outdated_collateral.json")).unwrap()).unwrap();
    // 2026-03-01: inside that collateral's window
    let e = verify_offchain(&read("tdx_quote_outdated"), &c, 1_772_323_200, None).unwrap_err();
    assert!(format!("{e:#}").contains("No matching TCB level"), "{e:#}");
}

#[test]
fn expired_collateral_is_rejected() {
    let c = parse_collateral(&String::from_utf8(read("tdx_quote_collateral.json")).unwrap()).unwrap();
    // 2026-12-17: the sample's TCB Info expired in July 2025
    assert!(verify_offchain(&read("tdx_quote"), &c, 1_797_465_600, None).is_err());
}

#[test]
fn a_tampered_quote_fails_off_chain_too() {
    let c = parse_collateral(&String::from_utf8(read("tdx_quote_collateral.json")).unwrap()).unwrap();
    let mut q = read("tdx_quote");
    q[48 + 136] ^= 1;
    assert!(verify_offchain(&q, &c, 1_751_328_000, None).is_err());
}

#[test]
fn key_binding_is_reported() {
    let c = parse_collateral(&String::from_utf8(read("tdx_quote_collateral.json")).unwrap()).unwrap();
    let keys = EnclaveKeys { session_key: [1u8; 32], pq_key: vec![2u8; 1952], order_key: [3u8; 32] };
    let r = verify_offchain(&read("tdx_quote"), &c, 1_751_328_000, Some(&keys)).unwrap();
    // Intel's sample quote binds none of our keys
    assert_eq!(r.keys_bound, Some(false));
}

#[test]
fn binding_matches_the_sequencer_and_contract_vector() {
    // same vector as crates/sequencer/tests/digest_drand_tee.rs and the SDK's digest test
    let b = enclave_binding(&[1u8; 32], &[2u8; 1952]);
    assert_eq!(hex::encode(b), "28aece8aba14f357b76f145100376315d7ff21fc56607a1cf91bbca66d03955c");
}

#[test]
fn rtmr_replay_extends_with_sha384() {
    use sha2_full::{Digest, Sha384};
    let d1 = [1u8; 48];
    let d2 = [2u8; 48];
    let events = vec![
        Event { imr: 3, digest: hex::encode(d1), event: "app-id".into(), event_payload: "aa".into() },
        Event { imr: 2, digest: hex::encode(d2), event: "other".into(), event_payload: String::new() },
        Event { imr: 3, digest: hex::encode(d2), event: "compose-hash".into(), event_payload: "c0ffee".into() },
    ];
    let mut r = [0u8; 48];
    for d in [d1, d2] {
        let mut h = Sha384::new();
        h.update(r);
        h.update(d);
        r = h.finalize().into();
    }
    assert_eq!(replay_rtmr(&events, 3).unwrap(), r);
    assert_eq!(compose_hash_from_event_log(&events, &r).unwrap().as_deref(), Some("c0ffee"));
    assert!(compose_hash_from_event_log(&events, &[0u8; 48]).is_err());
}
