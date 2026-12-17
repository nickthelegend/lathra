//! Digests (cross-checked with @lathra/sdk, whose digest matched the deployed
//! contract's `settle_digest` on testnet), drand verification on real rounds,
//! and the TEE gate.
use lathra_sequencer::{digest, drand, tee};

const HUB: &str = "CBK7S5M6GR3HXPLIQNEQSUDLYARDIVUIEWRTTEUQVKWNM2FY4SIHPG6L"; // the SDK vectors' hub id
const PASS: &str = "Test SDF Network ; September 2015";

fn ctx() -> digest::Ctx {
    digest::Ctx {
        network_id: digest::network_id(PASS),
        hub: digest::contract_id_bytes(HUB).unwrap(),
    }
}

const MARK: digest::Mark = digest::Mark {
    price: 11_911_057_307_404,
    timestamp: 1_797_510_000,
};

// The same inputs as packages/sdk/test/unit/digest.test.ts "cross-language vectors (v2)".
#[test]
fn settle_digest_matches_the_sdk_vector() {
    let d = digest::settle_digest(&ctx(), 7, 1, 1_797_500_000, &[9; 32], &MARK, &[7; 32], &[150_000_000, 50_000_000]);
    assert_eq!(hex::encode(d), "dc79e111081bf66eec69f56a6e45cd1da9dd800df625a291fad85f305d3ac5e0");
}

#[test]
fn checkpoint_digest_and_binding_match_the_sdk_vectors() {
    let d = digest::checkpoint_digest(&ctx(), 7, 1, 1_797_500_000, &[9; 32], &MARK);
    assert_eq!(hex::encode(d), "ba57be9027bcfed76a493646725ea63a8576fe7ed124d6802336039f3d41e9d7");
    assert_eq!(
        hex::encode(digest::enclave_binding(&[1u8; 32], &[2u8; 1952])),
        "28aece8aba14f357b76f145100376315d7ff21fc56607a1cf91bbca66d03955c"
    );
    let rd = digest::report_data(&[1u8; 32], &[2u8; 1952], &[3u8; 32]);
    assert_eq!(rd[32..], digest::order_key_binding(&[3u8; 32]));
}

#[test]
fn rejects_a_non_contract_hub() {
    assert!(digest::contract_id_bytes("GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS").is_err());
}

fn rounds() -> Vec<drand::Round> {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/drand/quicknet.json")).unwrap();
    let v: serde_json::Value = serde_json::from_str(&raw).unwrap();
    v["rounds"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| serde_json::from_value(r.clone()).unwrap())
        .collect()
}

#[test]
fn verifies_real_quicknet_rounds() {
    for r in rounds() {
        let rnd = drand::verify(&r).unwrap();
        assert_eq!(hex::encode(rnd), r.randomness);
    }
}

#[test]
fn rejects_a_signature_from_another_round() {
    let rs = rounds();
    let mut bad = rs[0].clone();
    bad.signature = rs[1].signature.clone();
    bad.randomness = rs[1].randomness.clone();
    assert!(drand::verify(&bad).unwrap_err().to_string().contains("BLS check"));
}

#[test]
fn round_clock_matches_the_contract() {
    assert_eq!(drand::round_at(drand::GENESIS - 1), 0);
    assert_eq!(drand::round_at(drand::GENESIS), 1);
    assert_eq!(drand::round_at(drand::round_time(34_901_231)), 34_901_231);
}

#[test]
fn no_dstack_socket_means_setup_required() {
    // this machine has no TDX guest agent
    let e = tee::find_socket(None).unwrap_err();
    assert!(e.starts_with("Setup required: no TDX quote (run on Phala Cloud TDX)"), "{e}");
    let e = tee::find_socket(Some("/nonexistent/dstack.sock")).unwrap_err();
    assert!(e.contains("Setup required"));
}

#[test]
fn the_dstack_simulator_is_refused() {
    std::env::set_var("DSTACK_SIMULATOR_ENDPOINT", "http://127.0.0.1:8090");
    let e = tee::find_socket(Some("/")).unwrap_err();
    std::env::remove_var("DSTACK_SIMULATOR_ENDPOINT");
    assert!(e.contains("not Intel-signed"), "{e}");
}

#[test]
fn parses_http_bodies() {
    let (s, b) = tee::parse_http_response(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello").unwrap();
    assert_eq!((s, b.as_slice()), (200, b"hello".as_slice()));
    let (s, b) =
        tee::parse_http_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n").unwrap();
    assert_eq!((s, b.as_slice()), (200, b"abcde".as_slice()));
    let (s, _) = tee::parse_http_response(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n").unwrap();
    assert_eq!(s, 404);
    assert!(tee::parse_http_response(b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\n\r\nshort").is_err());
}

#[test]
fn a_quote_must_carry_our_report_data() {
    let q = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/dcap/tdx_quote")).unwrap();
    let mut theirs = [0u8; 64];
    theirs.copy_from_slice(&q[48 + 520..48 + 584]);
    tee::check_quote_shape(&q, &theirs).unwrap();
    let ours = digest::report_data(&[1u8; 32], &[2u8; 1952], &[3u8; 32]);
    assert!(tee::check_quote_shape(&q, &ours).unwrap_err().to_string().contains("does not match"));
    let mut sgx = q.clone();
    sgx[4] = 0;
    assert!(tee::check_quote_shape(&sgx, &theirs).is_err());
}
