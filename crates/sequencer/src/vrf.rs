//! Lathra VRF's half of a random number (contracts/vrf). For a draw that is on Stellar it signs the draw's id with the VRF's key, hands
//! that proof in with its own `prove` transaction, waits for the drand round the contract then names, and sends `finish`.
//!
//! - The key signs ids of draws the contract has, never an id somebody just sends here.
//! - The proof leaves this program in `prove` and nowhere else: it is in no answer, no log line and no error. So nobody but us can keep it
//!   back to choose the moment, and with it the round.
//! - It can't pick a number. It can only not answer, and without knowing what the number would have been.
//! - After `prove` it isn't needed any more: anybody can send `finish`.
//!
//! It pays the fees of both, so there are limits: per caller, per day, per transaction, and what is on the paying accounts. When one is
//! reached the answer says so.
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use bls12_381::{
    hash_to_curve::{ExpandMsgXmd, HashToCurve},
    G1Affine, G1Projective, G2Affine, Scalar,
};
use ed25519_dalek::{Signer, SigningKey};
use serde::Serialize;
use serde_json::{json, Value};
use stellar_xdr::{
    AccountId, DecoratedSignature, Hash, LedgerEntryData, LedgerKey, LedgerKeyAccount, Limits, Memo, MuxedAccount, Preconditions,
    PublicKey, ReadXdr, ScVal, SequenceNumber, Signature, SignatureHint, SorobanTransactionData, TimeBounds, TimePoint, Transaction,
    TransactionEnvelope, TransactionExt, TransactionSignaturePayload, TransactionSignaturePayloadTaggedTransaction,
    TransactionV1Envelope, Uint256, VecM, WriteXdr,
};
use tokio::{
    sync::{watch, OnceCell, Semaphore, SemaphorePermit},
    time::{sleep, timeout_at},
};
use zeroize::Zeroizing;

use crate::{
    chain::{address_string, as_bytes, as_u64, field, invoke, Rpc},
    digest, drand,
    server::{now, Config},
};

/// deployments/testnet.json
const TESTNET: &str = "CBV7DHOWDO4HT3JQXYZKRNPCESYMV3CDZAHZTXS76TQNKQGTF4ID66ZZ";
const DST: &[u8] = b"LATHRA-VRF-V01-with-BLS12381G1_XMD:SHA-256_SSWU_RO_";
/// `AlreadyProved` and `AlreadyFinished` of the contract: somebody else was faster, and that is as good.
const DONE_BEFORE: [u32; 2] = [3, 6];

const XLM: i64 = 10_000_000;
/// No transaction may cost more. `prove` costs 0.006 XLM, and 3.4 when it also pays a month's rent of the contract's code.
const DEAREST: i64 = 5 * XLM;
/// Offered to be in the next ledger, on top of what the transaction costs.
const OFFER: i64 = 10_000;
/// Stays on a paying account: Stellar wants 1 XLM on every one.
const LEFT: i64 = 3 * XLM / 2;
/// Fees of a day, unless LATHRA_VRF_DAILY_XLM names another sum. A draw costs 0.01 XLM.
const DAILY_XLM: i64 = 20;
/// Draws of one caller in an hour. A contract is one caller, whoever uses it.
const PER_CALLER: u32 = 120;

/// A transaction that isn't in a ledger by then never will be, and the next one goes out.
const VALID_SECS: u64 = 20;
const ATTEMPTS: usize = 4;
/// One answer takes this long at most. The gate in front hangs up after 15 s.
const PATIENCE: Duration = Duration::from_secs(12);
/// The nodes behind one RPC address learn of a new ledger up to a few seconds apart.
const LAG: Duration = Duration::from_secs(8);
/// So long it still knows which transactions made a number.
const KEPT: Duration = Duration::from_secs(3600);

/// The VRF's secret key. Neither this nor a proof can be printed: they have no `Debug`.
struct Key(Scalar);
struct Proof([u8; 96]);

impl Key {
    /// 64 hex digits, big-endian, as scripts/vrf-key.ts writes them.
    fn from_hex(text: &str) -> Option<Key> {
        let mut bytes = Zeroizing::new([0u8; 32]);
        hex::decode_to_slice(text.trim(), &mut *bytes).ok()?;
        bytes.reverse();
        Option::from(Scalar::from_bytes(&bytes)).filter(|s| *s != Scalar::zero()).map(Key)
    }
    fn public(&self) -> [u8; 192] {
        G2Affine::from(G2Affine::generator() * self.0).to_uncompressed()
    }
    fn prove(&self, id: &[u8; 32]) -> Proof {
        let h = <G1Projective as HashToCurve<ExpandMsgXmd<sha2_09::Sha256>>>::hash_to_curve(id, DST);
        Proof(G1Affine::from(h * self.0).to_uncompressed())
    }
}

