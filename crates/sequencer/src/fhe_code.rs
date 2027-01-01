//! Calculating on numbers that somebody encrypted on their own computer: `@lathra/sdk/fhe`, packages/sdk/src/fhe.ts.
//!
//!   GET  /fhe         what this engine offers, its limits, and how long each step took the last time
//!   GET  /fhe/key     the public key to encrypt with
//!   POST /fhe/inputs  one encrypted number, sealed once more to this engine together with the address it belongs to
//!   POST /fhe/run     one step on ciphertexts that are here; the result is a new one
//!   POST /fhe/open    one of them, opened for its address: against a signature, and sealed to a key made for this one answer
//!
//! A ciphertext belongs to the address it was sealed with, and so does what is calculated from it. Handing in and calculating need no
//! signature: whoever does it in another's name can't open what comes of it. Whoever passes the requests on sees sealed bytes, and the
//! names, hashes and sizes of ciphertexts. They could swap one request for another, so each ciphertext remembers how it was made, and its
//! owner gets that together with the number.
//!
//! What this is not: the decryption key is in this same program (docs/FHE.md). The ciphertexts are kept in memory only, for ten minutes.
use std::{
    collections::{BTreeMap, HashMap},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

use axum::{
    extract::{DefaultBodyLimit, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Deserialize;
use serde_json::{json, Value};
use tfhe::{prelude::*, FheBool, FheInt32};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::{
    chain::player_key,
    digest::sha256,
    fhe::FheEngine,
    keys::OrderEnvelope,
    server::{err, now, signed_by, AppState},
};

/// Zama's library here. Whoever encrypts needs the same one.
const VERSION: &str = "1.8.2";
const OPERATIONS: [&str; 9] = ["add", "sub", "mul", "gt", "ge", "lt", "min", "max", "select"];
/// So long a ciphertext is kept.
const KEEP: Duration = Duration::from_secs(600);
/// So many for one address: one more, and the one it has not used for the longest time goes. A quarter of a megabyte each.
const EACH: usize = 12;
/// So many in all: one more, and the one nobody has used for the longest time goes, if that is `IDLE` ago. Otherwise there is no room.
const ALL: usize = 48;
const IDLE: Duration = Duration::from_secs(120);
/// One step at a time. So many may wait for their turn, for so long.
const WAITING: usize = 6;
const PATIENCE: Duration = Duration::from_secs(30);
/// A signed question is good for so long, before and after.
const CLOCK_SECS: u64 = 300;
/// So many bytes of a ciphertext are shown, from its middle.
const PIECE: usize = 96;
/// An input has 16,691 bytes, twice that in hex.
const LARGEST: usize = 40_000;

enum Secret {
    Number(FheInt32),
    YesNo(FheBool),
}
use Secret::{Number, YesNo};

struct Kept {
    owner: String,
    secret: Arc<Secret>,
    /// sha256 over what went into it: of an input its bytes, of a result `add:<made of a>:<made of b, or a plain number>`
    made: String,
    since: Instant,
    used: Instant,
}

/// Why not, in words for whoever asked.
#[derive(Debug, PartialEq)]
enum No {
    /// 400
    Wrong(String),
    /// 403
    NotYours,
    /// 404
    Gone,
    /// 503, and for how many seconds
    Later(&'static str, u64),
}
impl IntoResponse for No {
    fn into_response(self) -> Response {
        match self {
            No::Wrong(why) => err(StatusCode::BAD_REQUEST, why),
            No::NotYours => err(StatusCode::FORBIDDEN, "this ciphertext belongs to another address"),
            No::Gone => err(StatusCode::NOT_FOUND, format!("This ciphertext is not here any more. Each is kept for {} minutes, and {EACH} for one address. Encrypt the number again.", KEEP.as_secs() / 60)),
            No::Later(why, secs) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "error": format!("{why} Try again in {secs} seconds."), "freeIn": secs }))).into_response(),
        }
    }
}
fn wrong<T>(why: impl Into<String>) -> Result<T, No> {
    Err(No::Wrong(why.into()))
}

/// What one step works on.
#[derive(Deserialize)]
#[serde(untagged)]
enum Operand {
    Plain(i32),
    Id(String),
}
#[derive(Deserialize)]
struct Step {
    op: String,
    with: Vec<Operand>,
}

