//! HTTP + WebSocket API of the private perps sequencer. Every market route is
//! gated on the TEE: without a verified TDX quote the sequencer answers 503
//! with `SETUP_REQUIRED`. The one other way to open the gate is the separate
//! practice build (practice.rs), which says "unattested" in every answer.
//!
//! Flow: POST /markets -> traders open the SessionHub session (oracle =
//! Reflector XLM/USD, token = USDC) and deposit -> POST /markets/:id/session
//! binds it -> once every deposit and the session's drand round are on chain,
//! batches run every `batch_secs` until `timeout - SETTLE_WINDOW` -> the
//! enclave signs the settlement (ed25519 + ML-DSA-65) that anyone submits.
//! Trading also ends early when every trader of the market asks to settle.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::{
        ws::{Message, WebSocket},
        Path, State, WebSocketUpgrade,
    },
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use ed25519_dalek::{Verifier, VerifyingKey};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::{
    mpsc::{unbounded_channel, UnboundedSender},
    Notify,
};

use crate::{
    accounts::Engine,
    chain::{player_key, Rpc},
    digest::{self, Ctx, Mark},
    drand,
    keys::{order_aad, EnclaveKeys, OrderEnvelope},
    perps::{price_to_micro, Market, Order, MAX_LEVERAGE, MM_DIVISOR},
    tee::TdxQuote,
};

/// How long a market lives. One set of values per venue.
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    pub batch_secs: u64,
    /// the session's on-chain timeout, from open
    pub timeout_secs: u64,
    /// trading stops this long before the timeout, leaving time to settle
    pub settle_window_secs: u64,
    /// the session's drand round, this many 3 s rounds after the market is made:
    /// it must still be in the future when the open transaction lands
    pub beacon_lead_rounds: u64,
}

impl Timing {
    /// A 2-trader batch on FHE accounts takes about a minute.
    pub const ATTESTED: Timing =
        Timing { batch_secs: 60, timeout_secs: 3600, settle_window_secs: 300, beacon_lead_rounds: 40 };
}

pub struct Config {
    pub hub: String,
    pub beacon: String,
    pub rpc_url: String,
    pub passphrase: String,
    pub read_account: String,
    /// USDC SAC: the margin token
    pub token: String,
    /// SEP-40 feed (Reflector) and its asset symbol
    pub oracle: String,
    pub oracle_asset: String,
    pub dstack_socket: Option<String>,
    pub port: u16,
    pub timing: Timing,
}

/// What backs the sequencer's keys.
pub enum Proof {
    /// An Intel-signed quote that SessionHub verified.
    Tdx { quote: TdxQuote, measurement: String, quote_hash: String },
    /// Nothing. The operator of this process can read every order.
    #[cfg(feature = "practice")]
    Practice(crate::practice::Practice),
}

pub struct Enclave {
    pub keys: EnclaveKeys,
    pub proof: Proof,
    pub accounts: Arc<Engine>,
}

pub enum Readiness {
    Ready(Arc<Enclave>),
    Setup(String),
}

pub(crate) struct Cell {
    pub(crate) id: String,
    pub(crate) traders: Vec<String>,
    stake: i128,
    beacon_round: u64,
    seed: [u8; 32],
    session_id: Option<u64>,
    deposited: Vec<bool>,
    timeout_at: u64,
    settle_window: u64,
    phase: &'static str,
    error: Option<String>,
    randomness: Option<[u8; 32]>,
    pub(crate) engine: Option<Market>,
    /// private events already delivered, per trader
    delivered: Vec<usize>,
    checkpoint: Option<Value>,
    settlement: Option<Value>,
    /// traders who asked to stop trading and settle now
    settle_votes: Vec<bool>,
    wake: Arc<Notify>,
    /// decrypted orders waiting for a match, kept only by the practice venue to show what its operator sees
    #[cfg(feature = "practice")]
    pub(crate) seen: Vec<crate::practice::SeenOrder>,
    sockets: Vec<Vec<UnboundedSender<String>>>,
}