/// Why no number comes, in words for whoever asked.
#[derive(Clone, Debug, PartialEq)]
struct Trouble {
    code: u16,
    text: String,
    /// seconds until asking again makes sense
    free_in: Option<u64>,
}
fn trouble(code: StatusCode, text: impl Into<String>) -> Trouble {
    Trouble { code: code.as_u16(), text: text.into(), free_in: None }
}
fn silent(_: anyhow::Error) -> Trouble {
    trouble(StatusCode::SERVICE_UNAVAILABLE, "Stellar's node does not answer. Ask again in a minute.")
}
impl IntoResponse for Trouble {
    fn into_response(self) -> Response {
        let code = StatusCode::from_u16(self.code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let mut body = json!({ "error": self.text });
        if self.text.starts_with(SETUP) {
            body["setupRequired"] = true.into();
        }
        if let Some(secs) = self.free_in {
            body["freeIn"] = secs.into();
        }
        (code, Json(body)).into_response()
    }
}
const SETUP: &str = "Setup required";

/// What was paid today and who asked in this hour. A restart forgets it; what is on the paying accounts is the limit that stays.
struct Budget {
    daily: i64,
    day: u64,
    spent: i64,
    hour: u64,
    callers: HashMap<String, u32>,
}
impl Budget {
    fn new(daily: i64) -> Self {
        Budget { daily, day: 0, spent: 0, hour: 0, callers: HashMap::new() }
    }
    fn room(&mut self, now: u64, fee: i64) -> Result<(), Trouble> {
        if now / 86_400 != self.day {
            (self.day, self.spent) = (now / 86_400, 0);
        }
        if self.spent + fee <= self.daily {
            return Ok(());
        }
        Err(Trouble {
            free_in: Some(86_400 - now % 86_400),
            ..trouble(
                StatusCode::SERVICE_UNAVAILABLE,
                "This server has spent today's fees for random numbers. It proves no more draws before 00:00 UTC.",
            )
        })
    }
    /// One more draw of this caller, if there is room.
    fn admit(&mut self, now: u64, caller: &str) -> Result<(), Trouble> {
        self.room(now, XLM / 50)?;
        if now / 3600 != self.hour {
            self.hour = now / 3600;
            self.callers.clear();
        }
        let n = self.callers.entry(caller.to_string()).or_default();
        if *n >= PER_CALLER {
            return Err(Trouble {
                free_in: Some(3600 - now % 3600),
                ..trouble(
                    StatusCode::TOO_MANY_REQUESTS,
                    format!("This caller has had {PER_CALLER} numbers in this hour. The next one is proved in the next hour, if you ask again."),
                )
            });
        }
        *n += 1;
        Ok(())
    }
}

/// What a transaction may cost, or why it isn't sent.
fn price(what: &str, resources: i64) -> Result<u32, Trouble> {
    let fee = resources.saturating_add(OFFER);
    if !(0..=DEAREST).contains(&fee) {
        return Err(trouble(
            StatusCode::SERVICE_UNAVAILABLE,
            format!("`{what}` would cost {:.2} XLM now, and this server pays {} at most. No number comes until that is fixed.", fee as f64 / XLM as f64, DEAREST / XLM),
        ));
    }
    Ok(fee as u32)
}

/// The number of the contract's error in what a simulation says. The rest of that text repeats the arguments, the proof among them, so
/// nothing but this number is ever kept of it.
fn contract_error(text: &str) -> Option<u32> {
    text.split_once("Error(Contract, #")?.1.split_once(')')?.0.parse().ok()
}

/// An account that pays. Stellar takes one contract call of an account per ledger, so draws at the same moment need several.
struct Payer {
    key: SigningKey,
    /// the last sequence number we know was used: a node may be behind
    used: i64,
}
struct Payers {
    free: Mutex<VecDeque<Payer>>,
    places: Semaphore,
}
struct Lent<'a> {
    from: &'a Payers,
    payer: Option<Payer>,
    _place: SemaphorePermit<'a>,
}
impl Payers {
    /// One `S...` seed a line.
    fn from_text(text: &str) -> Option<Payers> {
        let all = text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(|l| match stellar_strkey::Strkey::from_string(l) {
                Ok(stellar_strkey::Strkey::PrivateKeyEd25519(k)) => Some(Payer { key: SigningKey::from_bytes(&k.0), used: 0 }),
                _ => None,
            })
            .collect::<Option<VecDeque<_>>>()?;
        (!all.is_empty()).then(|| Payers { places: Semaphore::new(all.len()), free: Mutex::new(all) })
    }
    async fn take(&self) -> Lent<'_> {
        let place = self.places.acquire().await.expect("never closed");
        let payer = self.free.lock().unwrap().pop_front();
        Lent { from: self, payer, _place: place }
    }
}
impl Drop for Lent<'_> {
    fn drop(&mut self) {
        self.from.free.lock().unwrap().extend(self.payer.take());
    }
}