pub struct Code {
    kept: Mutex<HashMap<String, Kept>>,
    turn: Arc<Semaphore>,
    waiting: AtomicUsize,
    /// how long each step took the last time
    ms: Mutex<BTreeMap<String, u64>>,
}
impl Default for Code {
    fn default() -> Self {
        Code { kept: Default::default(), turn: Arc::new(Semaphore::new(1)), waiting: AtomicUsize::new(0), ms: Default::default() }
    }
}

impl Code {
    fn forget(&self, at: Instant) {
        self.kept.lock().unwrap().retain(|_, k| at.duration_since(k.since) < KEEP);
    }

    /// Room for one more of this address. Said before anything is calculated.
    fn room(&self, owner: &str, at: Instant) -> Result<(), No> {
        self.forget(at);
        let mut all = self.kept.lock().unwrap();
        let oldest = |of: Option<&str>| all.iter().filter(|(_, k)| of.map_or(true, |o| k.owner == o)).min_by_key(|(_, k)| k.used).map(|(id, k)| (id.clone(), at.duration_since(k.used)));
        let goes = if all.values().filter(|k| k.owner == owner).count() >= EACH {
            oldest(Some(owner))
        } else if all.len() >= ALL {
            let it = oldest(None).expect("there are some");
            if it.1 < IDLE {
                return Err(No::Later("Every place for a ciphertext is taken.", (IDLE - it.1).as_secs().max(5)));
            }
            Some(it)
        } else {
            None
        };
        if let Some((id, _)) = goes {
            all.remove(&id);
        }
        Ok(())
    }

    fn find(&self, owner: &str, id: &str, at: Instant) -> Result<(Arc<Secret>, String), No> {
        let mut all = self.kept.lock().unwrap();
        let k = all.get_mut(id).filter(|k| at.duration_since(k.since) < KEEP).ok_or(No::Gone)?;
        if k.owner != owner {
            return Err(No::NotYours);
        }
        k.used = at;
        Ok((k.secret.clone(), k.made.clone()))
    }

    /// Keeps a ciphertext, and says what anybody may know of it.
    fn keep(&self, owner: &str, what: &str, secret: Secret, made: String, ms: u64) -> Value {
        let (kind, bytes) = match &secret {
            Number(n) => ("number", bincode::serialize(n)),
            YesNo(b) => ("yes-no", bincode::serialize(b)),
        };
        let bytes = bytes.expect("ciphertexts serialise");
        let (id, from, at) = (hex::encode(rand::random::<[u8; 16]>()), bytes.len() / 2, Instant::now());
        self.ms.lock().unwrap().insert(what.into(), ms);
        self.kept.lock().unwrap().insert(id.clone(), Kept { owner: owner.into(), secret: Arc::new(secret), made, since: at, used: at });
        json!({ "id": id, "kind": kind, "sha256": hex::encode(sha256(&[&bytes])), "bytes": bytes.len(), "piece": hex::encode(&bytes[from..from + PIECE]), "ms": ms })
    }

    fn input(&self, fhe: &FheEngine, owner: &str, bytes: &[u8]) -> Result<Value, No> {
        self.room(owner, Instant::now())?;
        fhe.activate();
        let t = Instant::now();
        let number = fhe.take(bytes).map_err(No::Wrong)?;
        Ok(self.keep(owner, "input", Number(number), hex::encode(sha256(&[bytes])), t.elapsed().as_millis() as u64))
    }

    fn run(&self, fhe: &FheEngine, owner: &str, step: &Step) -> Result<Value, No> {
        let (at, mut how, mut with) = (Instant::now(), step.op.clone(), Vec::new());
        if !OPERATIONS.contains(&step.op.as_str()) {
            return wrong(format!("there is no such step. There are {}", OPERATIONS.join(", ")));
        }
        for o in &step.with {
            let (one, made) = match o {
                Operand::Plain(n) => (Err(*n), n.to_string()),
                Operand::Id(id) => self.find(owner, id, at).map(|(s, made)| (Ok(s), made))?,
            };
            how = format!("{how}:{made}");
            with.push(one);
        }
        let with: Vec<Result<&Secret, i32>> = with.iter().map(|x| x.as_ref().map(|s| &**s).map_err(|n| *n)).collect();
        self.room(owner, at)?;
        fhe.activate();
        let t = Instant::now();
        let secret = calculate(&step.op, &with)?;
        Ok(self.keep(owner, &step.op, secret, hex::encode(sha256(&[how.as_bytes()])), t.elapsed().as_millis() as u64))
    }

