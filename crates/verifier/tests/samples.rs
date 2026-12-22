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
    let event = |imr, digest: [u8; 48], name: &str| Event { imr, event_type: DSTACK_EVENT, digest: hex::encode(digest), event: name.into(), event_payload: String::new() };
    let events = vec![event(3, d1, "app-id"), event(2, d2, "other"), event(3, d2, "system-ready")];
    let mut r = [0u8; 48];
    for d in [d1, d2] {
        let mut h = Sha384::new();
        h.update(r);
        h.update(d);
        r = h.finalize().into();
    }
    assert_eq!(replay_rtmr(&events, 3).unwrap(), r);
}

/// A real TDX machine's answer, from dstack's repository (fixtures/dstack/README.md): its log and its quote's RTMR3.
fn real_machine() -> (Vec<Event>, [u8; 48]) {
    let file = format!("{}/../../fixtures/dstack/tdx-lite-getquote.json", env!("CARGO_MANIFEST_DIR"));
    let answer: serde_json::Value = serde_json::from_slice(&std::fs::read(file).unwrap()).unwrap();
    let quote = hex::decode(answer["quote"].as_str().unwrap()).unwrap();
    let events = serde_json::from_str(answer["event_log"].as_str().unwrap()).unwrap();
    (events, td_fields(&quote).unwrap().rtmrs[3])
}

/// What an attacker who hands over the log can do: the digests stay, so the quote's RTMR3 still adds up.
fn refused(change: impl FnOnce(&mut Vec<Event>)) -> String {
    let (mut events, rtmr3) = real_machine();
    change(&mut events);
    assert_eq!(replay_rtmr(&events, 3).unwrap(), rtmr3, "this attack must not change a digest");
    compose_hash_from_event_log(&events, &rtmr3).unwrap_err().to_string()
}
fn compose(events: &mut [Event]) -> &mut Event {
    events.iter_mut().find(|e| e.imr == 3 && e.event == "compose-hash").unwrap()
}

#[test]
fn a_real_machines_compose_hash_is_read_from_its_log() {
    let (events, rtmr3) = real_machine();
    let hash = compose_hash_from_event_log(&events, &rtmr3).unwrap().unwrap();
    assert_eq!(hash, "60618cd0c23d15d921b788b8fc3a0d024ac72295185da3ba41d5a065bc7aa833");
    assert!(compose_hash_from_event_log(&events, &[0u8; 48]).unwrap_err().to_string().contains("does not replay"));
}

#[test]
fn a_false_compose_hash_under_the_real_digest_is_refused() {
    let e = refused(|log| compose(log).event_payload = "c0".repeat(32));
    assert_eq!(e, "the event \"compose-hash\" shows a value its digest was not made from");
}

#[test]
fn the_compose_hash_cannot_be_hidden_or_borrowed_from_another_event() {
    // another event under the name compose-hash
    let e = refused(|log| {
        compose(log).event = "app-hash".into();
        log.iter_mut().find(|e| e.event == "app-id").unwrap().event = "compose-hash".into();
    });
    assert!(e.contains("shows a value its digest was not made from"), "{e}");
    // an event that says it is not dstack's, so that nobody looks at its payload
    let e = refused(|log| compose(log).event_type = 3);
    assert!(e.contains("unknown kind of event"), "{e}");
}

#[test]
fn the_same_signed_bytes_cut_in_another_place_are_refused() {
    use sha2_full::{Digest, Sha384};
    // dstack hashes type:name:payload. With a ':' among the payload's bytes, one digest fits two readings.
    let digest: [u8; 48] = Sha384::digest([&DSTACK_EVENT.to_le_bytes()[..], b":compose-hash:a:b"].concat()).into();
    let rtmr3: [u8; 48] = Sha384::new().chain_update([0u8; 48]).chain_update(digest).finalize().into();
    let read = |name: &str, payload: &[u8]| {
        let e = Event { imr: 3, event_type: DSTACK_EVENT, digest: hex::encode(digest), event: name.into(), event_payload: hex::encode(payload) };
        compose_hash_from_event_log(&[e], &rtmr3)
    };
    assert_eq!(read("compose-hash", b"a:b").unwrap(), Some(hex::encode(b"a:b")));
    // read this way there would be no compose-hash, and a program's own event could take its place
    assert!(read("compose-hash:a", b"b").unwrap_err().to_string().contains("holds a ':'"));
}

#[test]
fn a_second_compose_hash_is_refused() {
    use sha2_full::{Digest, Sha384};
    let (mut events, rtmr3) = real_machine();
    let again = compose(&mut events).clone();
    events.push(again.clone());
    let longer: [u8; 48] = Sha384::new().chain_update(rtmr3).chain_update(hex::decode(&again.digest).unwrap()).finalize().into();
    assert!(compose_hash_from_event_log(&events, &longer).unwrap_err().to_string().contains("more than one compose-hash"));
}

#[test]
fn the_newer_json_digest_is_understood_too() {
    use sha2_full::{Digest, Sha384};
    // sha384 of {"name":"compose-hash","payload":"abcd","type":134217729}, the example in dstack's own test, computed with Python
    let digest = "9dde1673f544faa94b921825209593ddde08d0baf9cd6990175dffaf3081f1bb10311d56de189491feb33842a050ad7b";
    let events = [Event { imr: 3, event_type: DSTACK_EVENT, digest: digest.into(), event: "compose-hash".into(), event_payload: "abcd".into() }];
    let rtmr3: [u8; 48] = Sha384::new().chain_update([0u8; 48]).chain_update(hex::decode(digest).unwrap()).finalize().into();
    assert_eq!(compose_hash_from_event_log(&events, &rtmr3).unwrap().as_deref(), Some("abcd"));
}