/// A draw as the contract has it. The proof in it is public by then, but nothing here needs it.
struct Draw {
    caller: String,
    round: Option<u64>,
    value: Option<Vec<u8>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Step {
    /// our proof is on its way into a ledger
    Proving,
    /// for the drand round, and for `finish` after it
    Waiting,
    Finished,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    step: Step,
    /// the transactions, if it was this server that sent them
    prove: Option<String>,
    finish: Option<String>,
    round: Option<u64>,
    round_at: Option<u64>,
    value: Option<String>,
    #[serde(skip)]
    trouble: Option<Trouble>,
}
impl Progress {
    fn of(d: &Draw) -> Self {
        Progress {
            step: match (&d.value, d.round) {
                (Some(_), _) => Step::Finished,
                (_, Some(_)) => Step::Waiting,
                _ => Step::Proving,
            },
            prove: None,
            finish: None,
            round: d.round,
            round_at: d.round.map(drand::round_time),
            value: d.value.as_ref().map(hex::encode),
            trouble: None,
        }
    }
    fn update(&mut self, d: &Draw) {
        *self = Progress { prove: self.prove.take(), finish: self.finish.take(), ..Progress::of(d) };
    }
}
struct Job {
    news: watch::Receiver<Progress>,
    since: Instant,
}

enum Sent {
    Landed(String),
    /// the contract's error
    Refused(u32),
}

pub struct Vrf {
    contract: [u8; 32],
    name: String,
    network: [u8; 32],
    key: Key,
    payers: Payers,
    rpc: Rpc,
    http: reqwest::Client,
    budget: Mutex<Budget>,
    jobs: Mutex<HashMap<[u8; 32], Job>>,
    /// the contract was asked whether it has our key
    fits: OnceCell<()>,
}

/// What is in the file this variable names. No error repeats anything of it.
fn secret(name: &str) -> Result<Zeroizing<String>, String> {
    let no = |why: &str| format!("{SETUP}: {name} {why}");
    let path = std::env::var(name).map_err(|_| no("is not set, so this server proves no random numbers"))?;
    let about = std::fs::metadata(&path).map_err(|_| no("names a file that can't be read"))?;
    #[cfg(unix)]
    if std::os::unix::fs::PermissionsExt::mode(&about.permissions()) & 0o077 != 0 {
        return Err(no("names a file that others can read: chmod 600 it"));
    }
    #[cfg(not(unix))]
    let _ = about;
    std::fs::read_to_string(&path).map(Zeroizing::new).map_err(|_| no("names a file that can't be read"))
}

impl Vrf {
    fn open(cfg: &Config) -> Result<Arc<Vrf>, String> {
        let name = std::env::var("LATHRA_VRF").unwrap_or_else(|_| TESTNET.into());
        let key = Key::from_hex(&secret("LATHRA_VRF_KEY_FILE")?).ok_or(format!("{SETUP}: LATHRA_VRF_KEY_FILE holds no VRF key"))?;
        let payers = Payers::from_text(&secret("LATHRA_VRF_PAYER_FILE")?)
            .ok_or(format!("{SETUP}: LATHRA_VRF_PAYER_FILE holds no accounts, one secret seed a line"))?;
        let daily = match std::env::var("LATHRA_VRF_DAILY_XLM") {
            Ok(v) => v.parse().map_err(|_| format!("{SETUP}: LATHRA_VRF_DAILY_XLM is a whole number of XLM"))?,
            Err(_) => DAILY_XLM,
        };
        Ok(Arc::new(Vrf {
            contract: digest::contract_id_bytes(&name).map_err(|_| format!("{SETUP}: LATHRA_VRF is not a contract's address"))?,
            name,
            network: digest::network_id(&cfg.passphrase),
            key,
            payers,
            rpc: Rpc::new(&cfg.rpc_url, &cfg.read_account).map_err(|e| format!("{SETUP}: {e}"))?,
            http: reqwest::Client::new(),
            budget: Mutex::new(Budget::new(daily.clamp(0, 100_000) * XLM)),
            jobs: Mutex::default(),
            fits: OnceCell::new(),
        }))
    }