pub struct AppState {
    pub cfg: Config,
    pub readiness: Readiness,
    pub rpc: Rpc,
    pub http: reqwest::Client,
    markets: Mutex<HashMap<String, Arc<Mutex<Cell>>>>,
}

impl AppState {
    pub fn new(cfg: Config, readiness: Readiness, rpc: Rpc) -> Arc<Self> {
        Arc::new(AppState {
            cfg,
            readiness,
            rpc,
            http: reqwest::Client::new(),
            markets: Mutex::new(HashMap::new()),
        })
    }

    fn enclave(&self) -> Result<Arc<Enclave>, Response> {
        match &self.readiness {
            Readiness::Ready(e) => Ok(e.clone()),
            Readiness::Setup(reason) => Err((
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "error": reason, "setupRequired": true })),
            )
                .into_response()),
        }
    }

    #[cfg(feature = "practice")]
    pub(crate) fn cells(&self) -> Vec<Arc<Mutex<Cell>>> {
        self.markets.lock().unwrap().values().cloned().collect()
    }

    pub(crate) fn market(&self, id: &str) -> Result<Arc<Mutex<Cell>>, Response> {
        self.markets
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "unknown market"))
    }

    fn ctx(&self) -> Ctx {
        Ctx {
            network_id: digest::network_id(&self.cfg.passphrase),
            hub: digest::contract_id_bytes(&self.cfg.hub).expect("hub is a contract id"),
        }
    }
}

pub(crate) fn err(code: StatusCode, msg: impl Into<String>) -> Response {
    (code, Json(json!({ "error": msg.into() }))).into_response()
}

pub(crate) fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs()
}

pub fn router(state: Arc<AppState>) -> Router {
    let r = Router::new()
        .route("/status", get(status))
        .route("/attestation", get(attestation))
        .route("/markets", post(create_market))
        .route("/markets/:id", get(market_state))
        .route("/markets/:id/session", post(bind_session))
        .route("/markets/:id/settlement", post(sign_settlement))
        .route("/markets/:id/ws", get(ws_upgrade));
    #[cfg(feature = "practice")]
    let r = r.merge(crate::practice::routes(&state));
    r.layer(tower_http::cors::CorsLayer::permissive())
        .with_state(state)
}

async fn status(State(s): State<Arc<AppState>>) -> Json<Value> {
    let base = json!({
        "hub": s.cfg.hub, "beacon": s.cfg.beacon, "network": s.cfg.passphrase, "token": s.cfg.token,
        "oracle": { "contract": s.cfg.oracle, "asset": s.cfg.oracle_asset },
        "market": { "symbol": "XLM-PERP", "maxLeverage": MAX_LEVERAGE, "maintenanceMargin": format!("1/{MM_DIVISOR}"), "batchSecs": s.cfg.timing.batch_secs },
    });
    let mut v = match &s.readiness {
        Readiness::Setup(reason) => json!({ "ready": false, "reason": reason }),
        Readiness::Ready(e) => {
            let registered = s
                .rpc
                .simulate(
                    &digest::contract_id_bytes(&s.cfg.hub).unwrap(),
                    "get_enclave",
                    vec![stellar_xdr::ScVal::Bytes(e.keys.ed_public.to_vec().try_into().unwrap())],
                )
                .await
                .map(|v| !matches!(v, stellar_xdr::ScVal::Void))
                .unwrap_or(false);
            let mut v = json!({
                "ready": true,
                "enclaveKey": hex::encode(e.keys.ed_public),
                "pqKeyHash": hex::encode(e.keys.pq_key_hash()),
                "orderKey": hex::encode(e.keys.order_public),
                "registered": registered,
                "accounts": { "scheme": Engine::SCHEME, "keygenMs": e.accounts.keygen_time.as_millis() },
            });
            let more = match &e.proof {
                Proof::Tdx { measurement, quote_hash, .. } => {
                    json!({ "venue": "attested", "measurement": measurement, "quoteHash": quote_hash })
                }
                #[cfg(feature = "practice")]
                Proof::Practice(p) => p.status(),
            };
            v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
            v
        }
    };
    v.as_object_mut().unwrap().extend(base.as_object().unwrap().clone());
    Json(v)
}

