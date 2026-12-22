//! Asking the dstack guest agent for a quote (v1 and v0), what is refused, and
//! that the shipped build has no rehearsal switch.
//!
//! The guest agent here is a socket in this file that answers with prepared
//! bytes, so that it can also answer wrongly. The real agent code, dstack's own
//! simulator, runs in CI (.github/workflows/phala.yml).
use lathra_sequencer::tee::{self, Trust};
use serde::Serialize;
use sha2::{Digest, Sha384};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const V4: &str = "tdx_quote";
const V5: &str = "tdx_quote_outdated";

fn sample(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/../../fixtures/dcap/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()
}

/// What dstack's simulator does by default: a stored Intel quote with our report data
/// written over the original. Its signature no longer matches.
fn patched(report_data: &[u8; 64]) -> Vec<u8> {
    let mut q = sample(V4);
    q[48 + 520..48 + 584].copy_from_slice(report_data);
    q
}

struct Bin(Vec<u8>);
impl Serialize for Bin {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_bytes(&self.0)
    }
}

#[derive(Serialize)]
struct Ev {
    imr: u32,
    event_type: u32,
    digest: Bin,
    event: &'static str,
    event_payload: Bin,
}
#[derive(Serialize)]
struct Data {
    #[serde(skip_serializing_if = "Option::is_none")]
    quote: Option<Vec<u8>>,
    event_log: Vec<Ev>,
}
#[derive(Serialize)]
struct Platform {
    kind: &'static str,
    data: Data,
}
#[derive(Serialize)]
struct Doc {
    version: u64,
    platform: Platform,
}

/// A v1 attestation as dstack encodes it: the quote as a list of numbers, digests as byte strings.
fn v1_doc(kind: &'static str, quote: Option<Vec<u8>>) -> Vec<u8> {
    let event_log = vec![Ev { imr: 3, event_type: 0x0800_0001, digest: Bin(vec![7; 48]), event: "compose-hash", event_payload: Bin(vec![9; 32]) }];
    rmp_serde::to_vec_named(&Doc { version: 1, platform: Platform { kind, data: Data { quote, event_log } } }).unwrap()
}

fn http(status: &str, kind: &str, body: String) -> String {
    format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n\r\n{body}", body.len())
}
fn v1_answer(doc: &[u8]) -> String {
    http("200 OK", "application/json", serde_json::json!({ "attestation": hex::encode(doc), "boottime_gpu_evidence": [] }).to_string())
}
fn no_such_page() -> String {
    http("404 Not Found", "text/html; charset=utf-8", "<!DOCTYPE html><title>404 Not Found</title>".into())
}