    /// Proofs with another key than the contract's would only cost fees.
    async fn fits(&self) -> Result<(), Trouble> {
        let ask = || async {
            let theirs = self.rpc.simulate(&self.contract, "key", vec![]).await.map_err(silent)?;
            match as_bytes(&theirs) {
                Ok(k) if k == self.key.public() => Ok(()),
                _ => Err(trouble(StatusCode::SERVICE_UNAVAILABLE, format!("{SETUP}: {} has another key than this server", self.name))),
            }
        };
        self.fits.get_or_try_init(ask).await.map(|_| ())
    }

    /// The draw in the last closed ledger.
    async fn draw(&self, id: &[u8; 32]) -> anyhow::Result<Option<Draw>> {
        let v = self.rpc.simulate(&self.contract, "get_draw", vec![bytes(id)]).await?;
        if v == ScVal::Void {
            return Ok(None);
        }
        let some = |name: &str| field(&v, name).map(|x| (*x != ScVal::Void).then_some(x));
        Ok(Some(Draw {
            caller: match field(&v, "caller")? {
                ScVal::Address(a) => address_string(a),
                _ => anyhow::bail!("caller is not an address"),
            },
            round: some("round")?.map(as_u64).transpose()?,
            value: some("value")?.map(as_bytes).transpose()?,
        }))
    }

    /// The same, asked again for a while until it is as `there` wants it.
    async fn draw_once(&self, id: &[u8; 32], there: impl Fn(&Draw) -> bool) -> Result<Option<Draw>, Trouble> {
        let since = Instant::now();
        loop {
            match self.draw(id).await {
                Ok(Some(d)) if there(&d) => return Ok(Some(d)),
                Ok(_) if since.elapsed() > LAG => return Ok(None),
                Err(e) if since.elapsed() > LAG => return Err(silent(e)),
                _ => sleep(Duration::from_millis(700)).await,
            }
        }
    }

