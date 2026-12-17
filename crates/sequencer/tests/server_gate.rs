//! Without a TDX quote the sequencer serves its status but refuses sessions.
use axum::{body::Body, http::Request};
use lathra_sequencer::{
    chain::Rpc,
    server::{router, AppState, Config, Readiness},
    tee,
};
use tower::ServiceExt;

fn app() -> axum::Router {
    let cfg = Config {
        hub: "CBK7S5M6GR3HXPLIQNEQSUDLYARDIVUIEWRTTEUQVKWNM2FY4SIHPG6L".into(),
        beacon: "CDZBPWVZRELKP7FWRLJAD7G7XQXWTVUVPYEFRIFI4RSJWWXUSOOU3ZD7".into(),
        rpc_url: "https://soroban-testnet.stellar.org".into(),
        passphrase: "Test SDF Network ; September 2015".into(),
        read_account: "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS".into(),
        token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC".into(),
        dstack_socket: None,
        port: 0,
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
async fn sessions_and_attestation_are_refused() {
    let (s, v) = call(
        "POST",
        "/games",
        r#"{"creator":"GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS","opponent":"GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z","stake":"10000000"}"#,
    )
    .await;
    assert_eq!(s, 503);
    assert_eq!(v["setupRequired"], true);
    assert!(v["error"].as_str().unwrap().contains("Setup required: no TDX quote"));
    let (s, _) = call("GET", "/attestation", "").await;
    assert_eq!(s, 503);
    let (s, _) = call("POST", "/games/abc/session", r#"{"sessionId":1}"#).await;
    assert_eq!(s, 503);
}