/// Serves each path its answer on a fresh socket and returns the socket's path.
fn agent(name: &str, answers: Vec<(&'static str, String)>) -> String {
    let path = std::env::temp_dir().join(format!("lathra-{}-{name}.sock", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let listener = tokio::net::UnixListener::bind(&path).unwrap();
    tokio::spawn(async move {
        loop {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = s.read(&mut buf).await.unwrap();
            let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap().to_string();
            let path = line.split(' ').nth(1).unwrap().to_string();
            let answer = answers.iter().find(|(p, _)| *p == path).map(|(_, a)| a.clone()).unwrap_or_else(no_such_page);
            s.write_all(answer.as_bytes()).await.unwrap();
        }
    });
    path.to_str().unwrap().to_string()
}

const RD: [u8; 64] = [0x5a; 64];

/// Answers recorded from real Intel TDX machines (fixtures/dstack/README.md).
#[tokio::test]
async fn recorded_answers_of_real_machines_are_read() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/dstack");
    for (name, path, file, api) in [
        ("real-v1", "/v1/Attest", "tdx-lite-v1-attest.json", "v1 Attest"),
        ("real-v0", "/GetQuote", "tdx-lite-getquote.json", "v0 GetQuote"),
    ] {
        let answer = std::fs::read_to_string(format!("{dir}/{file}")).unwrap();
        let s = agent(name, vec![(path, http("200 OK", "application/json", answer))]);
        let got = tee::get_quote(&s, &[0x42; 64]).await.unwrap();
        assert_eq!(got.api, api);
        Trust::Intel.check_signer(&got.quote).unwrap();
        // the boot events add up to the RTMR3 inside the signed quote
        let log: Vec<serde_json::Value> = serde_json::from_str(&got.event_log).unwrap();
        let mut rtmr3 = [0u8; 48];
        for e in log.iter().filter(|e| e["imr"] == 3) {
            let digest = hex::decode(e["digest"].as_str().unwrap()).unwrap();
            rtmr3 = Sha384::new().chain_update(rtmr3).chain_update(digest).finalize().into();
        }
        assert_eq!(rtmr3[..], got.quote[48 + 472..48 + 520], "{name}");
        assert!(log.iter().any(|e| e["event"] == "compose-hash"));
    }
}

#[tokio::test]
async fn v1_attest_gives_the_quote_and_the_event_log() {
    let q = patched(&RD);
    let s = agent("v1", vec![("/v1/Attest", v1_answer(&v1_doc("tdx", Some(q.clone()))))]);
    let got = tee::get_quote(&s, &RD).await.unwrap();
    assert_eq!((got.api, &got.quote), ("v1 Attest", &q));
    // the same JSON v0 returns, so lathra-verifier reads both
    let log: serde_json::Value = serde_json::from_str(&got.event_log).unwrap();
    assert_eq!(log[0]["event"], "compose-hash");
    assert_eq!(log[0]["digest"], "07".repeat(48));
    assert_eq!(log[0]["event_payload"], "09".repeat(32));
    // the whole answer is kept for dstack's own verifier
    assert_eq!(got.evidence, serde_json::json!({ "attestation": hex::encode(v1_doc("tdx", Some(q))) }));
}

#[tokio::test]
async fn an_older_guest_agent_is_asked_through_v0() {
    let q = patched(&RD);
    let body = serde_json::json!({ "quote": hex::encode(&q), "event_log": "[]", "report_data": hex::encode(RD), "vm_config": "{}" });
    let s = agent("v0", vec![("/GetQuote", http("200 OK", "application/json", body.to_string()))]);
    let got = tee::get_quote(&s, &RD).await.unwrap();
    assert_eq!((got.api, &got.quote, got.event_log.as_str()), ("v0 GetQuote", &q, "[]"));
    assert_eq!(got.evidence, serde_json::json!({ "quote": hex::encode(&q), "event_log": "[]", "vm_config": "{}" }));
}

#[tokio::test]
async fn a_v1_agent_that_refuses_is_not_asked_again_through_v0() {
    let v0 = http("200 OK", "application/json", serde_json::json!({ "quote": hex::encode(patched(&RD)) }).to_string());
    for (name, status, error) in [("e400", "400 Bad Request", "quote generation failed"), ("e404", "404 Not Found", "Service not found: Attest")] {
        let refusal = http(status, "application/json", serde_json::json!({ "error": error }).to_string());
        let s = agent(name, vec![("/v1/Attest", refusal), ("/GetQuote", v0.clone())]);
        let e = tee::get_quote(&s, &RD).await.unwrap_err().to_string();
        assert!(e.contains("v1 Attest returned HTTP 40") && e.contains(error), "{e}");
    }
}

#[tokio::test]
async fn a_quote_over_other_report_data_is_refused() {
    let s = agent("rd", vec![("/v1/Attest", v1_answer(&v1_doc("tdx", Some(patched(&[1; 64])))))]);
    let e = tee::get_quote(&s, &RD).await.unwrap_err().to_string();
    assert_eq!(e, "quote report_data does not match the session key binding");
}

#[tokio::test]
async fn a_machine_without_tdx_is_named() {
    let s = agent("snp", vec![("/v1/Attest", v1_answer(&v1_doc("sev-snp", None)))]);
    let e = tee::get_quote(&s, &RD).await.unwrap_err().to_string();
    assert!(e.contains("`sev-snp`, not Intel TDX"), "{e}");
}

#[tokio::test]
async fn a_dead_socket_is_an_error() {
    assert!(tee::get_quote("/nonexistent/dstack.sock", &RD).await.is_err());
}

#[test]
fn real_quotes_end_at_intels_root() {
    for name in [V4, V5, "tdx_quote_td15ex"] {
        assert_eq!(tee::root_cert_sha256(&sample(name)).unwrap(), tee::INTEL_ROOT_CERT_SHA256, "{name}");
        Trust::Intel.check_signer(&sample(name)).unwrap();
    }
}

/// The sample with one character of its last certificate changed: a chain that ends somewhere else.
fn other_root() -> Vec<u8> {
    let mut q = sample(V4);
    let marker = b"-----BEGIN CERTIFICATE-----";
    let last = q.windows(marker.len()).rposition(|w| w == marker).unwrap();
    let at = last + 200;
    q[at] = if q[at] == b'A' { b'B' } else { b'A' };
    q
}

#[test]
fn a_chain_that_ends_elsewhere_is_refused_without_asking_a_hub() {
    let e = Trust::Intel.check_signer(&other_root()).unwrap_err().to_string();
    assert!(e.contains("not Intel's root") && e.contains("simulator or a test key"), "{e}");
    assert!(Trust::Intel.check_signer(&sample(V4)[..700]).is_err());
}

#[cfg(not(feature = "rehearsal"))]
#[test]
fn this_build_has_no_rehearsal_switch() {
    let mut args = vec!["--rehearsal".to_string()];
    assert_eq!((Trust::from_args(&mut args), args.len()), (Trust::Intel, 1));
    let out = std::process::Command::new(env!("CARGO_BIN_EXE_lathra-sequencer")).arg("--rehearsal").output().unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("unknown arguments: --rehearsal"));
    let binary = std::fs::read(env!("CARGO_BIN_EXE_lathra-sequencer")).unwrap();
    let words = b"signed by a throwaway test key";
    assert!(!binary.windows(words.len()).any(|w| w == words));
}

#[cfg(feature = "rehearsal")]
mod rehearsal {
    use super::*;
    use axum::{body::Body, http::Request, routing::get, Json, Router};
    use lathra_sequencer::tee::rehearsal::{check_network, label, WARNING};
    use serde_json::{json, Value};
    use tower::ServiceExt;

    #[test]
    fn takes_only_a_test_root_and_only_off_the_public_networks() {
        let mut args = vec!["--rehearsal".to_string()];
        let trust = Trust::from_args(&mut args);
        assert_eq!((trust, args.len()), (Trust::TestRoot, 0));
        trust.check_signer(&other_root()).unwrap();
        assert!(trust.check_signer(&sample(V4)).unwrap_err().to_string().contains("only takes its own test root"));
        // without the flag this build behaves like the shipped one
        assert_eq!(Trust::from_args(&mut vec![]), Trust::Intel);
        check_network("Standalone Network ; February 2017").unwrap();
        assert!(check_network("Test SDF Network ; September 2015").is_err());
        assert!(check_network("Public Global Stellar Network ; September 2015").is_err());
    }

    #[tokio::test]
    async fn no_answer_calls_it_attested() {
        let app = label(Router::new().route("/status", get(|| async { Json(json!({ "ready": true, "venue": "attested" })) })));
        let res = app.oneshot(Request::get("/status").body(Body::empty()).unwrap()).await.unwrap();
        let v: Value = serde_json::from_slice(&axum::body::to_bytes(res.into_body(), 1 << 20).await.unwrap()).unwrap();
        assert_eq!(v, json!({ "ready": true, "venue": "rehearsal", "warning": WARNING }));
    }
}