async fn attestation(State(s): State<Arc<AppState>>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let (quote, measurement, quote_hash) = match &e.proof {
        Proof::Tdx { quote, measurement, quote_hash } => (quote, measurement, quote_hash),
        #[cfg(feature = "practice")]
        Proof::Practice(_) => {
            return (
                StatusCode::CONFLICT,
                Json(json!({ "error": crate::practice::WARNING, "venue": "practice" })),
            )
                .into_response()
        }
    };
    Json(json!({
        "quote": hex::encode(&quote.quote),
        "eventLog": quote.event_log,
        "sessionKey": hex::encode(e.keys.ed_public),
        "pqKey": hex::encode(&e.keys.pq_public),
        "pqKeyHash": hex::encode(e.keys.pq_key_hash()),
        "orderKey": hex::encode(e.keys.order_public),
        "reportData": hex::encode(e.keys.report_data()),
        "measurement": measurement,
        "quoteHash": quote_hash,
    }))
    .into_response()
}

#[derive(Deserialize)]
struct CreateMarket {
    traders: Vec<String>,
    /// USDC stroops each trader deposits as margin
    stake: String,
}

async fn create_market(State(s): State<Arc<AppState>>, Json(req): Json<CreateMarket>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let mut uniq = req.traders.clone();
    uniq.sort();
    uniq.dedup();
    if req.traders.len() < 2 || req.traders.len() > 6 || uniq.len() != req.traders.len() {
        return err(StatusCode::BAD_REQUEST, "2 to 6 different traders");
    }
    if req.traders.iter().any(|t| player_key(t).is_err()) {
        return err(StatusCode::BAD_REQUEST, "every trader must be a G... account");
    }
    let stake: i128 = match req.stake.parse() {
        Ok(v) if v > 0 && v % 10 == 0 => v,
        _ => return err(StatusCode::BAD_REQUEST, "stake must be a positive multiple of 10 stroops"),
    };
    let seed: [u8; 32] = rand::random();
    let id = hex::encode(rand::random::<[u8; 8]>());
    let beacon_round = drand::round_at(now()) + s.cfg.timing.beacon_lead_rounds;
    let n = req.traders.len();
    let cell = Cell {
        id: id.clone(),
        traders: req.traders,
        stake,
        beacon_round,
        seed,
        session_id: None,
        deposited: vec![false; n],
        timeout_at: 0,
        settle_window: s.cfg.timing.settle_window_secs,
        phase: "awaiting-session",
        error: None,
        randomness: None,
        engine: None,
        delivered: vec![0; n],
        checkpoint: None,
        settlement: None,
        settle_votes: vec![false; n],
        wake: Arc::new(Notify::new()),
        #[cfg(feature = "practice")]
        seen: Vec::new(),
        sockets: vec![Vec::new(); n],
    };
    let body = json!({
        "marketId": id,
        "enclaveKey": hex::encode(e.keys.ed_public),
        "pqKeyHash": hex::encode(e.keys.pq_key_hash()),
        "orderKey": hex::encode(e.keys.order_public),
        "seedCommitment": hex::encode(digest::sha256(&[&seed])),
        "beaconRound": beacon_round,
        "hub": s.cfg.hub,
        "token": s.cfg.token,
        "oracle": { "contract": s.cfg.oracle, "asset": s.cfg.oracle_asset },
        "stake": stake.to_string(),
        "traders": cell.traders,
        "timeoutSecs": s.cfg.timing.timeout_secs,
    });
    s.markets.lock().unwrap().insert(id, Arc::new(Mutex::new(cell)));
    Json(body).into_response()
}

