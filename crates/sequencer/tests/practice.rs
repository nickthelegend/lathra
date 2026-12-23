//! The unattested practice venue (`cargo test --no-default-features --features practice`).
#![cfg(feature = "practice")]
use std::sync::Arc;

use axum::{body::Body, http::Request, Router};
use ed25519_dalek::{Verifier, VerifyingKey};
use lathra_sequencer::{
    accounts::Engine,
    chain::Rpc,
    digest::{contract_id_bytes, network_id, practice_digest, Ctx, Mark},
    keys::OrderEnvelope,
    perps::{Kind, Market, Order, Side},
    practice::{check_venue, enclave, still_waiting, SeenOrder, TIMING, WARNING},
    server::{router, AppState, Config, Readiness},
};
use serde_json::Value;
use tower::ServiceExt;

const HUB: &str = "CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P";
const NET: &str = "Test SDF Network ; September 2015";
const A: &str = "GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS";
const B: &str = "GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z";

fn cfg() -> Config {
    Config {
        hub: HUB.into(),
        beacon: "CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G".into(),
        rpc_url: "http://127.0.0.1:1".into(), // these tests never need the chain
        passphrase: NET.into(),
        read_account: A.into(),
        token: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA".into(),
        oracle: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63".into(),
        oracle_asset: "XLM".into(),
        dstack_socket: None,
        port: 0,
        timing: TIMING,
    }
}

fn app() -> Router {
    let cfg = cfg();
    let e = enclave(&cfg, Some(B.into())).unwrap();
    let rpc = Rpc::new(&cfg.rpc_url, &cfg.read_account).unwrap();
    router(AppState::new(cfg, Readiness::Ready(Arc::new(e)), rpc))
}