    /// Sequence number and balance.
    async fn account(&self, key: &[u8; 32]) -> anyhow::Result<Option<(i64, i64)>> {
        let ask = LedgerKey::Account(LedgerKeyAccount { account_id: AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(*key))) });
        let got = self.rpc.call("getLedgerEntries", json!({ "keys": [ask.to_xdr_base64(Limits::none())?] })).await?;
        let Some(xdr) = got["entries"][0]["xdr"].as_str() else { return Ok(None) };
        match LedgerEntryData::from_xdr_base64(xdr, Limits::none())? {
            LedgerEntryData::Account(a) => Ok(Some((a.seq_num.0, a.balance))),
            _ => anyhow::bail!("not an account"),
        }
    }

    /// Sends a call to the contract and stays with it until it is in a ledger. One that failed or was left out is sent anew at once.
    async fn send(&self, what: &str, args: Vec<ScVal>) -> Result<Sent, Trouble> {
        for _ in 0..ATTEMPTS {
            let mut lent = self.payers.take().await;
            let payer = lent.payer.as_mut().expect("as many payers as places");
            let me = payer.key.verifying_key().to_bytes();
            let empty = || trouble(StatusCode::SERVICE_UNAVAILABLE, "The account that pays this server's fees is empty. No number comes until it is filled.");
            let (seq, balance) = self.account(&me).await.map_err(silent)?.ok_or_else(empty)?;
            let mut tx = Transaction {
                source_account: MuxedAccount::Ed25519(Uint256(me)),
                fee: 100,
                seq_num: SequenceNumber(seq.max(payer.used) + 1),
                cond: Preconditions::Time(TimeBounds { min_time: TimePoint(0), max_time: TimePoint(now() + VALID_SECS) }),
                memo: Memo::None,
                operations: invoke(&self.contract, what, args.clone()).and_then(|op| Ok(vec![op].try_into()?)).map_err(silent)?,
                ext: TransactionExt::V0,
            };
            let ask = json!({ "transaction": envelope(&tx, vec![]).map_err(silent)? });
            let said = self.rpc.call("simulateTransaction", ask).await.map_err(silent)?;
            if let Some(text) = said["error"].as_str() {
                return match contract_error(text) {
                    Some(code) => Ok(Sent::Refused(code)),
                    None => Err(trouble(StatusCode::BAD_GATEWAY, format!("Stellar refused `{what}`. Ask again in a minute."))),
                };
            }
            if !said["restorePreamble"].is_null() {
                return Err(trouble(StatusCode::GONE, "Stellar has archived this draw. Restore its entry first, then ask again."));
            }
            let resources = said["minResourceFee"].as_str().and_then(|f| f.parse().ok()).unwrap_or(i64::MAX);
            tx.fee = price(what, resources)?;
            let fee = tx.fee as i64;
            if balance - fee < LEFT {
                return Err(empty());
            }
            {
                let mut b = self.budget.lock().unwrap();
                // a number whose proof is out gets finished, whatever the day has cost
                if what == "prove" {
                    b.room(now(), fee)?;
                }
                b.spent += fee;
            }
            let data = SorobanTransactionData::from_xdr_base64(said["transactionData"].as_str().unwrap_or(""), Limits::none());
            tx.ext = TransactionExt::V1(data.map_err(|e| silent(e.into()))?);
            let (hash, signed) = self.sign(&payer.key, &tx).map_err(silent)?;
            if self.landed(&hash, &signed, &mut payer.used, &tx).await {
                return Ok(Sent::Landed(hash));
            }
            tracing::warn!("vrf: {what} {hash} did not make it, sending it anew");
        }
        Err(trouble(StatusCode::SERVICE_UNAVAILABLE, format!("Stellar took none of {ATTEMPTS} tries to send `{what}`. Ask again in a minute.")))
    }

    fn sign(&self, key: &SigningKey, tx: &Transaction) -> anyhow::Result<(String, String)> {
        let payload = TransactionSignaturePayload {
            network_id: Hash(self.network),
            tagged_transaction: TransactionSignaturePayloadTaggedTransaction::Tx(tx.clone()),
        };
        let hash = digest::sha256(&[&payload.to_xdr(Limits::none())?]);
        let public = key.verifying_key().to_bytes();
        let signature = DecoratedSignature {
            hint: SignatureHint(public[28..].try_into()?),
            signature: Signature(key.sign(&hash).to_bytes().to_vec().try_into()?),
        };
        Ok((hex::encode(hash), envelope(tx, vec![signature])?))
    }

    /// Hands a signed transaction to Stellar. True once it is in a ledger and did what it should, false once that can't happen any more.
    async fn landed(&self, hash: &str, signed: &str, used: &mut i64, tx: &Transaction) -> bool {
        let until = match &tx.cond {
            Preconditions::Time(t) => t.max_time.0,
            _ => 0,
        };
        let mut handed_in = false;
        // the clock here is only the last resort: normally a ledger later than `until` ends this
        while now() < until + 30 {
            if !handed_in {
                match self.rpc.call("sendTransaction", json!({ "transaction": signed })).await {
                    Ok(r) if r["status"] == "ERROR" => {
                        tracing::warn!("vrf: Stellar refused transaction {hash}");
                        sleep(Duration::from_secs(1)).await; // most likely a node that is a ledger behind
                        return false;
                    }
                    Ok(r) => handed_in = r["status"] == "PENDING" || r["status"] == "DUPLICATE",
                    Err(_) => {} // it may have arrived all the same: the question below tells
                }
            }
            sleep(Duration::from_millis(700)).await;
            let Ok(r) = self.rpc.call("getTransaction", json!({ "hash": hash })).await else { continue };
            match r["status"].as_str() {
                Some("SUCCESS") => {
                    *used = tx.seq_num.0;
                    return true;
                }
                Some("FAILED") => {
                    *used = tx.seq_num.0;
                    return false;
                }
                _ => {
                    let closed = r["latestLedgerCloseTime"].as_str().and_then(|t| t.parse::<u64>().ok());
                    if closed.is_some_and(|t| t > until) {
                        return false;
                    }
                }
            }
        }
        false
    }

    /// Everything this draw still needs.
    async fn run(&self, id: [u8; 32], say: &watch::Sender<Progress>) -> Result<(), Trouble> {
        let gone = || trouble(StatusCode::SERVICE_UNAVAILABLE, "Stellar's node is behind. Ask again in a minute.");
        let refused = |what: &str, code: u32| trouble(StatusCode::BAD_GATEWAY, format!("The contract refused `{what}` (error {code})."));
        let mut draw = self.draw_once(&id, |_| true).await?.ok_or_else(gone)?;
        if draw.round.is_none() {
            let proof = self.key.prove(&id);
            match self.send("prove", vec![bytes(&id), bytes(&proof.0)]).await? {
                Sent::Landed(tx) => say.send_modify(|p| p.prove = Some(tx)),
                Sent::Refused(code) if DONE_BEFORE.contains(&code) => {}
                Sent::Refused(code) => return Err(refused("prove", code)),
            }
            draw = self.draw_once(&id, |d| d.round.is_some()).await?.ok_or_else(gone)?;
            say.send_modify(|p| p.update(&draw));
        }
        if draw.value.is_none() {
            let round = draw.round.expect("proved");
            let signature = self.drand(round).await?;
            match self.send("finish", vec![bytes(&id), bytes(&signature)]).await? {
                Sent::Landed(tx) => say.send_modify(|p| p.finish = Some(tx)),
                Sent::Refused(code) if DONE_BEFORE.contains(&code) => {}
                Sent::Refused(code) => return Err(refused("finish", code)),
            }
            draw = self.draw_once(&id, |d| d.value.is_some()).await?.ok_or_else(gone)?;
        }
        say.send_modify(|p| p.update(&draw));
        Ok(())
    }

    /// drand's signature for a round, as the contract wants it, as soon as it is out.
    async fn drand(&self, round: u64) -> Result<[u8; 96], Trouble> {
        let out = drand::round_time(round);
        sleep(Duration::from_secs(out.saturating_sub(now()))).await;
        while now() < out + 60 {
            if let Ok((r, _)) = drand::fetch(&self.http, round).await {
                let point = hex::decode(&r.signature).ok().and_then(|s| s.try_into().ok()).and_then(|s| Option::from(G1Affine::from_compressed(&s)));
                if let Some(p) = point {
                    return Ok(G1Affine::to_uncompressed(&p));
                }
            }
            sleep(Duration::from_millis(400)).await;
        }
        Err(trouble(StatusCode::SERVICE_UNAVAILABLE, format!("drand has not published round {round} yet. Ask again in a minute.")))
    }

    /// What is being done for this draw. Starts it if nobody has.
    async fn job(self: &Arc<Self>, id: [u8; 32]) -> Result<watch::Receiver<Progress>, Trouble> {
        if let Some(news) = self.known(&id) {
            return Ok(news);
        }
        self.fits().await?;
        let Some(draw) = self.draw_once(&id, |_| true).await? else {
            return Err(trouble(StatusCode::NOT_FOUND, format!("There is no such draw on {}. Send `draw` first, then ask for its number.", self.name)));
        };
        let (say, news) = watch::channel(Progress::of(&draw));
        let mut jobs = self.jobs.lock().unwrap();
        jobs.retain(|_, j| j.since.elapsed() < KEPT);
        if let Some(j) = jobs.get(&id).filter(|j| j.news.borrow().trouble.is_none()) {
            return Ok(j.news.clone()); // somebody asked in the same moment
        }
        if draw.value.is_none() {
            self.budget.lock().unwrap().admit(now(), &draw.caller)?;
            let me = self.clone();
            // on its own: it goes on when whoever asked is gone
            tokio::spawn(async move {
                if let Err(t) = me.run(id, &say).await {
                    tracing::warn!("vrf: draw {}: {}", hex::encode(id), t.text);
                    say.send_modify(|p| p.trouble = Some(t));
                }
            });
        }
        jobs.insert(id, Job { news: news.clone(), since: Instant::now() });
        Ok(news)
    }
    fn known(&self, id: &[u8; 32]) -> Option<watch::Receiver<Progress>> {
        self.jobs.lock().unwrap().get(id).filter(|j| j.news.borrow().trouble.is_none()).map(|j| j.news.clone())
    }
}