pub(crate) fn public_state(c: &Cell) -> Value {
    json!({
        "marketId": c.id,
        // a string: ids use all 64 bits, more than a JavaScript number holds
        "sessionId": c.session_id.map(|s| s.to_string()),
        "traders": c.traders,
        "stake": c.stake.to_string(),
        "beaconRound": c.beacon_round,
        "deposited": c.deposited,
        "phase": c.phase,
        "error": c.error,
        "tradingEndsAt": if c.timeout_at > 0 { Some(c.timeout_at - c.settle_window) } else { None },
        "batches": c.engine.as_ref().map(|m| m.batches.iter().rev().take(50).cloned().collect::<Vec<_>>()).unwrap_or_default(),
        "stateRoot": c.engine.as_ref().map(|m| hex::encode(m.state_root())),
        "checkpoint": c.checkpoint,
        "settlement": c.settlement,
        "settleVotes": c.settle_votes,
    })
}

async fn market_state(State(s): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    match s.market(&id) {
        Ok(c) => Json(public_state(&c.lock().unwrap())).into_response(),
        Err(r) => r,
    }
}

#[derive(Deserialize)]
struct BindSession {
    #[serde(rename = "sessionId", deserialize_with = "u64_or_string")]
    session_id: u64,
}

fn u64_or_string<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Id {
        N(u64),
        S(String),
    }
    match Id::deserialize(d)? {
        Id::N(n) => Ok(n),
        Id::S(s) => s.parse().map_err(serde::de::Error::custom),
    }
}

async fn bind_session(State(s): State<Arc<AppState>>, Path(id): Path<String>, Json(req): Json<BindSession>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let cell = match s.market(&id) {
        Ok(c) => c,
        Err(r) => return r,
    };
    let hub = digest::contract_id_bytes(&s.cfg.hub).unwrap();
    let chain = match s.rpc.get_session(&hub, req.session_id).await {
        Ok(c) => c,
        Err(x) => return err(StatusCode::BAD_GATEWAY, format!("could not read session {}: {x}", req.session_id)),
    };
    {
        let mut c = cell.lock().unwrap();
        let oracle = Some((s.cfg.oracle.clone(), s.cfg.oracle_asset.clone()));
        let checks = [
            (chain.enclave == hex::encode(e.keys.ed_public), "names a different enclave key"),
            (chain.seed_commitment == hex::encode(digest::sha256(&[&c.seed])), "has a different seed commitment"),
            (chain.beacon_round == c.beacon_round, "has a different drand round"),
            (chain.players == c.traders, "has different traders"),
            (chain.stake == c.stake, "has a different stake"),
            (chain.token == s.cfg.token, "uses a different token (USDC expected)"),
            (chain.oracle == oracle, "names a different oracle (Reflector XLM expected)"),
            (chain.status == 0, "is not open"),
        ];
        if let Some((_, why)) = checks.iter().find(|(ok, _)| !ok) {
            return err(StatusCode::CONFLICT, format!("session {} {why}", req.session_id));
        }
        if c.session_id.is_some() {
            return err(StatusCode::CONFLICT, "this market is already bound to a session");
        }
        c.session_id = Some(req.session_id);
        c.timeout_at = chain.timeout_at;
        c.phase = "awaiting-deposits";
    }
    tokio::spawn(run(s.clone(), e, cell.clone()));
    Json(json!({ "ok": true })).into_response()
}

fn send_to(c: &Cell, t: usize, msg: &Value) {
    let text = msg.to_string();
    for tx in &c.sockets[t] {
        let _ = tx.send(text.clone());
    }
}

fn broadcast(c: &Cell, msg: &Value) {
    for t in 0..c.traders.len() {
        send_to(c, t, msg);
    }
}