async fn call(app: &Router, method: &str, uri: &str, body: &str) -> (u16, Value) {
    let req = Request::builder().method(method).uri(uri).header("content-type", "application/json");
    let res = app.clone().oneshot(req.body(Body::from(body.to_string())).unwrap()).await.unwrap();
    let status = res.status().as_u16();
    let bytes = axum::body::to_bytes(res.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
}

#[tokio::test]
async fn every_status_says_unattested() {
    let (s, v) = call(&app(), "GET", "/status", "").await;
    assert_eq!(s, 200);
    assert_eq!(v["venue"], "practice");
    assert_eq!(v["warning"], WARNING);
    assert_eq!(v["house"], B);
    assert!(v.get("measurement").is_none() && v.get("quoteHash").is_none(), "nothing that looks like a proof");
}

#[tokio::test]
async fn there_is_no_attestation_to_show() {
    let (s, v) = call(&app(), "GET", "/attestation", "").await;
    assert_eq!(s, 409);
    assert_eq!(v["error"], WARNING);
    assert!(v.get("quote").is_none());
}

#[tokio::test]
async fn the_registration_proof_is_signed_by_its_own_key_for_this_hub() {
    let (_, v) = call(&app(), "GET", "/status", "").await;
    let r = &v["registration"];
    let bytes = |k: &str| hex::decode(r[k].as_str().unwrap()).unwrap();
    let ed: [u8; 32] = bytes("sessionKey").try_into().unwrap();
    let ctx = Ctx { network_id: network_id(NET), hub: contract_id_bytes(HUB).unwrap() };
    let d = practice_digest(&ctx, &ed, &bytes("pqKey"));
    assert_eq!(hex::encode(d), r["digest"].as_str().unwrap());
    let sig = ed25519_dalek::Signature::from_slice(&bytes("signature")).unwrap();
    VerifyingKey::from_bytes(&ed).unwrap().verify(&d, &sig).unwrap();
    assert_eq!(bytes("pqSignature").len(), 3309);
}

#[tokio::test]
async fn a_market_lists_for_its_traders_and_shows_the_operators_window() {
    let app = app();
    let (s, m) = call(&app, "POST", "/markets", &format!(r#"{{"traders":["{A}","{B}"],"stake":"100000000"}}"#)).await;
    assert_eq!(s, 200);
    assert_eq!(m["timeoutSecs"], TIMING.timeout_secs);
    let id = m["marketId"].as_str().unwrap();
    let (_, l) = call(&app, "GET", &format!("/practice/markets?trader={B}"), "").await;
    assert_eq!(l["markets"][0]["marketId"], id);
    assert_eq!(l["markets"][0]["sessionId"], Value::Null);
    assert_eq!(call(&app, "GET", "/practice/markets?trader=GNOBODY", "").await.1["markets"].as_array().unwrap().len(), 0);
    let (s, o) = call(&app, "GET", &format!("/practice/operator/{id}"), "").await;
    assert_eq!(s, 200);
    assert_eq!(o["warning"], WARNING);
    assert_eq!(o["orders"].as_array().unwrap().len(), 0);
    assert_eq!(call(&app, "GET", "/practice/operator/nope", "").await.0, 404);
}

/// The operator's window lists what waits for the next match, and nothing that is over.
#[test]
fn an_order_leaves_the_waiting_list_when_it_is_over() {
    const MARK: i64 = 119_114;
    let fhe = Engine::generate();
    fhe.activate();
    let mut m = Market::new(&fhe, "m".into(), 1, vec![A.into(), B.into()], 1_000_000_000);
    let mut seen = Vec::new();
    let send = |m: &mut Market, seen: &mut Vec<SeenOrder>, trader, side, size, limit: Option<i64>| {
        let order = Order { side, kind: if limit.is_some() { Kind::Limit } else { Kind::Market }, size, limit, leverage: 10 };
        let id = m.submit(trader, order.clone()).unwrap();
        seen.push(SeenOrder::new(id, trader, order, &OrderEnvelope { eph: [0; 32], nonce: [0; 12], ct: vec![] }));
        id
    };
    let waits = |m: &Market, seen: &mut Vec<SeenOrder>| {
        still_waiting(seen, m);
        seen.iter().map(|o| (o.order, o.remaining)).collect::<Vec<_>>()
    };
    let mark = |micro: i64| Mark { price: micro as i128 * 100_000_000, timestamp: 1_797_510_000 };

    let ask = send(&mut m, &mut seen, 1, Side::Short, 500, Some(MARK));
    let far = send(&mut m, &mut seen, 1, Side::Short, 100, Some(MARK + 9_000));
    let buy = send(&mut m, &mut seen, 0, Side::Long, 300, None);
    assert_eq!(waits(&m, &mut seen), [(ask, 500), (far, 100), (buy, 300)], "all of them wait for the first match");

    m.run_batch(&fhe, mark(MARK), MARK, 1, [1; 32]);
    assert_eq!(waits(&m, &mut seen), [(ask, 200), (far, 100)], "filled: gone. Filled in part: the rest still waits");

    let sell = send(&mut m, &mut seen, 0, Side::Short, 50, None);
    assert!(m.cancel(1, ask));
    assert_eq!(waits(&m, &mut seen), [(far, 100), (sell, 50)], "cancelled: gone at once");

    m.run_batch(&fhe, mark(MARK), MARK, 2, [2; 32]);
    assert_eq!(waits(&m, &mut seen), [(far, 100)], "a market order nobody took expires");

    let huge = send(&mut m, &mut seen, 0, Side::Long, 50_000, None);
    m.run_batch(&fhe, mark(MARK), MARK, 3, [3; 32]);
    assert!(!waits(&m, &mut seen).iter().any(|(id, _)| *id == huge), "an order the margin cannot carry is refused");
}

#[test]
fn the_practice_venue_will_not_start_against_the_attested_hub() {
    assert!(check_venue(HUB, "practice").is_ok());
    let e = check_venue(HUB, "attested").unwrap_err().to_string();
    assert!(e.contains("only runs against a practice SessionHub"), "{e}");
}
