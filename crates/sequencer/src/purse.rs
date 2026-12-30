//! What a player won, on an account that stays encrypted. Anybody names a session that Stellar has paid out. This server reads the payouts
//! from the contract, not from whoever asks, and adds what that player gained to their account. The account is one ciphertext (`fhe.rs`):
//! the sum is worked out on it and nothing is opened. The number itself goes to its player, against their signature, sealed to a key they
//! made for this one question.
//!
//! What this is not:
//!
//! - It hides no payment. Every payout is on Stellar, so whoever adds up all of a player's knows what is in here.
//! - The key is in this same program (docs/FHE.md).
//! - No money is in here and none moves. The accounts are kept in memory, and end with the program.
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Instant,
};

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tfhe::FheInt64;

use crate::{
    app::text,
    chain::player_key,
    digest,
    fhe::FheEngine,
    server::{err, now, signed_by, AppState},
};

/// Accounts kept at once, half a megabyte each. One more, and the one that was paid the longest ago goes.
const MOST: usize = 32;
/// Payouts of one account, and the largest of them in stroops. Together they stay far below what 64 bits hold, so nobody has to look.
const PAYOUTS: usize = 1000;
const LARGEST: i128 = 1 << 52;
/// A signed question is good for so long, before and after.
const CLOCK_SECS: u64 = 300;
/// So many bytes of a ciphertext are shown, from its middle.
const PIECE: usize = 96;

/// A ciphertext as anybody may see it.
#[derive(Clone, serde::Serialize)]
struct Seen {
    sha256: String,
    bytes: usize,
    piece: String,
}
fn seen(ct: &FheInt64) -> Seen {
    let all = bincode::serialize(ct).expect("ciphertexts serialise");
    let from = all.len() / 2;
    Seen { sha256: hex::encode(digest::sha256(&[&all])), bytes: all.len(), piece: hex::encode(&all[from..from + PIECE]) }
}

struct Purse {
    /// stroops
    sum: FheInt64,
    last: Instant,
    /// by session: what this page said when it was added. The same session again adds nothing and gets the same answer.
    paid: HashMap<u64, Value>,
}

/// By player and token.
#[derive(Default)]
pub struct Purses(Mutex<HashMap<(String, String), Purse>>);

impl Purses {
    /// Adds what a player gained in this session, once.
    fn add(&self, fhe: &FheEngine, player: &str, token: &str, session: u64, gained: i64) -> Result<Value, &'static str> {
        fhe.activate();
        let mut all = self.0.lock().unwrap();
        let of = (player.to_string(), token.to_string());
        if !all.contains_key(&of) {
            if all.len() >= MOST {
                let oldest = all.iter().min_by_key(|(_, p)| p.last).map(|(of, _)| of.clone()).expect("there are some");
                all.remove(&oldest);
            }
            all.insert(of.clone(), Purse { sum: fhe.encrypt(0), last: Instant::now(), paid: HashMap::new() });
        }
        let purse = all.get_mut(&of).expect("it is there");
        if let Some(said) = purse.paid.get(&session) {
            return Ok(said.clone());
        }
        if purse.paid.len() >= PAYOUTS {
            return Err("this account has had its thousand payouts");
        }
        let before = seen(&purse.sum);
        let t = Instant::now();
        let sum = &purse.sum + gained;
        let ms = t.elapsed().as_millis() as u64;
        let said = json!({
            "session": format!("{session:016x}"), "player": player, "token": token, "payouts": purse.paid.len() + 1,
            "before": before, "after": seen(&sum), "ms": ms,
        });
        (purse.sum, purse.last) = (sum, Instant::now());
        purse.paid.insert(session, said.clone());
        Ok(said)
    }
    /// The numbers of one player, opened.
    fn open(&self, fhe: &FheEngine, player: &str) -> Vec<Value> {
        let all = self.0.lock().unwrap();
        let mut mine: Vec<_> = all.iter().filter(|((of, _), _)| of == player).collect();
        mine.sort_by(|a, b| a.0.cmp(b.0));
        mine.into_iter().map(|((_, token), p)| json!({ "token": token, "amount": text(fhe.decrypt(&p.sum) as i128), "payouts": p.paid.len() })).collect()
    }
}

pub fn routes() -> Router<Arc<AppState>> {
    Router::new().route("/accounts/:player/pay", post(pay)).route("/accounts/:player", get(sealed).post(open))
}

#[derive(Deserialize)]
struct Pay {
    /// 16 hex characters
    session: String,
}