/// A trader's own account, decrypted for them alone, plus their new private events.
fn send_account(c: &mut Cell, accounts: &Engine, t: usize, mark_micro: Option<i64>) {
    let Some(m) = c.engine.as_ref() else { return };
    let v = m.view(accounts, t);
    let events: Vec<_> = m.private[t][c.delivered[t]..].to_vec();
    let orders: Vec<_> = m.open_orders(t).into_iter().cloned().collect();
    let msg = json!({
        "type": "account",
        "position": v.position,
        "cost": v.cost,
        "cash": v.cash,
        "equity": mark_micro.map(|p| v.equity(p)),
        "markMicro": mark_micro,
        "openOrders": orders,
        "events": events,
    });
    c.delivered[t] = m.private[t].len();
    send_to(c, t, &msg);
}

/// Waits for deposits and the session's drand round, then runs batches until
/// the trading window closes, then signs the settlement.
async fn run(s: Arc<AppState>, e: Arc<Enclave>, cell: Arc<Mutex<Cell>>) {
    let hub = digest::contract_id_bytes(&s.cfg.hub).unwrap();
    let feed = digest::contract_id_bytes(&s.cfg.oracle).unwrap();
    let (sid, round) = {
        let c = cell.lock().unwrap();
        (c.session_id.unwrap(), c.beacon_round)
    };
    // 1. deposits and the session's own drand round
    loop {
        tokio::time::sleep(Duration::from_secs(s.cfg.timing.batch_secs.min(4))).await;
        let chain = match s.rpc.get_session(&hub, sid).await {
            Ok(c) => c,
            Err(x) => {
                tracing::warn!("session {sid}: {x}");
                continue;
            }
        };
        {
            let mut c = cell.lock().unwrap();
            c.deposited = chain.deposited.clone();
            if chain.status != 0 || now() + s.cfg.timing.settle_window_secs >= chain.timeout_at {
                c.phase = "closed";
                c.error = Some("the session closed or ran out of time on chain before trading started".into());
                broadcast(&c, &json!({ "type": "state", "state": public_state(&c) }));
                return;
            }
            broadcast(&c, &json!({ "type": "state", "state": public_state(&c) }));
            if !c.deposited.iter().all(|d| *d) {
                continue;
            }
            c.phase = "awaiting-beacon";
        }
        if now() < drand::round_time(round) + 2 {
            continue;
        }
        match drand::fetch(&s.http, round).await {
            Ok((_, r)) => {
                let (c2, fhe) = (cell.clone(), e.accounts.clone());
                let _ = tokio::task::spawn_blocking(move || {
                    let mut c = c2.lock().unwrap();
                    fhe.activate();
                    let m = Market::new(&fhe, c.id.clone(), sid, c.traders.clone(), c.stake);
                    c.engine = Some(m);
                    c.randomness = Some(r);
                    c.phase = "trading";
                    broadcast(&c, &json!({ "type": "state", "state": public_state(&c) }));
                    for t in 0..c.traders.len() {
                        send_account(&mut c, &fhe, t, None);
                    }
                })
                .await;
                break;
            }
            Err(x) => tracing::warn!("drand round {round}: {x}"),
        }
    }
    let decimals = match s.rpc.oracle_decimals(&feed).await {
        Ok(d) => d,
        Err(x) => {
            let mut c = cell.lock().unwrap();
            c.phase = "halted";
            c.error = Some(format!("oracle unreadable: {x}"));
            broadcast(&c, &json!({ "type": "state", "state": public_state(&c) }));
            return;
        }
    };
    // 2. batches
    let last_mark: Mark;
    loop {
        let wake = cell.lock().unwrap().wake.clone();
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(s.cfg.timing.batch_secs)) => {}
            _ = wake.notified() => {}
        }
        let (ends, agreed) = {
            let c = cell.lock().unwrap();
            (c.timeout_at - c.settle_window, c.settle_votes.iter().all(|v| *v))
        };
        let mark = match s.rpc.oracle_last(&feed, &s.cfg.oracle_asset).await {
            Ok(m) => m,
            Err(x) => {
                tracing::warn!("oracle: {x}");
                continue;
            }
        };
        if agreed || now() >= ends {
            last_mark = mark;
            break;
        }
        let latest = drand::round_at(now()).saturating_sub(1);
        let (dround, rnd) = match drand::fetch(&s.http, latest).await {
            Ok((r, rnd)) => (r.round, rnd),
            Err(x) => {
                tracing::warn!("drand {latest}: {x}");
                continue;
            }
        };
        let chain_nonce = s.rpc.get_session(&hub, sid).await.map(|c| c.nonce).unwrap_or(0);
        let (c2, e2, s2) = (cell.clone(), e.clone(), s.clone());
        let _ = tokio::task::spawn_blocking(move || {
            let mut c = c2.lock().unwrap();
            e2.accounts.activate();
            let mark_micro = price_to_micro(mark.price, decimals);
            let rec = c.engine.as_mut().unwrap().run_batch(&e2.accounts, mark, mark_micro, dround, rnd);
            // every batch yields a postable checkpoint at the chain's next nonce
            let root = c.engine.as_ref().unwrap().state_root();
            let deadline = now() + 600;
            let nonce = chain_nonce + 1;
            let d = digest::checkpoint_digest(&s2.ctx(), sid, nonce, deadline, &root, &mark);
            let sig = e2.keys.sign_hybrid(&d);
            c.checkpoint = Some(json!({
                "sessionId": sid.to_string(), "nonce": nonce, "deadline": deadline, "stateRoot": hex::encode(root),
                "mark": { "price": mark.price.to_string(), "timestamp": mark.timestamp },
                "digest": hex::encode(d), "signature": hex::encode(sig.ed), "pqSignature": hex::encode(&sig.pq),
            }));
            broadcast(&c, &json!({ "type": "batch", "batch": rec, "checkpoint": c.checkpoint }));
            for t in 0..c.traders.len() {
                send_account(&mut c, &e2.accounts, t, Some(mark_micro));
            }
        })
        .await;
    }
    // 3. settlement
    cell.lock().unwrap().phase = "settling";
    let mark_micro = price_to_micro(last_mark.price, decimals);
    let chain_nonce = s.rpc.get_session(&hub, sid).await.map(|c| c.nonce).unwrap_or(0);
    let (c2, e2, s2) = (cell.clone(), e.clone(), s.clone());
    let _ = tokio::task::spawn_blocking(move || {
        let mut c = c2.lock().unwrap();
        e2.accounts.activate();
        let v = settlement(&s2, &e2, &c, last_mark, mark_micro, chain_nonce + 1);
        c.settlement = Some(v);
        c.phase = "settlement-signed";
        broadcast(&c, &json!({ "type": "settlement", "state": public_state(&c) }));
    })
    .await;
}