fn bytes(b: &[u8]) -> ScVal {
    ScVal::Bytes(b.to_vec().try_into().expect("short"))
}
fn envelope(tx: &Transaction, signatures: Vec<DecoratedSignature>) -> anyhow::Result<String> {
    let signatures: VecM<_, 20> = signatures.try_into()?;
    Ok(TransactionEnvelope::Tx(TransactionV1Envelope { tx: tx.clone(), signatures }).to_xdr_base64(Limits::none())?)
}

type Door = Arc<Result<Arc<Vrf>, String>>;

/// `POST /vrf/:id` makes the number of a draw, or tells how far it is. `GET /vrf` tells whether this server would.
pub fn routes(cfg: &Config) -> Router {
    let vrf = Vrf::open(cfg);
    match &vrf {
        Ok(v) => tracing::info!("random numbers for {}", v.name),
        Err(why) => tracing::warn!("no random numbers. {why}"),
    }
    serve(vrf)
}
fn serve(vrf: Result<Arc<Vrf>, String>) -> Router {
    Router::new()
        .route("/vrf", get(about))
        .route("/vrf/:id", post(number))
        .layer(tower_http::cors::CorsLayer::permissive())
        .with_state(Arc::new(vrf))
}

fn open(door: &Door) -> Result<&Arc<Vrf>, Trouble> {
    door.as_ref().as_ref().map_err(|why| trouble(StatusCode::SERVICE_UNAVAILABLE, why.clone()))
}

async fn about(State(door): State<Door>) -> Json<Value> {
    let ready = async {
        let v = open(&door)?;
        v.fits().await?;
        v.budget.lock().unwrap().room(now(), XLM / 50)
    };
    let contract = door.as_ref().as_ref().ok().map(|v| &v.name);
    Json(match ready.await {
        Ok(()) => json!({ "ready": true, "contract": contract }),
        Err(t) => json!({ "ready": false, "contract": contract, "reason": t.text, "freeIn": t.free_in }),
    })
}