    /// The number, or yes or no, and how it was made.
    fn open(&self, fhe: &FheEngine, owner: &str, id: &str) -> Result<Value, No> {
        let (secret, made) = self.find(owner, id, Instant::now())?;
        let value = match &*secret {
            Number(n) => json!(fhe.decrypt_32(n)),
            YesNo(b) => json!(fhe.decrypt_bool(b)),
        };
        Ok(json!({ "type": "fhe", "id": id, "value": value, "made": made }))
    }
}

/// One step on ciphertexts. `Err(n)` is a plain number. Numbers wrap around at 32 bits, as they do in a processor: to say that one didn't
/// fit would say something about it.
fn calculate(op: &str, with: &[Result<&Secret, i32>]) -> Result<Secret, No> {
    Ok(match (op, with) {
        ("add", [Ok(Number(a)), Ok(Number(b))]) => Number(a + b),
        ("add", [Ok(Number(a)), Err(b)]) => Number(a + *b),
        ("sub", [Ok(Number(a)), Ok(Number(b))]) => Number(a - b),
        ("sub", [Ok(Number(a)), Err(b)]) => Number(a - *b),
        ("mul", [Ok(Number(a)), Err(b)]) => Number(a * *b),
        ("gt", [Ok(Number(a)), Ok(Number(b))]) => YesNo(a.gt(b)),
        ("gt", [Ok(Number(a)), Err(b)]) => YesNo(a.gt(*b)),
        ("ge", [Ok(Number(a)), Ok(Number(b))]) => YesNo(a.ge(b)),
        ("ge", [Ok(Number(a)), Err(b)]) => YesNo(a.ge(*b)),
        ("lt", [Ok(Number(a)), Ok(Number(b))]) => YesNo(a.lt(b)),
        ("lt", [Ok(Number(a)), Err(b)]) => YesNo(a.lt(*b)),
        ("min", [Ok(Number(a)), Ok(Number(b))]) => Number(a.min(b)),
        ("max", [Ok(Number(a)), Ok(Number(b))]) => Number(a.max(b)),
        ("select", [Ok(YesNo(when)), Ok(Number(yes)), Ok(Number(no))]) => Number(when.if_then_else(yes, no)),
        ("mul", _) => return wrong("mul takes an encrypted number and a plain one"),
        ("select", _) => return wrong("select takes an encrypted yes or no, and two encrypted numbers"),
        ("min" | "max", _) => return wrong(format!("{op} takes two encrypted numbers")),
        _ => return wrong(format!("{op} takes an encrypted number, and another one or a plain one")),
    })
}

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/fhe", get(about))
        .route("/fhe/key", get(key))
        .route("/fhe/inputs", post(input).layer(DefaultBodyLimit::max(LARGEST)))
        .route("/fhe/run", post(run).layer(DefaultBodyLimit::max(4096)))
        .route("/fhe/open", post(open).layer(DefaultBodyLimit::max(4096)))
}

async fn about(State(s): State<Arc<AppState>>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let took = s.code.ms.lock().unwrap().clone();
    let ms: BTreeMap<&str, Option<u64>> = ["input"].into_iter().chain(OPERATIONS).map(|op| (op, took.get(op).copied())).collect();
    Json(json!({
        "scheme": "TFHE (tfhe-rs, default parameters), FheInt32",
        "version": VERSION,
        "key": { "bytes": e.accounts.public.len(), "sha256": hex::encode(sha256(&[&e.accounts.public])) },
        "sealTo": hex::encode(e.keys.order_public),
        "operations": OPERATIONS,
        "limits": { "bits": 32, "each": EACH, "atOnce": ALL, "minutes": KEEP.as_secs() / 60 },
        "ms": ms,
        "busy": matching(&s).map(|secs| json!({ "why": MATCH, "freeIn": secs })),
    }))
    .into_response()
}

async fn key(State(s): State<Arc<AppState>>) -> Response {
    match s.enclave() {
        Ok(e) => Json(json!({ "key": BASE64.encode(&e.accounts.public) })).into_response(),
        Err(r) => r,
    }
}

const MATCH: &str = "The engine is calculating a round of private perps.";
/// Is an encrypted round being matched, and for about how many more seconds? That goes first.
fn matching(s: &AppState) -> Option<u64> {
    let all = s.cells();
    let on = all.iter().filter_map(|c| c.try_lock().ok()?.calculating).max()?;
    let about = crate::pace::match_ms().unwrap_or(120_000) / 1000;
    Some(about.saturating_sub(on.elapsed().as_secs()).max(5))
}