/// Signs SessionHub.settle: payouts from the final encrypted equities at the
/// oracle mark, hybrid signature (ed25519 + ML-DSA-65).
fn settlement(s: &AppState, e: &Enclave, c: &Cell, mark: Mark, mark_micro: i64, nonce: u64) -> Value {
    let sid = c.session_id.unwrap();
    let m = c.engine.as_ref().unwrap();
    let payouts = m.payouts(&e.accounts, mark_micro);
    let root = m.state_root();
    let randomness = c.randomness.unwrap();
    let deadline = now() + 900;
    let d = digest::settle_digest(&s.ctx(), sid, nonce, deadline, &root, &mark, &randomness, &payouts);
    let sig = e.keys.sign_hybrid(&d);
    json!({
        "sessionId": sid.to_string(),
        "payouts": payouts.iter().map(|p| p.to_string()).collect::<Vec<_>>(),
        "stateRoot": hex::encode(root),
        "nonce": nonce,
        "deadline": deadline,
        "mark": { "price": mark.price.to_string(), "timestamp": mark.timestamp },
        "beaconRound": c.beacon_round,
        "randomness": hex::encode(randomness),
        "digest": hex::encode(d),
        "signature": hex::encode(sig.ed),
        "pqSignature": hex::encode(&sig.pq),
        "enclaveKey": hex::encode(e.keys.ed_public),
    })
}

