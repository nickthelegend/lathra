//! HTTP + WebSocket API. Every session route is gated on the TEE: without a
//! verified TDX quote the sequencer answers 503 with `SETUP_REQUIRED`.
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
use ed25519_dalek::{Signer, SigningKey, Verifier, VerifyingKey};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

use crate::{
    chain::{player_key, Rpc},
    digest::{self, Ctx},
    drand,
    fhe::FheEngine,
    game::{Match, HANDS},
    tee::TdxQuote,
};

pub struct Config {
    pub hub: String,
    pub beacon: String,
    pub rpc_url: String,
    pub passphrase: String,
    pub read_account: String,
    pub token: String,
    pub dstack_socket: Option<String>,
    pub port: u16,
}

pub struct Enclave {
    pub signing: SigningKey,
    pub public: [u8; 32],
    pub quote: TdxQuote,
    pub measurement: String,
    pub quote_hash: String,
    pub fhe: Arc<FheEngine>,
}

pub enum Readiness {
    Ready(Arc<Enclave>),
    Setup(String),
}

struct Game {
    id: String,
    players: [String; 2],
    stake: i128,
    beacon_round: u64,
    timeout_secs: u64,
    session_id: Option<u64>,
    deposited: [bool; 2],
    phase: &'static str,
    error: Option<String>,
    m: Match,
    settlement: Option<Value>,
    sockets: [Vec<UnboundedSender<String>>; 2],
}

pub struct AppState {
    pub cfg: Config,
    pub readiness: Readiness,
    pub rpc: Rpc,
    pub http: reqwest::Client,
    games: Mutex<HashMap<String, Arc<Mutex<Game>>>>,
}

impl AppState {
    pub fn new(cfg: Config, readiness: Readiness, rpc: Rpc) -> Arc<Self> {
        Arc::new(AppState {
            cfg,
            readiness,
            rpc,
            http: reqwest::Client::new(),
            games: Mutex::new(HashMap::new()),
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

    fn game(&self, id: &str) -> Result<Arc<Mutex<Game>>, Response> {
        self.games
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "unknown game"))
    }

    fn ctx(&self) -> Ctx {
        Ctx {
            network_id: digest::network_id(&self.cfg.passphrase),
            hub: digest::contract_id_bytes(&self.cfg.hub).expect("hub is a contract id"),
        }
    }
}

fn err(code: StatusCode, msg: impl Into<String>) -> Response {
    (code, Json(json!({ "error": msg.into() }))).into_response()
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs()
}

pub fn router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/status", get(status))
        .route("/attestation", get(attestation))
        .route("/games", post(create_game))
        .route("/games/:id", get(game_state))
        .route("/games/:id/session", post(bind_session))
        .route("/games/:id/ws", get(ws_upgrade))
        .layer(tower_http::cors::CorsLayer::permissive())
        .with_state(state)
}

