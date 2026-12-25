//! The trading page's own routes, older than `/apps`: `/markets`. A market is a session of the `perps` app with the same runner. What
//! differs is the wording: the traders are named from the start, the market has an id of its own until its session is bound to it, and
//! its messages (`order`, `cancel`, `account`, `batch`) go out as they are.
use std::sync::{Arc, Mutex};

use axum::{
    extract::{Path, State, WebSocketUpgrade},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedSender;

use crate::{
    chain::player_key,
    digest, drand,
    keys::{order_aad, OrderEnvelope},
    server::{err, handle_socket, now, sign_again, AppState, Enclave},
    session::{agrees, run, Cell, Phase, Terms},
    watch,
};

/// Not now: the session's app is away, calculating.
pub(crate) struct Waits;

const APP: &str = "perps";

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/markets", post(create_market))
        .route("/markets/:id", get(market_state))
        .route("/markets/:id/session", post(bind_session))
        .route("/markets/:id/settlement", post(sign_settlement))
        .route("/markets/:id/ws", get(ws_upgrade))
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
    let app = match s.apps.open(APP, &Value::Null, req.traders.len(), stake) {
        Ok(a) => a,
        Err(x) => return err(StatusCode::NOT_FOUND, x),
    };
    let id = hex::encode(rand::random::<[u8; 8]>());
    let terms = Terms {
        id: id.clone(),
        market: true,
        name: APP.into(),
        params: Value::Null,
        opener: 0,
        players: req.traders.iter().cloned().map(Some).collect(),
        stake,
        token: s.cfg.token.clone(),
        timeout_secs: s.cfg.timing.timeout_secs,
        settle_window: s.cfg.timing.settle_window_secs,
    };
    let mut cell = Cell::new(terms, app);
    cell.beacon_round = drand::round_at(now()) + s.cfg.timing.beacon_lead_rounds;
    let body = json!({
        "marketId": id,
        "enclaveKey": hex::encode(e.keys.ed_public),
        "pqKeyHash": hex::encode(e.keys.pq_key_hash()),
        "orderKey": hex::encode(e.keys.order_public),
        "seedCommitment": cell.seed_commitment(),
        "beaconRound": cell.beacon_round,
        "hub": s.cfg.hub,
        "token": s.cfg.token,
        "oracle": { "contract": s.cfg.oracle, "asset": s.cfg.oracle_asset },
        "stake": stake.to_string(),
        "traders": req.traders,
        "timeoutSecs": s.cfg.timing.timeout_secs,
    });
    match s.keep(cell) {
        Ok(()) => Json(body).into_response(),
        Err(r) => r,
    }
}