/// Answers as soon as the draw is a step further, after 12 s at the latest. Ask again until it says `finished`.
async fn number(State(door): State<Door>, Path(id): Path<String>) -> Result<Json<Value>, Trouble> {
    let until = tokio::time::Instant::now() + PATIENCE;
    let mut key = [0u8; 32];
    hex::decode_to_slice(&id, &mut key).map_err(|_| trouble(StatusCode::BAD_REQUEST, "a draw's id has 64 hex digits"))?;
    let vrf = open(&door)?;
    let mut news = vrf.job(key).await?;
    let step = news.borrow().step;
    if step != Step::Finished {
        let _ = timeout_at(until, news.wait_for(|p| p.step != step || p.trouble.is_some())).await;
    }
    let p = news.borrow().clone();
    if let Some(t) = p.trouble {
        return Err(t);
    }
    let mut answer = serde_json::to_value(&p).expect("plain");
    answer["id"] = hex::encode(key).into();
    answer["contract"] = vrf.name.clone().into();
    Ok(Json(answer))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::Verifier;
    use tower::ServiceExt;

    fn vectors() -> Value {
        serde_json::from_str(include_str!("../../../fixtures/vrf/vectors.json")).unwrap()
    }
    fn test_key() -> Key {
        Key::from_hex(vectors()["secret_key"].as_str().unwrap()).unwrap()
    }
    /// A server with the public test key. It never gets as far as Stellar in these tests.
    fn vrf(daily: i64) -> Arc<Vrf> {
        let seed = stellar_strkey::ed25519::PrivateKey([7; 32]).to_string();
        Arc::new(Vrf {
            contract: digest::contract_id_bytes(TESTNET).unwrap(),
            name: TESTNET.into(),
            network: digest::network_id("Test SDF Network ; September 2015"),
            key: test_key(),
            payers: Payers::from_text(&format!("{seed}\n")).unwrap(),
            rpc: Rpc::new("http://127.0.0.1:1", "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS").unwrap(),
            http: reqwest::Client::new(),
            budget: Mutex::new(Budget::new(daily)),
            jobs: Mutex::default(),
            fits: OnceCell::new(),
        })
    }
    async fn ask(vrf: Result<Arc<Vrf>, String>, method: &str, path: &str) -> (u16, Value) {
        let q = axum::http::Request::builder().method(method).uri(path).body(axum::body::Body::empty()).unwrap();
        let a = serve(vrf).oneshot(q).await.unwrap();
        let code = a.status().as_u16();
        (code, serde_json::from_slice(&axum::body::to_bytes(a.into_body(), 10_000).await.unwrap()).unwrap())
    }

    /// The same proofs as noble's, which the contract's tests accept.
    #[test]
    fn the_key_and_its_proofs_are_the_ones_the_contract_takes() {
        let (v, key) = (vectors(), test_key());
        assert_eq!(hex::encode(key.public()), v["public_key"]);
        let proofs = v["proofs"].as_array().unwrap();
        assert!(proofs.len() >= 4);
        for p in proofs {
            let id: [u8; 32] = hex::decode(p["id"].as_str().unwrap()).unwrap().try_into().unwrap();
            assert_eq!(hex::encode(key.prove(&id).0), p["proof"]);
        }
    }

    #[test]
    fn what_is_no_key_is_refused() {
        let order = "73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001"; // one too large
        for text in ["", "zz", &"00".repeat(32), order, &"ab".repeat(31)] {
            assert!(Key::from_hex(text).is_none());
        }
        for text in ["", "not a seed", "GBHP5KSF7KDCGHX7MPMXQ5XFLN7AMMGACVLD4HXTVTGECO34N5HLZXRS"] {
            assert!(Payers::from_text(text).is_none());
        }
    }

    #[test]
    fn of_a_refusal_only_the_number_is_kept() {
        let proof = hex::encode(test_key().prove(&[1; 32]).0);
        let said = format!("HostError: Error(Contract, #3)\n\nEvent log (newest first):\n   0: [Diagnostic Event] data:[Bytes({proof})]");
        assert_eq!(contract_error(&said), Some(3));
        assert_eq!(contract_error(&format!("HostError: Error(Crypto, InvalidInput) Bytes({proof})")), None);
    }

    #[test]
    fn nothing_dearer_than_five_xlm_is_sent() {
        assert_eq!(price("prove", 58_000), Ok(68_000));
        assert_eq!(price("prove", DEAREST - OFFER), Ok(DEAREST as u32));
        for dear in [DEAREST - OFFER + 1, i64::MAX, -OFFER - 1] {
            assert!(price("prove", dear).unwrap_err().text.contains("No number comes"));
        }
    }

    #[test]
    fn a_day_and_a_caller_have_a_limit() {
        let mut b = Budget::new(XLM);
        let noon = 20_000 * 86_400 + 43_200;
        assert!(b.admit(noon, "A").is_ok());
        b.spent = XLM;
        let t = b.admit(noon, "A").unwrap_err();
        assert_eq!((t.code, t.free_in), (503, Some(43_200)));
        assert!(t.text.contains("before 00:00 UTC"));
        assert!(b.admit(noon + 43_200, "A").is_ok()); // the next day

        let mut b = Budget::new(XLM);
        for _ in 0..PER_CALLER {
            b.admit(noon, "A").unwrap();
        }
        assert_eq!(b.admit(noon + 600, "A").unwrap_err().free_in, Some(3000));
        assert!(b.admit(noon, "B").is_ok());
        assert!(b.admit(noon + 3600, "A").is_ok());
    }

    #[test]
    fn a_transaction_is_signed_by_its_payer_for_this_network() {
        let v = vrf(XLM);
        let key = SigningKey::from_bytes(&[7; 32]);
        let tx = Transaction {
            source_account: MuxedAccount::Ed25519(Uint256(key.verifying_key().to_bytes())),
            fee: 100,
            seq_num: SequenceNumber(5),
            cond: Preconditions::None,
            memo: Memo::None,
            operations: vec![invoke(&v.contract, "finish", vec![bytes(&[1; 32]), ScVal::Void]).unwrap()].try_into().unwrap(),
            ext: TransactionExt::V0,
        };
        let (hash, signed) = v.sign(&key, &tx).unwrap();
        let TransactionEnvelope::Tx(e) = TransactionEnvelope::from_xdr_base64(signed, Limits::none()).unwrap() else { panic!() };
        assert_eq!(e.tx, tx);
        let s = ed25519_dalek::Signature::from_slice(e.signatures[0].signature.0.as_slice()).unwrap();
        assert!(key.verifying_key().verify(&hex::decode(hash).unwrap(), &s).is_ok());
    }

    #[tokio::test]
    async fn every_payer_is_used_and_comes_back() {
        let seeds: String = (1..=3u8).map(|n| format!("{}\n", stellar_strkey::ed25519::PrivateKey([n; 32]).to_string())).collect();
        let payers = Payers::from_text(&seeds).unwrap();
        let (a, b, c) = (payers.take().await, payers.take().await, payers.take().await);
        let mut keys: Vec<_> = [&a, &b, &c].iter().map(|l| l.payer.as_ref().unwrap().key.to_bytes()).collect();
        keys.dedup();
        assert_eq!(keys.len(), 3);
        assert!(tokio::time::timeout(Duration::from_millis(20), payers.take()).await.is_err());
        drop(b);
        assert_eq!(payers.take().await.payer.as_ref().unwrap().key.to_bytes(), keys[1]);
    }

    #[tokio::test]
    async fn without_a_key_it_says_so() {
        let why = secret("LATHRA_VRF_A_VARIABLE_NOBODY_SETS").unwrap_err();
        assert!(why.starts_with("Setup required: LATHRA_VRF_A_VARIABLE_NOBODY_SETS is not set"));
        let id = "ab".repeat(32);
        let (code, said) = ask(Err(why.clone()), "POST", &format!("/vrf/{id}")).await;
        assert_eq!((code, &said["setupRequired"], &said["error"]), (503, &json!(true), &json!(why)));
        let (code, said) = ask(Err(why.clone()), "GET", "/vrf").await;
        assert_eq!((code, &said["ready"], &said["reason"]), (200, &json!(false), &json!(why)));
    }

    #[tokio::test]
    async fn what_is_no_id_is_refused_before_anything_is_asked() {
        for id in ["12", "xyz", &"g".repeat(64), &"a".repeat(63), &"a".repeat(66)] {
            assert_eq!(ask(Ok(vrf(XLM)), "POST", &format!("/vrf/{id}")).await.0, 400);
        }
    }

    #[tokio::test]
    async fn without_stellar_there_is_no_number_and_no_proof() {
        let (code, said) = ask(Ok(vrf(XLM)), "POST", &format!("/vrf/{}", "ab".repeat(32))).await;
        assert_eq!((code, &said["error"]), (503, &json!("Stellar's node does not answer. Ask again in a minute.")));
        assert!(!said.to_string().contains(&hex::encode(test_key().prove(&[0xab; 32]).0)));
    }
}