/// Re-signs the settlement at the chain's current nonce (if a checkpoint landed after it was signed).
async fn sign_settlement(State(s): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let cell = match s.market(&id) {
        Ok(c) => c,
        Err(r) => return r,
    };
    let (sid, mark) = {
        let c = cell.lock().unwrap();
        let Some(prev) = c.settlement.as_ref() else {
            return err(StatusCode::CONFLICT, "trading has not ended");
        };
        let price: i128 = prev["mark"]["price"].as_str().unwrap_or("0").parse().unwrap_or(0);
        let ts = prev["mark"]["timestamp"].as_u64().unwrap_or(0);
        (c.session_id.unwrap(), Mark { price, timestamp: ts })
    };
    let hub = digest::contract_id_bytes(&s.cfg.hub).unwrap();
    let feed = digest::contract_id_bytes(&s.cfg.oracle).unwrap();
    let (nonce, decimals) = match (s.rpc.get_session(&hub, sid).await, s.rpc.oracle_decimals(&feed).await) {
        (Ok(c), Ok(d)) => (c.nonce + 1, d),
        _ => return err(StatusCode::BAD_GATEWAY, "could not read the session or the oracle"),
    };
    let res = tokio::task::spawn_blocking(move || {
        let mut c = cell.lock().unwrap();
        e.accounts.activate();
        let v = settlement(&s, &e, &c, mark, price_to_micro(mark.price, decimals), nonce);
        c.settlement = Some(v.clone());
        v
    })
    .await;
    match res {
        Ok(v) => Json(v).into_response(),
        Err(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "signing failed"),
    }
}

async fn ws_upgrade(State(s): State<Arc<AppState>>, Path(id): Path<String>, ws: WebSocketUpgrade) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let cell = match s.market(&id) {
        Ok(c) => c,
        Err(r) => return r,
    };
    ws.on_upgrade(move |socket| handle_socket(e, cell, socket))
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum ClientMsg {
    Auth { address: String, signature: String },
    /// an Order sealed to the enclave's order key (keys::OrderEnvelope)
    Order { envelope: OrderEnvelope },
    Cancel { order: u64 },
    /// stop trading and settle, once every trader of the market has asked
    Settle,
}

/// The message a trader signs (ed25519, their Stellar key) to join a market's socket.
pub fn auth_message(market_id: &str, nonce: &str) -> String {
    format!("lathra-ws-auth:{market_id}:{nonce}")
}

/// SEP-53: sha256("Stellar Signed Message:\n" || message), signed with ed25519.
pub fn sep53_digest(message: &str) -> [u8; 32] {
    digest::sha256(&[b"Stellar Signed Message:\n", message.as_bytes()])
}

