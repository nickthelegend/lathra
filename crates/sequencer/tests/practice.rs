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
    practice::{check_venue, enclave, still_waiting, SeenOrder, WARNING},
    server::{router, AppState, Config, Readiness, Timing},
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
        timing: Timing::SHORT,
    }
}

fn app() -> Router {
    let cfg = cfg();
    let e = enclave(&cfg, Some(B.into())).unwrap();
    let rpc = Rpc::new(&cfg.rpc_url, &cfg.read_account).unwrap();
    router(AppState::new(cfg, Readiness::Ready(Arc::new(e)), rpc))
}

async fn call(app: &Router, method: &str, uri: &str, body: impl Into<Body>) -> (u16, Value) {
    let req = Request::builder().method(method).uri(uri).header("content-type", "application/json");
    let res = app.clone().oneshot(req.body(body.into()).unwrap()).await.unwrap();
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
    let (s, m) = call(&app, "POST", "/markets", format!(r#"{{"traders":["{A}","{B}"],"stake":"100000000"}}"#)).await;
    assert_eq!(s, 200);
    assert_eq!(m["timeoutSecs"], Timing::SHORT.timeout_secs);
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

const SALT: &str = "0101010101010101010101010101010101010101010101010101010101010101";
const XLM: &str = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

fn terms(players: Value, more: Value) -> String {
    let mut t = serde_json::json!({ "opener": A, "salt": SALT, "players": players, "stake": "7.5", "token": XLM });
    t.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    t.to_string()
}

#[tokio::test]
async fn a_session_fills_its_seats_before_it_has_terms() {
    let app = app();
    let (_, v) = call(&app, "GET", "/apps", "").await;
    assert_eq!(v["apps"], serde_json::json!(["auction", "perps", "rps"]));
    let (s, v) = call(&app, "POST", "/apps/rps/sessions", terms(serde_json::json!([A, "free"]), serde_json::json!({}))).await;
    assert_eq!(s, 200, "{v}");
    let id = v["id"].as_str().unwrap().to_string();
    assert_eq!(id.len(), 16);
    assert_eq!((&v["phase"], &v["stake"], &v["players"][1]), (&"seats".into(), &"7.5".into(), &Value::Null));
    assert_eq!(v["beaconRound"], Value::Null);
    let at = |what: &str| format!("/apps/rps/sessions/{id}{what}");
    assert_eq!(call(&app, "POST", &at("/terms"), "").await.0, 409, "no terms while a seat is free");
    assert_eq!(call(&app, "POST", "/apps/rps/sessions", terms(serde_json::json!([A, "free"]), serde_json::json!({}))).await.0, 409, "a salt works once");

    let seat = format!(r#"{{"player":"{B}"}}"#);
    let (s, v) = call(&app, "POST", &at("/seat"), seat.clone()).await;
    assert_eq!((s, &v["phase"], &v["players"][1]), (200, &"opening".into(), &B.into()));
    assert_eq!(call(&app, "POST", &at("/seat"), seat.clone()).await.0, 200, "your own seat, again");
    let c = r#"{"player":"GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS"}"#;
    assert_eq!(call(&app, "POST", &at("/seat"), c).await.0, 409);

    let (_, one) = call(&app, "POST", &at("/terms"), "").await;
    let (_, two) = call(&app, "POST", &at("/terms"), "").await;
    assert!(one["beaconRound"].as_u64().unwrap() > 1000);
    assert_eq!(one["beaconRound"], two["beaconRound"], "asked again, the same number");
    assert_eq!(call(&app, "GET", &format!("/apps/auction/sessions/{id}"), "").await.0, 404, "it is a session of rps");
    assert_eq!(call(&app, "GET", &format!("/markets/{id}"), "").await.0, 404);
    assert_eq!(call(&app, "GET", &format!("/practice/operator/{id}"), "").await.0, 404, "no window into an app");
    assert_eq!(call(&app, "POST", &at("/settlement"), "").await.0, 409);
}

#[tokio::test]
async fn a_session_with_bad_terms_is_refused() {
    let app = app();
    let two = serde_json::json!([A, B]);
    let none = serde_json::json!({});
    for (what, name, body) in [
        ("one player", "rps", terms(serde_json::json!([A]), none.clone())),
        ("twice the same", "rps", terms(serde_json::json!([A, A]), none.clone())),
        ("the opener does not play", "rps", terms(serde_json::json!([B, "free"]), none.clone())),
        ("no account", "rps", terms(serde_json::json!([A, "bot"]), none.clone())),
        ("no stake", "rps", terms(two.clone(), serde_json::json!({ "stake": "0" }))),
        ("no token", "rps", terms(two.clone(), serde_json::json!({ "token": "XLM" }))),
        ("too long", "rps", terms(two.clone(), serde_json::json!({ "seconds": 3601 }))),
        ("a short salt", "rps", terms(two.clone(), serde_json::json!({ "salt": "00" }))),
        ("the app says no", "auction", terms(two.clone(), none.clone())),
        ("too many params", "auction", terms(two.clone(), serde_json::json!({ "params": { "item": "x", "y": "y".repeat(2000) } }))),
    ] {
        let (s, v) = call(&app, "POST", &format!("/apps/{name}/sessions"), body).await;
        assert_eq!(s, 400, "{what}: {v}");
        assert!(v["error"].is_string(), "{what}: {v}");
    }
    assert_eq!(call(&app, "POST", "/apps/chess/sessions", terms(two, none)).await.0, 404);
}

const HANDS: &[u8] = include_bytes!("../../../apps/web/public/hands.wasm");

/// docs/BUILD.md: hand it in, open it by its address. The address is the code, so nobody can change the app behind it.
#[tokio::test]
async fn an_app_is_live_as_soon_as_it_is_handed_in() {
    let app = app();
    let (s, v) = call(&app, "POST", "/apps", HANDS).await;
    let code = hex::encode(lathra_sequencer::digest::sha256(&[HANDS]));
    assert_eq!((s, &v["code"]), (200, &code.as_str().into()));
    let new = |players: Value| terms(players, serde_json::json!({}));
    let path = format!("/apps/hands@{code}/sessions");
    let (s, v) = call(&app, "POST", &path, new(serde_json::json!([A, B]))).await;
    assert_eq!(s, 200, "{v}");
    assert_eq!(v["app"], format!("hands@{code}"));
    // what goes on Stellar before the stakes move has the code in it
    let hash = |k: &str| <[u8; 32]>::try_from(hex::decode(v[k].as_str().unwrap()).unwrap()).unwrap();
    let code = lathra_sequencer::digest::sha256(&[HANDS]);
    assert_eq!(hash("seedCommitment"), lathra_sequencer::session::commitment(&hash("seedHash"), Some(&code)));

    let (s, v) = call(&app, "POST", &path, new(serde_json::json!([A, "free", "free"]))).await;
    assert_eq!((s, &v["error"]), (400, &"this is for two".into()), "the app's own word");
    let gone = format!("/apps/hands@{}/sessions", "00".repeat(32));
    let (s, v) = call(&app, "POST", &gone, new(serde_json::json!([A, B]))).await;
    assert_eq!(s, 404);
    assert!(v["error"].as_str().unwrap().contains("hand it in once more"), "{v}");
}

#[tokio::test]
async fn what_is_no_app_is_not_taken() {
    let app = app();
    let (s, v) = call(&app, "POST", "/apps", "hello").await;
    assert!(s == 400 && v["error"].as_str().unwrap().contains("not a wasm file"), "{v}");
    let (s, v) = call(&app, "POST", "/apps", vec![0; lathra_sequencer::hosted::LARGEST + 1]).await;
    assert_eq!((s, &v["error"]), (413, &"an app has 512 KB at most".into()));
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