/// The next turn to calculate. It is given back when the step is done, whether or not anybody still waits for it.
async fn turn(s: &AppState) -> Result<OwnedSemaphorePermit, No> {
    let free = || matching(s).map_or(Ok(()), |secs| Err(No::Later(MATCH, secs)));
    free()?;
    let others = || No::Later("Others are calculating here right now.", 10);
    /// one who waits, also if they leave
    struct Waits<'a>(&'a AtomicUsize);
    impl Drop for Waits<'_> {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::Relaxed);
        }
    }
    let before = s.code.waiting.fetch_add(1, Ordering::Relaxed);
    let _me = Waits(&s.code.waiting);
    if before >= WAITING {
        return Err(others());
    }
    let mine = tokio::time::timeout(PATIENCE, s.code.turn.clone().acquire_owned()).await.map_err(|_| others())?.expect("it is never closed");
    free()?;
    Ok(mine)
}

#[derive(Deserialize)]
struct FromOwner {
    owner: String,
    #[serde(flatten)]
    envelope: OrderEnvelope,
}

/// Opens what was sealed to this engine, and does `work` with it when it is its turn.
async fn work(s: Arc<AppState>, req: FromOwner, kind: &str, work: impl FnOnce(&Code, &FheEngine, &str, &[u8]) -> Result<Value, No> + Send + 'static) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    if player_key(&req.owner).is_err() {
        return err(StatusCode::BAD_REQUEST, "a ciphertext belongs to a G... account");
    }
    let Ok(plain) = e.keys.open_message(&req.envelope, kind, &req.owner) else {
        return err(StatusCode::CONFLICT, "This was sealed for another engine or another address, or changed on the way. If the engine has started anew, it has new keys: connect again.");
    };
    let mine = match turn(&s).await {
        Ok(t) => t,
        Err(no) => return no.into_response(),
    };
    let here = s.clone();
    let done = tokio::task::spawn_blocking(move || {
        let _mine = mine;
        work(&here.code, &e.accounts, &req.owner, &plain)
    });
    match done.await {
        Ok(Ok(kept)) => {
            tokio::spawn(async move {
                tokio::time::sleep(KEEP).await;
                s.code.forget(Instant::now());
            });
            Json(kept).into_response()
        }
        Ok(Err(no)) => no.into_response(),
        Err(_) => err(StatusCode::BAD_REQUEST, "the engine could not calculate with this"),
    }
}

async fn input(State(s): State<Arc<AppState>>, Json(req): Json<FromOwner>) -> Response {
    work(s, req, "fhe-input", |code, fhe, owner, bytes| code.input(fhe, owner, bytes)).await
}

async fn run(State(s): State<Arc<AppState>>, Json(req): Json<FromOwner>) -> Response {
    work(s, req, "fhe-run", |code, fhe, owner, bytes| match serde_json::from_slice::<Step>(bytes) {
        Ok(step) => code.run(fhe, owner, &step),
        Err(_) => wrong("a step is an operation with the ids of ciphertexts, or whole numbers of 32 bits"),
    })
    .await
}

#[derive(Deserialize)]
struct Open {
    owner: String,
    id: String,
    /// unix seconds
    time: u64,
    /// an X25519 key of the owner's, for this answer
    key: String,
    signature: String,
}
/// What an owner signs to have a ciphertext opened.
pub fn open_message(owner: &str, id: &str, time: u64, key: &str) -> String {
    format!("lathra-fhe-open:{owner}:{id}:{time}:{key}")
}