async fn status(State(s): State<Arc<AppState>>) -> Json<Value> {
    let base = json!({
        "hub": s.cfg.hub, "beacon": s.cfg.beacon, "network": s.cfg.passphrase, "token": s.cfg.token,
    });
    let mut v = match &s.readiness {
        Readiness::Setup(reason) => json!({ "ready": false, "reason": reason }),
        Readiness::Ready(e) => {
            let registered = s
                .rpc
                .simulate(
                    &digest::contract_id_bytes(&s.cfg.hub).unwrap(),
                    "get_enclave",
                    vec![stellar_xdr::ScVal::Bytes(e.public.to_vec().try_into().unwrap())],
                )
                .await
                .map(|v| !matches!(v, stellar_xdr::ScVal::Void))
                .unwrap_or(false);
            json!({
                "ready": true,
                "enclaveKey": hex::encode(e.public),
                "measurement": e.measurement,
                "quoteHash": e.quote_hash,
                "registered": registered,
                "fhe": { "scheme": "TFHE (tfhe-rs, default parameters)", "keygenMs": e.fhe.keygen_time.as_millis() },
            })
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
    Json(json!({
        "quote": hex::encode(&e.quote.quote),
        "eventLog": e.quote.event_log,
        "sessionKey": hex::encode(e.public),
        "reportData": hex::encode(digest::report_data(&e.public)),
        "measurement": e.measurement,
        "quoteHash": e.quote_hash,
    }))
    .into_response()
}

#[derive(Deserialize)]
struct CreateGame {
    creator: String,
    opponent: String,
    /// stroops of the session token per player
    stake: String,
}

async fn create_game(State(s): State<Arc<AppState>>, Json(req): Json<CreateGame>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    if player_key(&req.creator).is_err() || player_key(&req.opponent).is_err() || req.creator == req.opponent {
        return err(StatusCode::BAD_REQUEST, "creator and opponent must be two different G... accounts");
    }
    let stake: i128 = match req.stake.parse() {
        Ok(v) if v > 0 => v,
        _ => return err(StatusCode::BAD_REQUEST, "stake must be a positive integer (stroops)"),
    };
    let seed: [u8; 32] = rand::random();
    let m = Match::new(seed);
    let id = hex::encode(rand::random::<[u8; 8]>());
    // ~2 minutes ahead: in the future when the open transaction lands
    let beacon_round = drand::round_at(now()) + 40;
    let g = Game {
        id: id.clone(),
        players: [req.creator, req.opponent],
        stake,
        beacon_round,
        timeout_secs: 1800,
        session_id: None,
        deposited: [false, false],
        phase: "awaiting-session",
        error: None,
        settlement: None,
        sockets: [Vec::new(), Vec::new()],
        m,
    };
    let body = json!({
        "gameId": id,
        "enclaveKey": hex::encode(e.public),
        "seedCommitment": hex::encode(g.m.seed_commitment),
        "beaconRound": beacon_round,
        "hub": s.cfg.hub,
        "token": s.cfg.token,
        "stake": stake.to_string(),
        "players": g.players,
        "timeoutSecs": g.timeout_secs,
    });
    s.games.lock().unwrap().insert(id, Arc::new(Mutex::new(g)));
    Json(body).into_response()
}

fn public_state(g: &Game) -> Value {
    json!({
        "gameId": g.id,
        "sessionId": g.session_id,
        "players": g.players,
        "stake": g.stake.to_string(),
        "beaconRound": g.beacon_round,
        "deposited": g.deposited,
        "phase": g.phase,
        "error": g.error,
        "hand": g.m.hand,
        "hands": HANDS,
        "turn": g.m.turn,
        "bids": g.m.bids,
        "results": g.m.results,
        "chipCiphertextDigests": g.m.chip_digests(),
        "finalChips": g.m.final_chips(),
        "settlement": g.settlement,
    })
}

async fn game_state(State(s): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    match s.game(&id) {
        Ok(g) => Json(public_state(&g.lock().unwrap())).into_response(),
        Err(r) => r,
    }
}

#[derive(Deserialize)]
struct BindSession {
    #[serde(rename = "sessionId")]
    session_id: u64,
}

async fn bind_session(State(s): State<Arc<AppState>>, Path(id): Path<String>, Json(req): Json<BindSession>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let game = match s.game(&id) {
        Ok(g) => g,
        Err(r) => return r,
    };
    let hub = digest::contract_id_bytes(&s.cfg.hub).unwrap();
    let chain = match s.rpc.get_session(&hub, req.session_id).await {
        Ok(c) => c,
        Err(x) => return err(StatusCode::BAD_GATEWAY, format!("could not read session {}: {x}", req.session_id)),
    };
    {
        let mut g = game.lock().unwrap();
        let checks = [
            (chain.enclave == hex::encode(e.public), "names a different enclave key"),
            (chain.seed_commitment == hex::encode(g.m.seed_commitment), "has a different seed commitment"),
            (chain.beacon_round == g.beacon_round, "has a different drand round"),
            (chain.players == g.players.to_vec(), "has different players"),
            (chain.stake == g.stake, "has a different stake"),
            (chain.token == s.cfg.token, "uses a different token"),
            (chain.status == 0, "is not open"),
        ];
        if let Some((_, why)) = checks.iter().find(|(ok, _)| !ok) {
            return err(StatusCode::CONFLICT, format!("session {} {why}", req.session_id));
        }
        if g.session_id.is_some() {
            return err(StatusCode::CONFLICT, "this game is already bound to a session");
        }
        g.session_id = Some(req.session_id);
        g.phase = "awaiting-deposits";
    }
    tokio::spawn(watch(s.clone(), e, game.clone()));
    Json(json!({ "ok": true })).into_response()
}

fn send_to(g: &Game, player: usize, msg: &Value) {
    let text = msg.to_string();
    for tx in &g.sockets[player] {
        let _ = tx.send(text.clone());
    }
}

fn broadcast(g: &Game, msg: &Value) {
    send_to(g, 0, msg);
    send_to(g, 1, msg);
}

fn send_own_dice(g: &Game, fhe: &FheEngine, player: usize) {
    if let Ok(d) = g.m.own_dice(fhe, player) {
        send_to(g, player, &json!({ "type": "your-dice", "hand": g.m.hand, "dice": d }));
    }
}

/// Waits for both deposits on chain and for the drand round, then deals.
async fn watch(s: Arc<AppState>, e: Arc<Enclave>, game: Arc<Mutex<Game>>) {
    let hub = digest::contract_id_bytes(&s.cfg.hub).unwrap();
    let (sid, round) = {
        let g = game.lock().unwrap();
        (g.session_id.unwrap(), g.beacon_round)
    };
    loop {
        tokio::time::sleep(Duration::from_secs(4)).await;
        let chain = match s.rpc.get_session(&hub, sid).await {
            Ok(c) => c,
            Err(x) => {
                tracing::warn!("session {sid}: {x}");
                continue;
            }
        };
        {
            let mut g = game.lock().unwrap();
            g.deposited = [chain.deposited[0], chain.deposited[1]];
            if chain.status != 0 || now() >= chain.timeout_at {
                g.phase = "closed";
                g.error = Some("the session timed out or closed on chain before the game started".into());
                broadcast(&g, &json!({ "type": "state", "state": public_state(&g) }));
                return;
            }
            broadcast(&g, &json!({ "type": "state", "state": public_state(&g) }));
            if !(g.deposited[0] && g.deposited[1]) {
                continue;
            }
            g.phase = "awaiting-beacon";
        }
        if now() < drand::round_time(round) + 2 {
            continue;
        }
        let randomness = match drand::fetch(&s.http, round).await {
            Ok((_, r)) => r,
            Err(x) => {
                tracing::warn!("drand round {round}: {x}");
                continue;
            }
        };
        let g2 = game.clone();
        let fhe = e.fhe.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let mut g = g2.lock().unwrap();
            fhe.activate();
            g.m.start(&fhe, sid, randomness);
            g.phase = "bidding";
            broadcast(&g, &json!({ "type": "state", "state": public_state(&g) }));
            send_own_dice(&g, &fhe, 0);
            send_own_dice(&g, &fhe, 1);
        })
        .await;
        return;
    }
}

