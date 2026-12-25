//! Without a TDX quote the sequencer serves its status but refuses sessions.
use axum::{body::Body, http::Request};
use lathra_sequencer::{
    chain::Rpc,
    server::{router, AppState, Config, Readiness, Timing},
    tee,
};
#[cfg(feature = "fhe")]
use lathra_sequencer::{
    session::{Cell, Terms},
    Apps, Value,
};
use tower::ServiceExt;

fn app() -> axum::Router {
    let cfg = Config {
        hub: "CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P".into(),
        beacon: "CD76ADCVDLHKQ32EJERZLY6HXPOAPPYTQ24KOF2AH7LFLMIAHJMLFE3G".into(),
        rpc_url: "https://soroban-testnet.stellar.org".into(),
        passphrase: "Test SDF Network ; September 2015".into(),
        read_account: "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS".into(),
        token: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA".into(),
        oracle: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63".into(),
        oracle_asset: "XLM".into(),
        dstack_socket: None,
        port: 0,
        timing: Timing::ATTESTED,
    };
    let reason = tee::find_socket(None).unwrap_err();
    let rpc = Rpc::new(&cfg.rpc_url, &cfg.read_account).unwrap();
    router(AppState::new(cfg, Readiness::Setup(reason), rpc))
}

async fn call(method: &str, uri: &str, body: &str) -> (u16, serde_json::Value) {
    let res = app()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header("content-type", "application/json")
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status().as_u16();
    let bytes = axum::body::to_bytes(res.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null))
}

#[tokio::test]
async fn status_explains_setup_required() {
    let (s, v) = call("GET", "/status", "").await;
    assert_eq!(s, 200);
    assert_eq!(v["ready"], false);
    assert!(v["reason"].as_str().unwrap().starts_with(tee::SETUP_REQUIRED));
}

#[tokio::test]
async fn markets_and_attestation_are_refused() {
    let (s, v) = call(
        "POST",
        "/markets",
        r#"{"traders":["GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS","GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z"],"stake":"1000000000"}"#,
    )
    .await;
    assert_eq!(s, 503);
    assert_eq!(v["setupRequired"], true);
    assert!(v["error"].as_str().unwrap().contains("Setup required: no TDX quote"));
    let (s, _) = call("GET", "/attestation", "").await;
    assert_eq!(s, 503);
    let (s, _) = call("POST", "/markets/abc/session", r#"{"sessionId":1}"#).await;
    assert_eq!(s, 503);
    let (s, _) = call("POST", "/markets/abc/settlement", "").await;
    assert_eq!(s, 503);
    let session = r#"{"opener":"GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS","salt":"00","players":["free"],"stake":"1","token":"C"}"#;
    let (s, v) = call("POST", "/apps/rps/sessions", session).await;
    assert_eq!((s, &v["setupRequired"]), (503, &true.into()), "no app runs without a TEE either");
    let (s, _) = call("GET", "/markets/abc/ws", "").await;
    assert!(s == 503 || s == 400, "no socket without a TEE (got {s})");
}

/// The operator's window exists only in a running practice venue.
#[tokio::test]
async fn an_attested_sequencer_has_no_operator_view() {
    for uri in ["/practice/operator/abc", "/practice/markets?trader=G"] {
        let (s, _) = call("GET", uri, "").await;
        assert_eq!(s, 404, "{uri}");
    }
}

/// A round of private perps at a secure machine lasts 45 minutes, as Stellar counts them, and trading ends 15 minutes before that. With what
/// the machine of December 25 took, a position can be opened and closed, and the match that began just before the end is over and paid out
/// with time to spare. After the 45 minutes anybody may send the stakes back.
#[cfg(feature = "fhe")]
#[test]
fn a_round_at_the_machine_leaves_time_for_its_last_match() {
    const MATCH: u64 = 450;
    const CASH_OUT: u64 = 75;
    let t = Timing::ATTESTED;
    let terms = Terms {
        id: "00000000000000ff".into(),
        market: true,
        name: "perps".into(),
        params: Value::Null,
        opener: 0,
        players: ["ann", "bot"].map(|p| Some(p.to_string())).to_vec(),
        stake: 1_000_000_000,
        token: "T".into(),
        timeout_secs: t.timeout_secs,
        settle_window: t.settle_window_secs,
    };
    let mut c = Cell::new(terms, Apps::lathra().open("perps", &Value::Null, 2, 1_000_000_000).unwrap());
    let opened = 1_800_000_000;
    c.timeout_at = opened + c.timeout_secs;
    assert_eq!((c.timeout_at - opened, c.ends_at() - opened), (45 * 60, 30 * 60));

    let first = t.beacon_lead_rounds * 3; // nobody trades before the round's random number is there
    assert!(c.ends_at() - opened - first >= 2 * (t.batch_secs + MATCH), "one match to open a position and one to close it");
    assert!(c.timeout_at - c.ends_at() >= (MATCH + CASH_OUT) * 3 / 2, "the last match and the payout, should both take half as long again");
}