async fn open(State(s): State<Arc<AppState>>, Json(req): Json<Open>) -> Response {
    let e = match s.enclave() {
        Ok(e) => e,
        Err(r) => return r,
    };
    let at = now();
    if at.abs_diff(req.time) > CLOCK_SECS {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "This question is too old. Check your computer's clock.", "now": at }))).into_response();
    }
    if !signed_by(&req.owner, &open_message(&req.owner, &req.id, req.time, &req.key), &req.signature) {
        return err(StatusCode::UNAUTHORIZED, "only the address a ciphertext belongs to can have it opened");
    }
    let Ok((_, mut ours)) = e.keys.line(&req.key, &format!("fhe:{}", req.id), &req.time.to_string()) else {
        return err(StatusCode::BAD_REQUEST, "the key for the answer is an X25519 key, 32 bytes in hex");
    };
    match tokio::task::spawn_blocking(move || s.code.open(&e.accounts, &req.owner, &req.id)).await {
        Ok(Ok(said)) => Json(json!({ "sealed": ours.seal(&said.to_string()) })).into_response(),
        Ok(Err(no)) => no.into_response(),
        Err(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "the ciphertext was not opened"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tfhe::{safe_serialization::{safe_deserialize, safe_serialize}, CompactCiphertextList, CompactCiphertextListBuilder, CompactPublicKey};

    const ANN: &str = "ann";

    /// What a browser does: a list made with the public key, as bytes.
    fn sealed(fhe: &FheEngine, fill: impl FnOnce(&mut CompactCiphertextListBuilder), packed: bool) -> Vec<u8> {
        let public: CompactPublicKey = safe_deserialize(fhe.public.as_slice(), 1 << 20).unwrap();
        let mut list = CompactCiphertextList::builder(&public);
        fill(&mut list);
        let mut out = Vec::new();
        safe_serialize(&if packed { list.build_packed() } else { list.build() }, &mut out, 1 << 20).unwrap();
        out
    }
    fn number(fhe: &FheEngine, n: i32) -> Vec<u8> {
        sealed(fhe, |l| _ = l.push(n), true)
    }
    fn id(said: &Value) -> Operand {
        Operand::Id(said["id"].as_str().unwrap().into())
    }
    fn step(op: &str, with: Vec<Operand>) -> Step {
        Step { op: op.into(), with }
    }
    fn why(no: Result<Value, No>) -> String {
        match no {
            Err(No::Wrong(why)) => why,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn every_step_is_right_below_zero_and_at_the_edges_of_32_bits() {
        let (fhe, code) = (FheEngine::generate(), Code::default());
        let (least, most) = (i32::MIN, i32::MAX);
        let value = |said: &Value| code.open(&fhe, ANN, said["id"].as_str().unwrap()).unwrap()["value"].clone();
        for (a, b) in [(4200, 900), (-7, 3), (5, 5), (most, 1), (least, -1), (least, most), (0, 0)] {
            let (x, y) = (code.input(&fhe, ANN, &number(&fhe, a)).unwrap(), code.input(&fhe, ANN, &number(&fhe, b)).unwrap());
            assert_eq!((value(&x), value(&y)), (json!(a), json!(b)));
            let run = |op: &str, with| value(&code.run(&fhe, ANN, &step(op, with)).unwrap());
            for (op, right) in [
                ("add", json!(a.wrapping_add(b))), ("sub", json!(a.wrapping_sub(b))), ("gt", json!(a > b)), ("ge", json!(a >= b)), ("lt", json!(a < b)),
            ] {
                assert_eq!(run(op, vec![id(&x), id(&y)]), right, "{a} {op} {b}");
                assert_eq!(run(op, vec![id(&x), Operand::Plain(b)]), right, "{a} {op} {b}, a plain one");
            }
            assert_eq!(run("mul", vec![id(&x), Operand::Plain(b)]), json!(a.wrapping_mul(b)), "{a} mul {b}");
            assert_eq!(run("min", vec![id(&x), id(&y)]), json!(a.min(b)));
            assert_eq!(run("max", vec![id(&x), id(&y)]), json!(a.max(b)));
            let more = code.run(&fhe, ANN, &step("gt", vec![id(&x), id(&y)])).unwrap();
            assert_eq!(more["kind"], "yes-no");
            assert_eq!(run("select", vec![id(&more), id(&x), id(&y)]), json!(a.max(b)));
        }
    }

    #[test]
    fn a_ciphertext_is_its_owners_says_how_it_was_made_and_ends() {
        let (fhe, code) = (FheEngine::generate(), Code::default());
        let bytes = number(&fhe, 1234567);
        let a = code.input(&fhe, ANN, &bytes).unwrap();
        // what everybody may see has the number nowhere, and the same number is another ciphertext the next time
        assert!(!a.to_string().contains("1234567"));
        assert_eq!(a["piece"].as_str().unwrap().len(), 2 * PIECE);
        assert_ne!(a["sha256"], code.input(&fhe, ANN, &number(&fhe, 1234567)).unwrap()["sha256"]);
        let Operand::Id(name) = id(&a) else { unreachable!() };
        assert_eq!(code.open(&fhe, "bob", &name), Err(No::NotYours));
        assert_eq!(code.run(&fhe, "bob", &step("add", vec![id(&a), Operand::Plain(1)])), Err(No::NotYours));
        let b = code.input(&fhe, "bob", &number(&fhe, 1)).unwrap();
        assert_eq!(code.run(&fhe, ANN, &step("add", vec![id(&a), id(&b)])), Err(No::NotYours));
        // how it was made: the SDK works out the same (packages/sdk/src/fhe.ts)
        let sum = code.run(&fhe, ANN, &step("add", vec![id(&a), Operand::Plain(-5)])).unwrap();
        let Operand::Id(of) = id(&sum) else { unreachable!() };
        let made = hex::encode(sha256(&[format!("add:{}:-5", hex::encode(sha256(&[&bytes]))).as_bytes()]));
        assert_eq!(code.open(&fhe, ANN, &of), Ok(json!({ "type": "fhe", "id": of, "value": 1234562, "made": made })));
        // ten minutes later it is gone
        code.forget(Instant::now() + KEEP);
        assert!(code.kept.lock().unwrap().is_empty());
        assert_eq!(code.open(&fhe, ANN, &of), Err(No::Gone));
    }

    #[test]
    fn what_is_wrong_is_said_and_nothing_breaks() {
        let (fhe, code) = (FheEngine::generate(), Code::default());
        let good = number(&fhe, 7);
        let mut flipped = good.clone();
        flipped[40] ^= 0xff;
        let none: &[u8] = &[];
        for bad in [none, &[7; 20_000], &good[..good.len() - 1], &flipped] {
            assert!(why(code.input(&fhe, ANN, bad)).starts_with("that is no ciphertext for this engine"));
        }
        let two = sealed(&fhe, |l| _ = l.push(1i32).push(2i32), true);
        let plain = sealed(&fhe, |l| _ = l.push(1i32), false);
        for bad in [two, plain] {
            assert!(why(code.input(&fhe, ANN, &bad)).starts_with("that is no ciphertext for this engine"));
        }
        for bad in [sealed(&fhe, |l| _ = l.push(1i64), true), sealed(&fhe, |l| _ = l.push(1u32), true), sealed(&fhe, |l| _ = l.push(true), true)] {
            assert_eq!(why(code.input(&fhe, ANN, &bad)), "that is not one 32-bit number with a sign");
        }
        let a = code.input(&fhe, ANN, &good).unwrap();
        for (op, with, said) in [
            ("div", vec![id(&a), id(&a)], "there is no such step"),
            ("add", vec![id(&a)], "add takes"),
            ("add", vec![Operand::Plain(1), id(&a)], "add takes"),
            ("mul", vec![id(&a), id(&a)], "mul takes"),
            ("min", vec![id(&a), Operand::Plain(1)], "min takes"),
            ("select", vec![id(&a), id(&a), id(&a)], "select takes"),
        ] {
            assert!(why(code.run(&fhe, ANN, &step(op, with))).starts_with(said), "{op}");
        }
        assert_eq!(code.run(&fhe, ANN, &step("add", vec![id(&a), Operand::Id("nobody".into())])), Err(No::Gone));
        assert!(serde_json::from_str::<Step>(r#"{"op":"add","with":["a",2147483648]}"#).is_err());
        assert!(serde_json::from_str::<Step>(r#"{"op":"add","with":["a",1.5]}"#).is_err());
    }

    #[test]
    fn twelve_for_one_address_and_48_in_all() {
        let (fhe, code) = (FheEngine::generate(), Code::default());
        fhe.activate();
        let add = |owner: &str| {
            code.room(owner, Instant::now())?;
            Ok::<_, No>(code.keep(owner, "input", Number(FheInt32::encrypt_trivial(1)), String::new(), 1)["id"].as_str().unwrap().to_string())
        };
        let first = add(ANN).unwrap();
        let second = add(ANN).unwrap();
        (2..EACH).for_each(|_| _ = add(ANN).unwrap());
        // the one that was used the longest ago goes: the second, because the first is used now
        code.find(ANN, &first, Instant::now()).unwrap();
        add(ANN).unwrap();
        assert!(code.find(ANN, &first, Instant::now()).is_ok());
        assert_eq!(code.find(ANN, &second, Instant::now()).err(), Some(No::Gone));
        (EACH..ALL).for_each(|n| _ = add(&format!("player {n}")).unwrap());
        assert_eq!(code.kept.lock().unwrap().len(), ALL);
        assert!(matches!(add("late"), Err(No::Later(_, 5..=120))));
        // nobody is using them any more: the oldest makes room
        assert_eq!(code.room("late", Instant::now() + IDLE), Ok(()));
        assert_eq!(code.kept.lock().unwrap().len(), ALL - 1);
    }

    #[test]
    fn the_version_it_names_is_the_one_it_has() {
        assert!(include_str!("../../Cargo.lock").contains(&format!("name = \"tfhe\"\nversion = \"{VERSION}\"")));
    }
}