async fn ws_upgrade(State(s): State<Arc<AppState>>, Path(id): Path<String>, ws: WebSocketUpgrade) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let game = match s.game(&id) {
        Ok(g) => g,
        Err(r) => return r,
    };
    ws.on_upgrade(move |socket| handle_socket(s, e, game, socket))
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum ClientMsg {
    Auth { address: String, signature: String },
    Bid { quantity: u8, face: u8 },
    Liar,
}

/// The message a player signs (ed25519, their Stellar key) to join a game's socket.
pub fn auth_message(game_id: &str, nonce: &str) -> String {
    format!("lathra-ws-auth:{game_id}:{nonce}")
}

/// SEP-53: sha256("Stellar Signed Message:\n" || message), signed with ed25519.
pub fn sep53_digest(message: &str) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(b"Stellar Signed Message:\n");
    h.update(message.as_bytes());
    h.finalize().into()
}

async fn handle_socket(s: Arc<AppState>, e: Arc<Enclave>, game: Arc<Mutex<Game>>, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let nonce = hex::encode(rand::random::<[u8; 16]>());
    let gid = game.lock().unwrap().id.clone();
    if sink
        .send(Message::Text(json!({ "type": "challenge", "nonce": nonce }).to_string()))
        .await
        .is_err()
    {
        return;
    }
    // 1. authenticate
    let player = loop {
        let Some(Ok(Message::Text(t))) = stream.next().await else { return };
        let Ok(ClientMsg::Auth { address, signature }) = serde_json::from_str::<ClientMsg>(&t) else {
            let _ = sink.send(Message::Text(json!({"type":"error","message":"authenticate first"}).to_string())).await;
            continue;
        };
        let idx = game.lock().unwrap().players.iter().position(|p| *p == address);
        let ok = idx.is_some()
            && player_key(&address)
                .ok()
                .and_then(|k| VerifyingKey::from_bytes(&k).ok())
                .zip(hex::decode(&signature).ok().and_then(|b| ed25519_dalek::Signature::from_slice(&b).ok()))
                .map(|(vk, sig)| {
                    let msg = auth_message(&gid, &nonce);
                    // raw ed25519 (a burner key) or SEP-53 signed message (Freighter signMessage)
                    vk.verify(msg.as_bytes(), &sig).is_ok() || vk.verify(&sep53_digest(&msg), &sig).is_ok()
                })
                .unwrap_or(false);
        if !ok {
            let _ = sink
                .send(Message::Text(json!({"type":"error","message":"not a player of this game, or a bad signature"}).to_string()))
                .await;
            return;
        }
        break idx.unwrap();
    };
    let (tx, mut rx) = unbounded_channel::<String>();
    {
        let mut g = game.lock().unwrap();
        g.sockets[player].push(tx.clone());
        let _ = tx.send(json!({ "type": "welcome", "you": player, "state": public_state(&g) }).to_string());
        if g.m.is_dealt() {
            send_own_dice(&g, &e.fhe, player);
        }
    }
    let writer = tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            if sink.send(Message::Text(m)).await.is_err() {
                break;
            }
        }
    });
    // 2. moves (instant, off chain)
    while let Some(Ok(msg)) = stream.next().await {
        let Message::Text(t) = msg else { continue };
        let reply_err = |m: String| {
            let _ = tx.send(json!({ "type": "error", "message": m }).to_string());
        };
        match serde_json::from_str::<ClientMsg>(&t) {
            Ok(ClientMsg::Bid { quantity, face }) => {
                let mut g = game.lock().unwrap();
                match g.m.bid(player, quantity, face) {
                    Ok(b) => broadcast(&g, &json!({ "type": "bid", "bid": b, "state": public_state(&g) })),
                    Err(x) => reply_err(x.to_string()),
                }
            }
            Ok(ClientMsg::Liar) => {
                let (g2, fhe, s2, e2) = (game.clone(), e.fhe.clone(), s.clone(), e.clone());
                {
                    let g = game.lock().unwrap();
                    broadcast(&g, &json!({ "type": "resolving", "by": player }));
                }
                let res = tokio::task::spawn_blocking(move || {
                    let mut g = g2.lock().unwrap();
                    let r = g.m.call_liar(&fhe, player);
                    match r {
                        Ok(result) => {
                            if g.m.is_finished() {
                                g.phase = "finished";
                                g.settlement = Some(settlement(&s2, &e2, &g));
                            }
                            broadcast(&g, &json!({ "type": "reveal", "result": result, "state": public_state(&g) }));
                            if !g.m.is_finished() {
                                send_own_dice(&g, &fhe, 0);
                                send_own_dice(&g, &fhe, 1);
                            }
                            Ok(())
                        }
                        Err(x) => Err(x.to_string()),
                    }
                })
                .await;
                if let Ok(Err(m)) = res {
                    reply_err(m);
                }
            }
            Ok(ClientMsg::Auth { .. }) => reply_err("already authenticated".into()),
            Err(_) => reply_err("unknown message".into()),
        }
    }
    writer.abort();
}

/// Signs the final result for SessionHub.settle (nonce 1: the game never checkpoints).
fn settlement(s: &AppState, e: &Enclave, g: &Game) -> Value {
    let sid = g.session_id.unwrap();
    let pot = g.stake * 2;
    let payouts = g.m.payouts(pot).expect("finished");
    let root = g.m.state_root();
    let randomness = g.m.randomness().expect("dealt");
    let deadline = now() + 900;
    let d = digest::settle_digest(&s.ctx(), sid, 1, deadline, &root, &randomness, &payouts);
    let sig = e.signing.sign(&d);
    json!({
        "sessionId": sid,
        "payouts": payouts.iter().map(|p| p.to_string()).collect::<Vec<_>>(),
        "stateRoot": hex::encode(root),
        "nonce": 1,
        "deadline": deadline,
        "beaconRound": g.beacon_round,
        "randomness": hex::encode(randomness),
        "digest": hex::encode(d),
        "signature": hex::encode(sig.to_bytes()),
        "enclaveKey": hex::encode(e.public),
    })
}