async fn handle_socket(e: Arc<Enclave>, cell: Arc<Mutex<Cell>>, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let nonce = hex::encode(rand::random::<[u8; 16]>());
    let mid = cell.lock().unwrap().id.clone();
    if sink
        .send(Message::Text(json!({ "type": "challenge", "nonce": nonce }).to_string()))
        .await
        .is_err()
    {
        return;
    }
    // 1. authenticate
    let (trader, address) = loop {
        let Some(Ok(Message::Text(t))) = stream.next().await else { return };
        let Ok(ClientMsg::Auth { address, signature }) = serde_json::from_str::<ClientMsg>(&t) else {
            let _ = sink.send(Message::Text(json!({"type":"error","message":"authenticate first"}).to_string())).await;
            continue;
        };
        let idx = cell.lock().unwrap().traders.iter().position(|p| *p == address);
        let ok = idx.is_some()
            && player_key(&address)
                .ok()
                .and_then(|k| VerifyingKey::from_bytes(&k).ok())
                .zip(hex::decode(&signature).ok().and_then(|b| ed25519_dalek::Signature::from_slice(&b).ok()))
                .map(|(vk, sig)| {
                    let msg = auth_message(&mid, &nonce);
                    // raw ed25519 (a burner key) or SEP-53 signed message (Freighter signMessage)
                    vk.verify(msg.as_bytes(), &sig).is_ok() || vk.verify(&sep53_digest(&msg), &sig).is_ok()
                })
                .unwrap_or(false);
        if !ok {
            let _ = sink
                .send(Message::Text(json!({"type":"error","message":"not a trader of this market, or a bad signature"}).to_string()))
                .await;
            return;
        }
        break (idx.unwrap(), address);
    };
    let (tx, mut rx) = unbounded_channel::<String>();
    {
        let mut c = cell.lock().unwrap();
        c.sockets[trader].push(tx.clone());
        let _ = tx.send(json!({ "type": "welcome", "you": trader, "state": public_state(&c) }).to_string());
        c.delivered[trader] = 0;
    }
    {
        let (c2, fhe) = (cell.clone(), e.accounts.clone());
        let _ = tokio::task::spawn_blocking(move || {
            let mut c = c2.lock().unwrap();
            let mark = c.engine.as_ref().and_then(|m| m.batches.last().map(|b| b.mark_micro));
            fhe.activate();
            send_account(&mut c, &fhe, trader, mark);
        })
        .await;
    }
    let writer = tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            if sink.send(Message::Text(m)).await.is_err() {
                break;
            }
        }
    });
    // 2. sealed orders: decrypted here, inside the TD, and nowhere else
    let aad = order_aad(&mid, &address);
    while let Some(Ok(msg)) = stream.next().await {
        let Message::Text(t) = msg else { continue };
        let reply = |v: Value| {
            let _ = tx.send(v.to_string());
        };
        match serde_json::from_str::<ClientMsg>(&t) {
            Ok(ClientMsg::Order { envelope }) => {
                let order = e
                    .keys
                    .open_order(&envelope, &aad)
                    .map_err(|x| x.to_string())
                    .and_then(|pt| serde_json::from_slice::<Order>(&pt).map_err(|x| format!("not an order: {x}")));
                let res = {
                    let mut guard = cell.lock().unwrap();
                    let c = &mut *guard;
                    let phase = c.phase;
                    match (order, phase, c.engine.as_mut()) {
                        (Ok(o), "trading", Some(m)) => {
                            #[cfg(feature = "practice")]
                            let copy = o.clone();
                            let res = m.submit(trader, o);
                            #[cfg(feature = "practice")]
                            if let (Ok(id), Proof::Practice(_)) = (&res, &e.proof) {
                                let seen = crate::practice::SeenOrder::new(*id, trader, copy, &envelope);
                                c.seen.push(seen);
                            }
                            res
                        }
                        (Ok(_), phase, _) => Err(format!("orders are not accepted while {phase}")),
                        (Err(x), _, _) => Err(x),
                    }
                };
                match res {
                    // the reply carries the id only: the order's terms never leave the TD
                    Ok(id) => reply(json!({ "type": "accepted", "order": id })),
                    Err(m) => reply(json!({ "type": "error", "message": m })),
                }
            }
            Ok(ClientMsg::Cancel { order }) => {
                let ok = cell.lock().unwrap().engine.as_mut().map(|m| m.cancel(trader, order)).unwrap_or(false);
                reply(json!({ "type": "cancelled", "order": order, "ok": ok }));
            }
            Ok(ClientMsg::Settle) => {
                let mut c = cell.lock().unwrap();
                if c.phase == "trading" {
                    c.settle_votes[trader] = true;
                    if c.settle_votes.iter().all(|v| *v) {
                        c.wake.notify_one();
                    }
                    broadcast(&c, &json!({ "type": "state", "state": public_state(&c) }));
                } else {
                    reply(json!({ "type": "error", "message": format!("nothing to settle while {}", c.phase) }));
                }
            }
            Ok(ClientMsg::Auth { .. }) => reply(json!({ "type": "error", "message": "already authenticated" })),
            Err(_) => reply(json!({ "type": "error", "message": "unknown message" })),
        }
    }
    writer.abort();
}