/// No signature: a payout that is on Stellar belongs into its player's account, whoever says so.
async fn pay(State(s): State<Arc<AppState>>, Path(player): Path<String>, Json(req): Json<Pay>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let bad = |why: &str| err(StatusCode::BAD_REQUEST, why);
    let Some(id) = Some(&req.session).filter(|s| s.len() == 16).and_then(|s| u64::from_str_radix(s, 16).ok()) else {
        return bad("a session is 16 hex characters");
    };
    let hub = digest::contract_id_bytes(&s.cfg.hub).expect("hub is a contract id");
    let paid = match s.rpc.paid(&hub, id).await {
        Ok(p) => p,
        Err(why) if why.to_string().contains(crate::chain::UNKNOWN_SESSION) => return err(StatusCode::NOT_FOUND, "Stellar has no such session"),
        Err(why) => return err(StatusCode::BAD_GATEWAY, format!("Stellar doesn't answer: {why:.200}")),
    };
    let Some(payouts) = paid.payouts else {
        return err(StatusCode::CONFLICT, "Stellar has not paid this session out");
    };
    let Some(seat) = paid.players.iter().position(|p| *p == player) else {
        return bad("this player was not in that session");
    };
    let gained = payouts.get(seat).map_or(0, |got| got - paid.stake);
    if !(1..=LARGEST).contains(&gained) {
        return bad("this player gained nothing in that session, or more than fits");
    }
    match tokio::task::spawn_blocking(move || s.purses.add(&e.accounts, &player, &paid.token, id, gained as i64)).await {
        Ok(Ok(said)) => Json(said).into_response(),
        Ok(Err(why)) => err(StatusCode::CONFLICT, why),
        Err(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "the sum was not worked out"),
    }
}

/// What this server has of a player: ciphertext.
async fn sealed(State(s): State<Arc<AppState>>, Path(player): Path<String>) -> Response {
    let all = s.purses.0.lock().unwrap();
    let mine: Vec<Value> = all.iter().filter(|((of, _), _)| *of == player).map(|((_, token), p)| json!({ "token": token, "payouts": p.paid.len(), "sum": seen(&p.sum) })).collect();
    Json(json!({ "player": player, "accounts": mine })).into_response()
}

#[derive(Deserialize)]
struct Open {
    /// unix seconds
    time: u64,
    /// an X25519 key of the player's, for this answer
    key: String,
    signature: String,
}
/// What a player signs to have their own account opened.
pub fn open_message(player: &str, time: u64, key: &str) -> String {
    format!("lathra-account:{player}:{time}:{key}")
}

async fn open(State(s): State<Arc<AppState>>, Path(player): Path<String>, Json(req): Json<Open>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let time = req.time.to_string();
    let at = now();
    if at.abs_diff(req.time) > CLOCK_SECS {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "This question is too old. Check your computer's clock.", "now": at }))).into_response();
    }
    if player_key(&player).is_err() || !signed_by(&player, &open_message(&player, req.time, &req.key), &req.signature) {
        return err(StatusCode::UNAUTHORIZED, "only the player this account belongs to can open it");
    }
    let Ok((_, mut ours)) = e.keys.line(&req.key, &format!("account:{player}"), &time) else {
        return err(StatusCode::BAD_REQUEST, "the key for the answer is an X25519 key, 32 bytes in hex");
    };
    let opened = tokio::task::spawn_blocking(move || s.purses.open(&e.accounts, &player)).await.unwrap_or_default();
    Json(json!({ "sealed": ours.seal(&json!({ "type": "account", "accounts": opened }).to_string()) })).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn payouts_add_up_unopened_once_each_and_the_oldest_account_goes() {
        let (fhe, purses) = (FheEngine::generate(), Purses::default());
        let first = purses.add(&fhe, "ann", "XLM", 1, 65_000_000).unwrap();
        let second = purses.add(&fhe, "ann", "XLM", 2, 5).unwrap();
        // what the next payout starts from is what the last one ended with, and nothing on the way says how much
        assert_eq!(first["after"], second["before"]);
        assert_ne!(first["before"], first["after"]);
        assert!(["65000000", "6.5", "65000005"].iter().all(|n| !first.to_string().contains(&format!(":{n}")) && !second.to_string().contains(&format!("\"{n}\""))));
        assert_eq!(second["after"]["piece"].as_str().unwrap().len(), 2 * PIECE);
        // the same session again: the same answer, and nothing more in the account
        assert_eq!(purses.add(&fhe, "ann", "XLM", 1, 65_000_000).unwrap(), first);
        assert_eq!(purses.open(&fhe, "ann"), [json!({ "token": "XLM", "amount": "6.5000005", "payouts": 2 })]);
        // another token is another account, and nobody else has one
        purses.add(&fhe, "ann", "USDC", 3, 10_000_000).unwrap();
        assert_eq!(purses.open(&fhe, "ann").iter().map(|a| a["amount"].as_str().unwrap()).collect::<Vec<_>>(), ["1", "6.5000005"]);
        assert!(purses.open(&fhe, "bob").is_empty());
        for n in 0..MOST as u64 - 1 {
            purses.add(&fhe, &format!("player {n}"), "XLM", n, 1).unwrap();
        }
        assert_eq!(purses.0.lock().unwrap().len(), MOST);
        assert_eq!(purses.open(&fhe, "ann").len(), 1); // the XLM one was paid the longest ago
    }
}
