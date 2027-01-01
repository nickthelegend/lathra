//! HTTP + WebSocket API. Every session route is gated on the TEE: without a
//! verified TDX quote the server answers 503 with `SETUP_REQUIRED`. The one
//! other way to open the gate is the separate practice build (practice.rs),
//! which says "unattested" in every answer.
//!
//! POST /apps takes an app somebody made (hosted.rs).
//!
//! Flow of a session: POST /apps/:app/sessions makes it -> the players take
//! their seats -> the opener asks for the terms and opens it on SessionHub ->
//! everybody deposits -> sealed messages over the socket (session.rs) -> the
//! enclave signs the settlement (ed25519 + ML-DSA-65) that anyone submits.
//! An auction asked for as `proven` has its own contract and ends with a
//! zero-knowledge proof in place of the signatures (proven.rs).
//!
//! The trading page's older routes, /markets, are in markets.rs.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    body::Bytes,
    extract::{
        rejection::BytesRejection,
        ws::{Message, WebSocket},
        DefaultBodyLimit, Path, State, WebSocketUpgrade,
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
use tokio::sync::mpsc::unbounded_channel;

use crate::{
    accounts::Engine,
    app::{amount, text, App, Apps},
    apps::auction::Sealed,
    chain::{player_key, Rpc},
    digest::{self, Ctx},
    drand, hosted,
    keys::{EnclaveKeys, OrderEnvelope},
    markets, pace,
    perps::{MAX_LEVERAGE, MM_DIVISOR},
    proven,
    session::{self, final_randomness, Cell, Phase, Terms, LEAD_ROUNDS, SETTLE_WINDOW},
    tee::TdxQuote,
    watch,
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
    /// Short markets, so one person can finish a round in a few minutes.
    #[cfg(not(feature = "fhe"))]
    pub const SHORT: Timing = Timing { batch_secs: 6, timeout_secs: 900, settle_window_secs: 120, beacon_lead_rounds: 10 };
    /// On encrypted accounts one match takes up to five minutes, on a single processor. Opening and closing a position may each meet two
    /// of them, and the last one has to be over well before the timeout.
    #[cfg(feature = "fhe")]
    pub const SHORT: Timing = Timing { batch_secs: 30, timeout_secs: 2400, settle_window_secs: 600, beacon_lead_rounds: 10 };
    #[cfg(not(feature = "fhe"))]
    pub const ATTESTED: Timing = Timing::SHORT;
    /// 30 minutes to trade and 15 to be paid out. The one processor there has room for one round of private perps at a time, so somebody who
    /// walks away should not hold the place for long, and the match that runs when trading ends takes 7 to 8 minutes (tests/server_gate.rs).
    #[cfg(feature = "fhe")]
    pub const ATTESTED: Timing =
        Timing { batch_secs: 60, timeout_secs: 2700, settle_window_secs: 900, beacon_lead_rounds: 40 };
}

/// Sessions kept at once: far more than one machine runs, and few enough that a stranger can't fill its memory.
const MOST: usize = 2000;
/// A session is forgotten so long after its time is over.
const FORGET_SECS: u64 = 2 * 3600;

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
impl Proof {
    /// Does this server refuse a line that is not sealed? Always: whoever ends TLS in front of it could read the rest. Only a practice
    /// venue can be told to take the lines of SDK 0.2 too, for the hour in which its page changes.
    fn sealed_only(&self) -> bool {
        match self {
            Proof::Tdx { .. } => true,
            #[cfg(feature = "practice")]
            Proof::Practice(_) => std::env::var_os("LATHRA_OLD_SDK").is_none(),
        }
    }
    /// May a trader show the other one their encrypted account (`watch.rs`)? Our bot does, and only on the practice venue.
    pub(crate) fn may_show(&self) -> bool {
        !matches!(self, Proof::Tdx { .. })
    }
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

pub struct AppState {
    pub cfg: Config,
    pub readiness: Readiness,
    pub rpc: Rpc,
    pub http: reqwest::Client,
    pub apps: Apps,
    /// what players won, encrypted (`purse.rs`)
    #[cfg(feature = "fhe")]
    pub(crate) purses: crate::purse::Purses,
    /// numbers that anybody encrypted and has calculated here (`fhe_code.rs`)
    #[cfg(feature = "fhe")]
    pub(crate) code: crate::fhe_code::Code,
    /// by id
    sessions: Mutex<HashMap<String, Arc<Mutex<Cell>>>>,
}

impl AppState {
    pub fn new(cfg: Config, readiness: Readiness, rpc: Rpc) -> Arc<Self> {
        AppState::with(cfg, readiness, rpc, Apps::lathra())
    }
    pub fn with(cfg: Config, readiness: Readiness, rpc: Rpc, apps: Apps) -> Arc<Self> {
        Arc::new(AppState {
            cfg,
            readiness,
            rpc,
            http: reqwest::Client::new(),
            apps,
            #[cfg(feature = "fhe")]
            purses: Default::default(),
            #[cfg(feature = "fhe")]
            code: Default::default(),
            sessions: Mutex::new(HashMap::new()),
        })
    }

    pub(crate) fn enclave(&self) -> Result<Arc<Enclave>, Response> {
        match &self.readiness {
            Readiness::Ready(e) => Ok(e.clone()),
            Readiness::Setup(reason) => Err((
                StatusCode::SERVICE_UNAVAILABLE,
                Json(json!({ "error": reason, "setupRequired": true })),
            )
                .into_response()),
        }
    }

    #[cfg(any(feature = "practice", feature = "fhe"))]
    pub(crate) fn cells(&self) -> Vec<Arc<Mutex<Cell>>> {
        self.sessions.lock().unwrap().values().cloned().collect()
    }

    /// Keeps a new session, and forgets those that were over long ago.
    pub(crate) fn keep(&self, cell: Cell) -> Result<(), Response> {
        let mut all = self.sessions.lock().unwrap();
        // one whose app is thinking right now is not over
        all.retain(|_, c| c.try_lock().map_or(true, |c| now() < c.timeout_at.max(c.made + c.timeout_secs) + FORGET_SECS));
        if all.len() >= MOST {
            return Err(err(StatusCode::SERVICE_UNAVAILABLE, "this server is full, try again later"));
        }
        if all.contains_key(&cell.id) {
            return Err(err(StatusCode::CONFLICT, "there is a session with this salt already"));
        }
        all.insert(cell.id.clone(), Arc::new(Mutex::new(cell)));
        Ok(())
    }
    /// Is any stake in play, or about to be?
    pub(crate) fn busy(&self) -> bool {
        let all: Vec<_> = self.sessions.lock().unwrap().values().cloned().collect();
        all.iter().any(|c| {
            let c = c.lock().unwrap();
            let on = match c.phase {
                Phase::Seats | Phase::Signed | Phase::Failed => false,
                Phase::Opening => c.beacon_round > 0 || c.proven.as_ref().is_some_and(|p| p.watching),
                _ => true,
            };
            on && now() < c.timeout_at.max(c.made + c.timeout_secs)
        })
    }
    fn find(&self, id: &str) -> Option<Arc<Mutex<Cell>>> {
        self.sessions.lock().unwrap().get(id).cloned()
    }
    pub(crate) fn market(&self, id: &str) -> Result<Arc<Mutex<Cell>>, Response> {
        self.find(id)
            .filter(|c| c.lock().unwrap().market)
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "unknown market"))
    }
    fn session(&self, app: &str, id: &str) -> Result<Arc<Mutex<Cell>>, Response> {
        self.find(id)
            .filter(|c| {
                let c = c.lock().unwrap();
                !c.market && c.name == app
            })
            .ok_or_else(|| err(StatusCode::NOT_FOUND, "unknown session"))
    }

    pub(crate) fn ctx(&self) -> Ctx {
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
        .route("/apps", get(apps).post(hand_in).layer(DefaultBodyLimit::max(hosted::LARGEST)))
        .route("/apps/:app/sessions", post(create))
        .route("/sessions/:id", get(by_id))
        .route("/apps/:app/sessions/:id", get(state_of))
        .route("/apps/:app/sessions/:id/seat", post(take_seat))
        .route("/apps/:app/sessions/:id/terms", post(terms))
        .route("/apps/:app/sessions/:id/settlement", post(settlement))
        .route("/apps/:app/sessions/:id/ws", get(line))
        .merge(markets::routes());
    #[cfg(feature = "fhe")]
    let r = r.merge(crate::purse::routes()).merge(crate::fhe_code::routes());
    #[cfg(feature = "practice")]
    let r = r.merge(crate::practice::routes(&state));
    r.layer(tower_http::cors::CorsLayer::permissive())
        .with_state(state)
}

async fn status(State(s): State<Arc<AppState>>) -> Json<Value> {
    let base = json!({
        "hub": s.cfg.hub, "beacon": s.cfg.beacon, "network": s.cfg.passphrase, "token": s.cfg.token,
        "oracle": { "contract": s.cfg.oracle, "asset": s.cfg.oracle_asset },
        "apps": s.apps.names(),
        "provenAuction": s.apps.has("auction").then(proven::contract),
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
                "accounts": { "scheme": Engine::SCHEME, "keygenMs": e.accounts.keygen_time.as_millis(), "matchMs": pace::match_ms(), "window": watch::HERE, "payouts": cfg!(feature = "fhe") },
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

async fn apps(State(s): State<Arc<AppState>>) -> Json<Value> {
    Json(json!({ "apps": s.apps.names() }))
}

/// An app somebody made, as the wasm file itself. Its address is `name@code`, with whatever name they like.
async fn hand_in(State(s): State<Arc<AppState>>, wasm: Result<Bytes, BytesRejection>) -> Response {
    if let Err(r) = s.enclave() {
        return r;
    }
    let Ok(wasm) = wasm else {
        return err(StatusCode::PAYLOAD_TOO_LARGE, hosted::too_large());
    };
    match tokio::task::spawn_blocking(move || s.apps.hand_in(&wasm)).await {
        Ok(Ok(code)) => Json(json!({ "code": hex::encode(code) })).into_response(),
        Ok(Err(why)) => err(StatusCode::BAD_REQUEST, why),
        Err(_) => err(StatusCode::BAD_REQUEST, "this app can't be read"),
    }
}

/// A session as everybody may see it. Amounts in whole tokens.
pub(crate) fn session_state(c: &Cell) -> Value {
    let has_terms = c.beacon_round > 0;
    json!({
        "id": c.id,
        "app": c.name,
        "params": c.params,
        "phase": match c.phase {
            Phase::Seats => "seats",
            Phase::Opening => "opening",
            Phase::Deposits | Phase::Beacon => "deposits",
            Phase::Running => "running",
            Phase::Drawing => "drawing",
            Phase::Signed => "signed",
            Phase::Failed => "failed",
        },
        "error": c.error,
        "opener": c.opener,
        "players": c.players,
        "deposited": c.deposited,
        "done": c.votes,
        "stake": text(c.stake),
        "token": c.token,
        "timeoutSecs": c.timeout_secs,
        "endsAt": (c.timeout_at > 0).then(|| c.ends_at()),
        "salt": c.salt,
        "seedHash": hex::encode(c.seed_hash()),
        "seedCommitment": c.seed_commitment(),
        // the opener needs it to open the session on Stellar: a drand round that is still to come
        "beaconRound": has_terms.then_some(c.beacon_round),
        "randomAt": has_terms.then(|| drand::round_time(c.beacon_round)),
        "result": c.settlement.as_ref().filter(|_| c.proven.is_none()).map(|r| result(c, r)),
        // the contract that takes a proof, and the proof with what it is about
        "proven": c.proven.as_ref().map(|p| json!({ "contract": p.contract, "end": c.settlement })),
    })
}

fn result(c: &Cell, signed: &Value) -> Value {
    let tokens: Vec<String> = signed["payouts"].as_array().unwrap().iter().map(|p| text(p.as_str().unwrap().parse().unwrap())).collect();
    let drand = signed["randomness"].as_str().unwrap();
    let mut r = signed.clone();
    let more = json!({
        "payouts": tokens,
        "drand": drand,
        "drandRound": c.beacon_round,
        "seed": hex::encode(c.seed),
        "randomness": hex::encode(final_randomness(&c.seed, &hex::decode(drand).unwrap().try_into().unwrap())),
        "log": c.log.iter().map(hex::encode).collect::<Vec<_>>(),
    });
    r.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    r.as_object_mut().unwrap().remove("beaconRound");
    r
}

#[derive(Deserialize)]
struct Create {
    /// whoever opens it on Stellar; one of the players
    opener: String,
    /// 32 bytes, hex. The contract derives the session's number from the opener and this.
    salt: String,
    /// addresses, or "free" for a seat somebody takes later
    players: Vec<String>,
    /// whole tokens, each player
    stake: Value,
    /// a token contract
    token: String,
    #[serde(default)]
    params: Value,
    /// from the opening on Stellar to the last message
    #[serde(default = "five_minutes")]
    seconds: u64,
    /// an auction that ends with a proof (`proven.rs`). SDKs before 0.4 don't ask for it.
    #[serde(default)]
    proven: bool,
}
fn five_minutes() -> u64 {
    300
}

async fn create(State(s): State<Arc<AppState>>, Path(app): Path<String>, Json(req): Json<Create>) -> Response {
    if let Err(r) = s.enclave() {
        return r;
    }
    let bad = |why: String| err(StatusCode::BAD_REQUEST, why);
    let players: Vec<Option<String>> = req.players.iter().map(|p| (p != "free").then(|| p.clone())).collect();
    let named: Vec<&String> = players.iter().flatten().collect();
    if !(2..=6).contains(&players.len()) {
        return bad("2 to 6 players".into());
    }
    if named.iter().enumerate().any(|(i, p)| named[..i].contains(p)) {
        return bad("the same player twice".into());
    }
    if named.iter().any(|p| player_key(p).is_err()) {
        return bad("a player is a G... account, or \"free\"".into());
    }
    let Some(opener) = players.iter().position(|p| p.as_ref() == Some(&req.opener)) else {
        return bad("whoever opens a session is one of its players".into());
    };
    let stake = match amount(&req.stake) {
        Ok(v) if v > 0 => v,
        Ok(_) => return bad("the stake must be more than 0".into()),
        Err(x) => return bad(x),
    };
    if digest::contract_id_bytes(&req.token).is_err() {
        return bad("the token is a C... contract".into());
    }
    if !(30..=3600).contains(&req.seconds) {
        return bad("a session lasts 30 to 3600 seconds".into());
    }
    if req.params.to_string().len() > 2000 {
        return bad("params: 2000 characters at most".into());
    }
    let number = match hex::decode(&req.salt).ok().and_then(|b| <[u8; 32]>::try_from(b).ok()) {
        Some(salt) => digest::session_id(&req.opener, &salt).expect("the opener is an account"),
        None => return bad("the salt is 32 bytes in hex".into()),
    };
    if req.proven && (app != "auction" || !s.apps.has(&app)) {
        return bad("only an auction ends with a proof".into());
    }
    let (s2, name, params, n) = (s.clone(), app.clone(), req.params.clone(), players.len());
    let open = move || match req.proven {
        true => Sealed::open(&params, n, stake).map(|a| Box::new(a) as Box<dyn App>),
        false => s2.apps.open(&name, &params, n, stake),
    };
    let rules = match tokio::task::spawn_blocking(open).await {
        Ok(Ok(a)) => a,
        Ok(Err(x)) => return err(if s.apps.has(&app) { StatusCode::BAD_REQUEST } else { StatusCode::NOT_FOUND }, x),
        Err(_) => return bad("the app broke on this".into()),
    };
    let mut cell = Cell::new(
        Terms {
            id: format!("{number:016x}"),
            market: false,
            name: app,
            params: req.params,
            opener,
            players,
            stake,
            token: req.token,
            timeout_secs: req.seconds + SETTLE_WINDOW,
            settle_window: SETTLE_WINDOW,
        },
        rules,
    );
    cell.number = Some(number);
    cell.salt = req.salt;
    cell.proven = req.proven.then(|| proven::Deal { contract: proven::contract(), watching: false });
    let state = session_state(&cell);
    match s.keep(cell) {
        Ok(()) => Json(state).into_response(),
        Err(r) => r,
    }
}

type Session = Path<(String, String)>;

/// For who has a link: it names the session, not the app.
async fn by_id(State(s): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    match s.find(&id).map(|c| c.lock().unwrap().name.clone()) {
        Some(app) => state_of(State(s), Path((app, id))).await,
        None => err(StatusCode::NOT_FOUND, "unknown session"),
    }
}

async fn state_of(State(s): State<Arc<AppState>>, Path((app, id)): Session) -> Response {
    match s.session(&app, &id) {
        Ok(c) => Json(session_state(&c.lock().unwrap())).into_response(),
        Err(r) => r,
    }
}

#[derive(Deserialize)]
struct TakeSeat {
    player: String,
}

/// The next free seat, or the one this player has already.
async fn take_seat(State(s): State<Arc<AppState>>, Path((app, id)): Session, Json(req): Json<TakeSeat>) -> Response {
    let cell = match s.session(&app, &id) {
        Ok(c) => c,
        Err(r) => return r,
    };
    if player_key(&req.player).is_err() {
        return err(StatusCode::BAD_REQUEST, "a player is a G... account");
    }
    let mut c = cell.lock().unwrap();
    if c.seat_of(&req.player).is_none() {
        let Some(free) = c.players.iter().position(Option::is_none) else {
            return err(StatusCode::CONFLICT, "every seat is taken");
        };
        c.players[free] = Some(req.player);
        if c.players.iter().all(Option::is_some) {
            c.phase = Phase::Opening;
        }
        c.tell_state();
    }
    Json(session_state(&c)).into_response()
}

/// The opener is about to open the session on Stellar: from now its drand number is 39 seconds away. Asked again, the answer stays
/// the same until that number is out.
async fn terms(State(s): State<Arc<AppState>>, Path((app, id)): Session) -> Response {
    let (e, cell) = match (s.enclave(), s.session(&app, &id)) {
        (Ok(e), Ok(c)) => (e, c),
        (Err(r), _) | (_, Err(r)) => return r,
    };
    let mut c = cell.lock().unwrap();
    match c.phase {
        Phase::Seats => return err(StatusCode::CONFLICT, "not every seat is taken yet"),
        // no drand number decides here, so nothing has to be fixed: from now on the server looks for it on Stellar
        Phase::Opening if c.proven.is_some() => {
            let p = c.proven.as_mut().unwrap();
            if !std::mem::replace(&mut p.watching, true) {
                tokio::spawn(proven::run(s.clone(), cell.clone()));
            }
        }
        Phase::Opening if c.beacon_round == 0 => {
            c.beacon_round = drand::round_at(now()) + LEAD_ROUNDS;
            tokio::spawn(session::run(s.clone(), e, cell.clone()));
        }
        _ => {}
    }
    Json(session_state(&c)).into_response()
}

/// Signs the result again at the chain's current nonce, for 15 more minutes.
pub(crate) async fn sign_again(s: &AppState, e: &Enclave, cell: &Mutex<Cell>) -> Result<(), Response> {
    let number = {
        let c = cell.lock().unwrap();
        if c.settlement.is_none() {
            return Err(err(StatusCode::CONFLICT, "trading has not ended"));
        }
        if c.proven.is_some() {
            return Ok(()); // a proof doesn't grow old
        }
        c.number.unwrap()
    };
    let hub = digest::contract_id_bytes(&s.cfg.hub).unwrap();
    let Ok(chain) = s.rpc.get_session(&hub, number).await else {
        return Err(err(StatusCode::BAD_GATEWAY, "could not read the session or the oracle"));
    };
    let mut c = cell.lock().unwrap();
    c.settlement = Some(session::sign(s, e, &c, chain.nonce + 1));
    Ok(())
}

async fn settlement(State(s): State<Arc<AppState>>, Path((app, id)): Session) -> Response {
    let (e, cell) = match (s.enclave(), s.session(&app, &id)) {
        (Ok(e), Ok(c)) => (e, c),
        (Err(r), _) | (_, Err(r)) => return r,
    };
    match sign_again(&s, &e, &cell).await {
        Ok(()) => Json(session_state(&cell.lock().unwrap())).into_response(),
        Err(r) => r,
    }
}

async fn line(State(s): State<Arc<AppState>>, Path((app, id)): Session, ws: WebSocketUpgrade) -> Response {
    match (s.enclave(), s.session(&app, &id)) {
        (Ok(e), Ok(c)) => ws.on_upgrade(move |socket| handle_socket(e, c, socket)),
        (Err(r), _) | (_, Err(r)) => r,
    }
}

/// The message a player signs (ed25519, their Stellar key) to join a session's socket; with a key of theirs, this line is sealed.
pub fn auth_message(id: &str, nonce: &str, key: Option<&str>) -> String {
    match key {
        Some(key) => format!("lathra-ws-auth:{id}:{nonce}:{key}"),
        None => format!("lathra-ws-auth:{id}:{nonce}"),
    }
}

/// SEP-53: sha256("Stellar Signed Message:\n" || message), signed with ed25519.
pub fn sep53_digest(message: &str) -> [u8; 32] {
    digest::sha256(&[b"Stellar Signed Message:\n", message.as_bytes()])
}

/// Did this account sign the message? Raw ed25519 (a throwaway key) or a SEP-53 signed message (Freighter's signMessage).
pub(crate) fn signed_by(address: &str, message: &str, signature: &str) -> bool {
    let key = player_key(address).ok().and_then(|k| VerifyingKey::from_bytes(&k).ok());
    let sig = hex::decode(signature).ok().and_then(|b| ed25519_dalek::Signature::from_slice(&b).ok());
    key.zip(sig)
        .is_some_and(|(k, sig)| k.verify(message.as_bytes(), &sig).is_ok() || k.verify(&sep53_digest(message), &sig).is_ok())
}

#[derive(Deserialize)]
struct Auth {
    address: String,
    signature: String,
    /// made for this one line: from here on both sides seal what they say on it, so whoever passes it on can neither read an answer
    /// nor speak for the player (keys::Line)
    key: Option<String>,
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum FromPlayer {
    /// a message sealed to the machine's key; `ref` comes back with the answer
    Send {
        envelope: OrderEnvelope,
        #[serde(default)]
        r#ref: Value,
    },
    /// nothing more to send: the session ends when nobody has
    Done,
}

/// Longest message on a socket: 4 KB sealed are 8 KB in hex.
const LONGEST: usize = 10_000;

pub(crate) async fn handle_socket(e: Arc<Enclave>, cell: Arc<Mutex<Cell>>, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let nonce = hex::encode(rand::random::<[u8; 16]>());
    let (id, market) = {
        let c = cell.lock().unwrap();
        (c.id.clone(), c.market)
    };
    let say = |v: Value| Message::Text(v.to_string());
    if sink.send(say(json!({ "type": "challenge", "nonce": nonce }))).await.is_err() {
        return;
    }
    // 1. who is it?
    let (seat, address, line) = loop {
        let Some(Ok(Message::Text(t))) = stream.next().await else { return };
        let auth = serde_json::from_str::<Value>(&t).ok().filter(|v| v["type"] == "auth").and_then(|v| serde_json::from_value::<Auth>(v).ok());
        let Some(Auth { address, signature, key }) = auth else {
            let _ = sink.send(say(json!({ "type": "error", "message": "authenticate first" }))).await;
            continue;
        };
        if key.is_none() && e.proof.sealed_only() {
            let why = "this server takes sealed lines only: send a key for this line under your signature, as @lathra/sdk does since 0.3";
            let _ = sink.send(say(json!({ "type": "error", "message": why }))).await;
            return;
        }
        let seat = cell.lock().unwrap().seat_of(&address);
        match seat.filter(|_| signed_by(&address, &auth_message(&id, &nonce, key.as_deref()), &signature)) {
            Some(seat) => {
                let line = match key.map(|k| e.keys.line(&k, &id, &nonce)).transpose() {
                    Ok(l) => l,
                    Err(why) => {
                        let _ = sink.send(say(json!({ "type": "error", "message": why.to_string() }))).await;
                        return;
                    }
                };
                break (seat, address, line);
            }
            None => {
                let who = if market { "not a trader of this market, or a bad signature" } else { "not a player of this session, or a bad signature" };
                let _ = sink.send(say(json!({ "type": "error", "message": who }))).await;
                return;
            }
        }
    };
    // 2. everything this player may see
    let (tx, mut rx) = unbounded_channel::<String>();
    {
        let (cell, tx) = (cell.clone(), tx.clone());
        let _ = tokio::task::spawn_blocking(move || {
            let mut c = cell.lock().unwrap();
            let state = if c.market { markets::public_state(&c) } else { session_state(&c) };
            let _ = tx.send(json!({ "type": "welcome", "you": seat, "state": state }).to_string());
            c.sockets[seat].push(tx);
            c.welcome(seat);
        })
        .await;
    }
    let (mut theirs, mut ours) = line.unzip();
    let writer = tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            let pieces = match &mut ours {
                Some(line) => line.seal(&m),
                None => vec![m],
            };
            for piece in pieces {
                if sink.send(Message::Text(piece)).await.is_err() {
                    return;
                }
            }
        }
    });
    // 3. sealed messages: opened here, inside the TD, and nowhere else
    let back = cell.lock().unwrap().back.clone();
    while let Some(Ok(msg)) = stream.next().await {
        let Message::Text(mut t) = msg else { continue };
        if let Some(line) = &mut theirs {
            match line.open(&t) {
                Ok(Some(whole)) => t = whole,
                Ok(None) => continue,
                // not what the player said, or not in the order they said it: this line is worth nothing any more
                Err(_) => break,
            }
        }
        let mut first = true;
        let answer = loop {
            let free = back.notified();
            tokio::pin!(free);
            free.as_mut().enable();
            let taken = if t.trim_end().len() > LONGEST {
                Ok(Some(json!({ "type": "error", "message": "too long: 4 KB at most" })))
            } else if market {
                markets::on_message(&e, &cell, seat, &address, &t, &tx, first)
            } else {
                // off the async threads: an app may think for a moment, and nobody else should wait for that
                let (e, cell, address, t) = (e.clone(), cell.clone(), address.clone(), t.clone());
                tokio::task::spawn_blocking(move || on_message(&e, &cell, seat, &address, &t)).await.unwrap_or(Ok(None))
            };
            match taken {
                Ok(answer) => break answer,
                // a match is being calculated: this message is next, and its sender knows
                Err(markets::Waits) => {
                    if first && market {
                        let _ = tx.send(json!({ "type": "waits" }).to_string());
                    }
                    first = false;
                    free.await;
                }
            }
        };
        if let Some(v) = answer {
            let _ = tx.send(v.to_string());
        }
    }
    writer.abort();
    cell.lock().unwrap().sockets[seat].retain(|s| !s.same_channel(&tx));
}

fn on_message(e: &Enclave, cell: &Mutex<Cell>, seat: usize, address: &str, text: &str) -> Result<Option<Value>, markets::Waits> {
    Ok(match serde_json::from_str::<FromPlayer>(text) {
        Ok(FromPlayer::Send { envelope, r#ref }) => {
            let mut c = cell.lock().unwrap();
            if c.calculating.is_some() {
                return Err(markets::Waits);
            }
            let taken = e
                .keys
                .open_message(&envelope, &c.id, address)
                .map_err(|x| x.to_string())
                .and_then(|pt| serde_json::from_slice::<Value>(&pt).map_err(|_| "a message is JSON".into()))
                .and_then(|msg| c.message(seat, &envelope, &msg));
            Some(match taken {
                Ok(hash) => json!({ "type": "taken", "ref": r#ref, "hash": hex::encode(hash) }),
                Err(why) => json!({ "type": "refused", "ref": r#ref, "error": format!("{why:.500}") }),
            })
        }
        Ok(FromPlayer::Done) => {
            cell.lock().unwrap().done(seat);
            None
        }
        Err(_) => Some(json!({ "type": "error", "message": "unknown message" })),
    })
}
