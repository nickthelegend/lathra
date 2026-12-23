//! The UNATTESTED practice venue (`--features practice`, `--unattested-dev`).
//!
//! It runs the same server, matching engine, order sealing, hybrid signatures
//! and settlement as the attested sequencer, on an ordinary computer. What is
//! missing is the whole point of Lathra: nothing proves which program holds the
//! keys, so whoever runs this process can read every order. Therefore:
//!
//! - it only starts against a SessionHub whose `venue()` is `practice`, a
//!   separate contract; the attested hub refuses its signatures;
//! - `/status` says `venue: practice` with `WARNING`, and `/attestation` fails;
//! - `/practice/operator/:id` shows, on purpose, what the operator can see.
//!
//! None of this file is in the default build or the TDX image.
use std::sync::Arc;

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{
    accounts::Engine,
    chain::Rpc,
    digest::{self, Ctx},
    keys::{EnclaveKeys, OrderEnvelope},
    perps::{Market, Order},
    server::{err, now, public_state, AppState, Config, Enclave, Proof, Readiness, Timing},
};

pub const FLAG: &str = "--unattested-dev";
pub const WARNING: &str = "Unattested practice venue: the operator could see your orders.";

/// Short markets, so one person can finish a round in a few minutes.
pub const TIMING: Timing = Timing { batch_secs: 6, timeout_secs: 900, settle_window_secs: 120, beacon_lead_rounds: 10 };

pub struct Practice {
    /// proof that this process holds the keys; anyone may post it to the practice hub
    registration: Value,
    /// the labelled house trader, if one is running
    house: Option<String>,
}

impl Practice {
    pub fn status(&self) -> Value {
        json!({ "venue": "practice", "warning": WARNING, "registration": self.registration, "house": self.house })
    }
}

/// An order as the operator of this process sees it, next to what went over the wire.
#[derive(Debug, Clone, Serialize)]
pub struct SeenOrder {
    pub order: u64,
    pub trader: usize,
    pub at: u64,
    pub terms: Order,
    /// whole XLM still waiting for a match
    pub remaining: u32,
    pub envelope: OrderEnvelope,
}

impl SeenOrder {
    pub fn new(order: u64, trader: usize, terms: Order, envelope: &OrderEnvelope) -> Self {
        SeenOrder { order, trader, at: now(), remaining: terms.size, terms, envelope: envelope.clone() }
    }
}

/// Keeps the orders that still wait in the book. Filled, expired, refused and cancelled ones leave the list.
pub fn still_waiting(seen: &mut Vec<SeenOrder>, m: &Market) {
    seen.retain_mut(|o| match m.resting.iter().find(|r| r.id == o.order) {
        Some(r) => {
            o.remaining = r.remaining;
            true
        }
        None => false,
    });
}

/// Builds the practice venue's keys and its registration proof for `hub`.
pub fn enclave(cfg: &Config, house: Option<String>) -> anyhow::Result<Enclave> {
    let keys = EnclaveKeys::generate();
    let ctx = Ctx { network_id: digest::network_id(&cfg.passphrase), hub: digest::contract_id_bytes(&cfg.hub)? };
    let d = digest::practice_digest(&ctx, &keys.ed_public, &keys.pq_public);
    let sig = keys.sign_hybrid(&d);
    let registration = json!({
        "sessionKey": hex::encode(keys.ed_public),
        "pqKey": hex::encode(&keys.pq_public),
        "digest": hex::encode(d),
        "signature": hex::encode(sig.ed),
        "pqSignature": hex::encode(&sig.pq),
    });
    Ok(Enclave { keys, proof: Proof::Practice(Practice { registration, house }), accounts: Arc::new(Engine::generate()) })
}

/// Refuses to start next to a real enclave's contract: the hub must say it is the practice one.
pub async fn start(cfg: &Config, rpc: &Rpc, house: Option<String>) -> anyhow::Result<Readiness> {
    check_venue(&cfg.hub, &rpc.venue(&digest::contract_id_bytes(&cfg.hub)?).await?)?;
    Ok(Readiness::Ready(Arc::new(enclave(cfg, house)?)))
}

pub fn check_venue(hub: &str, venue: &str) -> anyhow::Result<()> {
    if venue != "practice" {
        anyhow::bail!("{FLAG} only runs against a practice SessionHub, but {hub} says it is the {venue} venue");
    }
    Ok(())
}

/// Practice routes, mounted only when this process really is a practice venue.
pub fn routes(state: &Arc<AppState>) -> Router<Arc<AppState>> {
    match &state.readiness {
        Readiness::Ready(e) if matches!(e.proof, Proof::Practice(_)) => Router::new()
            .route("/practice/markets", get(markets_of))
            .route("/practice/operator/:id", get(operator_view)),
        _ => Router::new(),
    }
}

#[derive(Deserialize)]
struct Trader {
    trader: String,
}

/// The markets a trader is in: how the house trader finds a table that needs it.
async fn markets_of(State(s): State<Arc<AppState>>, Query(q): Query<Trader>) -> Json<Value> {
    let list: Vec<Value> = s
        .cells()
        .iter()
        .map(|c| c.lock().unwrap())
        .filter(|c| c.traders.contains(&q.trader))
        .map(|c| public_state(&c))
        .collect();
    Json(json!({ "markets": list }))
}

/// Everything the operator of an unattested sequencer can read, on purpose: the orders that wait, and every account.
async fn operator_view(State(s): State<Arc<AppState>>, Path(id): Path<String>) -> Response {
    let cell = match s.market(&id) {
        Ok(c) => c,
        Err(r) => return r,
    };
    let Readiness::Ready(e) = &s.readiness else {
        return err(StatusCode::SERVICE_UNAVAILABLE, "not running");
    };
    let mut guard = cell.lock().unwrap();
    let c = &mut *guard;
    let accounts: Vec<_> = match c.engine.as_ref() {
        Some(m) => {
            still_waiting(&mut c.seen, m);
            (0..c.traders.len()).map(|t| m.view(&e.accounts, t)).collect()
        }
        None => Vec::new(),
    };
    Json(json!({
        "warning": WARNING,
        "traders": c.traders,
        "orders": c.seen,
        "accounts": accounts,
    }))
    .into_response()
}