pub(crate) fn public_state(c: &Cell) -> Value {
    let market = c.app.as_perps().and_then(|p| p.market());
    json!({
        "marketId": c.id,
        // a string: ids use all 64 bits, more than a JavaScript number holds
        "sessionId": c.number.map(|s| s.to_string()),
        "traders": c.players,
        "stake": c.stake.to_string(),
        "beaconRound": c.beacon_round,
        "deposited": c.deposited,
        "phase": match c.phase {
            Phase::Seats | Phase::Opening => "awaiting-session",
            Phase::Deposits => "awaiting-deposits",
            Phase::Beacon => "awaiting-beacon",
            Phase::Running => "trading",
            Phase::Drawing => "settling",
            Phase::Signed => "settlement-signed",
            Phase::Failed => "closed",
        },
        "error": c.error,
        "tradingEndsAt": if c.timeout_at > 0 { Some(c.ends_at()) } else { None },
        "batches": market.map(|m| m.batches.iter().rev().take(50).cloned().collect::<Vec<_>>()).unwrap_or_default(),
        "stateRoot": market.map(|m| hex::encode(m.state_root())),
        "checkpoint": c.checkpoint,
        "settlement": c.settlement,
        "settleVotes": c.votes,
        "calculating": c.progress(),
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
    let (e, cell) = match (s.enclave(), s.market(&id)) {
        (Ok(e), Ok(c)) => (e, c),
        (Err(r), _) | (_, Err(r)) => return r,
    };
    let hub = digest::contract_id_bytes(&s.cfg.hub).unwrap();
    let chain = match s.rpc.new_session(&hub, req.session_id).await {
        Ok(c) => c,
        Err(x) => return err(StatusCode::BAD_GATEWAY, format!("could not read session {}: {x}", req.session_id)),
    };
    {
        let mut c = cell.lock().unwrap();
        let oracle = Some((s.cfg.oracle.clone(), s.cfg.oracle_asset.clone()));
        if let Err(why) = agrees(&c, &chain, &hex::encode(e.keys.ed_public), oracle) {
            return err(StatusCode::CONFLICT, format!("session {} {why}", req.session_id));
        }
        if c.number.is_some() {
            return err(StatusCode::CONFLICT, "this market is already bound to a session");
        }
        c.number = Some(req.session_id);
        c.on_chain = true;
        c.timeout_at = chain.timeout_at;
        c.phase = Phase::Deposits;
    }
    tokio::spawn(run(s.clone(), e, cell.clone()));
    Json(json!({ "ok": true })).into_response()
}

/// Re-signs the settlement at the chain's current nonce (if a checkpoint landed after it was signed).
async fn sign_settlement(State(s): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    let (e, cell) = match (s.enclave(), s.market(&id)) {
        (Ok(e), Ok(c)) => (e, c),
        (Err(r), _) | (_, Err(r)) => return r,
    };
    match sign_again(&s, &e, &cell).await {
        Ok(()) => Json(cell.lock().unwrap().settlement.clone()).into_response(),
        Err(r) => r,
    }
}

async fn ws_upgrade(State(s): State<Arc<AppState>>, Path(id): Path<String>, ws: WebSocketUpgrade) -> Response {
    match (s.enclave(), s.market(&id)) {
        (Ok(e), Ok(c)) => ws.on_upgrade(move |socket| handle_socket(e, c, socket)),
        (Err(r), _) | (_, Err(r)) => r,
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum FromTrader {
    /// an Order sealed to the enclave's order key (keys::OrderEnvelope)
    Order { envelope: OrderEnvelope },
    Cancel { order: u64 },
    /// stop trading and settle, once every trader of the market has asked
    Settle,
    /// show me what the server holds of mine while it calculates (`watch.rs`)
    Watch,
    /// the other trader may see my account, as ciphertext
    Show,
}

/// What a trader sent. The answer goes to them alone; `accepted` and `cancelled` come from the app itself. `Err`: a match is being
/// calculated, and this waits for it. `first`: it has not waited yet.
pub(crate) fn on_message(e: &Enclave, cell: &Mutex<Cell>, seat: usize, address: &str, text: &str, line: &UnboundedSender<String>, first: bool) -> Result<Option<Value>, Waits> {
    let error = |m: String| Some(json!({ "type": "error", "message": m }));
    let mut c = cell.lock().unwrap();
    let said = serde_json::from_str::<FromTrader>(text);
    if let (Ok(FromTrader::Order { envelope }), true) = (&said, first) {
        c.window.arrived(seat, envelope);
    }
    if c.calculating.is_some() && matches!(said, Ok(FromTrader::Order { .. } | FromTrader::Cancel { .. })) {
        return Err(Waits);
    }
    Ok(match said {
        Ok(FromTrader::Order { envelope }) => {
            let taken = e
                .keys
                .open_order(&envelope, &order_aad(&c.id, address))
                .map_err(|x| x.to_string())
                .and_then(|pt| serde_json::from_slice::<Value>(&pt).map_err(|x| format!("not an order: {x}")))
                .and_then(|order| c.message(seat, &envelope, &json!({ "order": order })).map(|_| order));
            match taken {
                Ok(_order) => {
                    c.window.opened_order(seat);
                    #[cfg(feature = "practice")]
                    crate::practice::saw(e, &mut c, seat, _order, &envelope);
                    None
                }
                Err(m) => error(m),
            }
        }
        Ok(FromTrader::Cancel { order }) => {
            // before the start there is nothing to cancel
            c.act(seat, &json!({ "cancel": order })).err().map(|_| json!({ "type": "cancelled", "order": order, "ok": false }))
        }
        Ok(FromTrader::Settle) => {
            if c.phase == Phase::Running {
                c.done(seat);
                None
            } else {
                error("nothing to settle: trading is not on".into())
            }
        }
        Ok(FromTrader::Watch) if watch::HERE => {
            c.window.listen(seat, line.clone());
            None
        }
        Ok(FromTrader::Watch) => error("this server has no window".into()),
        Ok(FromTrader::Show) => {
            if e.proof.may_show() {
                c.window.show(seat);
            }
            None
        }
        Err(_) => error("unknown message".into()),
    })
}
