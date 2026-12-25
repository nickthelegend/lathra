//! One session of one app: its seats, its sealed messages, who was told what, and the runner that takes it from Stellar and back.
//!
//! seats -> opening -> deposits -> running -> drawing -> signed. The same runner drives every app. The trading page's markets
//! (`markets.rs`) are sessions of the `perps` app whose traders are known from the start and whose random number comes first.
use std::{
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use serde_json::{json, Value};
use tokio::sync::{mpsc::UnboundedSender, Notify};

use crate::{
    app::{App, Say, Tick, To},
    chain::OnChainSession,
    digest::{self, Mark},
    drand,
    hosted::{Broke, Code},
    keys::{OrderEnvelope, ANSWER},
    pace,
    perps::price_to_micro,
    server::{now, AppState, Enclave},
    watch::{self, Window},
};

/// Time to pay out a result, kept free before the session's timeout on Stellar.
pub const SETTLE_WINDOW: u64 = 120;
/// How far ahead a session's drand number is when the opener asks for the terms: 13 rounds are 39 seconds.
pub const LEAD_ROUNDS: u64 = 13;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    /// waiting for players
    Seats,
    /// everybody is here; the opener opens it on Stellar
    Opening,
    /// waiting for the stakes
    Deposits,
    /// a market waits for its random number before it starts
    Beacon,
    Running,
    /// the app is over; waiting for the random number and the last price
    Drawing,
    Signed,
    Failed,
}

pub struct Cell {
    pub id: String,
    /// in unix seconds
    pub made: u64,
    /// one of the trading page's markets: its messages have their own shape (`markets.rs`)
    pub market: bool,
    pub name: String,
    pub app: Box<dyn App>,
    /// it ends with a proof, on another contract (`proven.rs`)
    pub proven: Option<crate::proven::Deal>,
    /// of an app that was handed in
    code: Option<Code>,
    pub params: Value,
    pub opener: usize,
    pub players: Vec<Option<String>>,
    /// stroops
    pub stake: i128,
    pub token: String,
    pub timeout_secs: u64,
    pub settle_window: u64,
    /// 0: no terms yet
    pub beacon_round: u64,
    pub seed: [u8; 32],
    /// what the opener opens it with on Stellar
    pub salt: String,
    /// the session's number on Stellar
    pub number: Option<u64>,
    /// seen there
    pub on_chain: bool,
    pub deposited: Vec<bool>,
    pub timeout_at: u64,
    pub phase: Phase,
    pub error: Option<String>,
    drand: Option<[u8; 32]>,
    /// the hash of every message the app took, in order
    pub log: Vec<[u8; 32]>,
    /// what each player was told, for when they come back, as text
    told: Vec<Vec<Arc<str>>>,
    /// players with nothing more to send
    pub votes: Vec<bool>,
    over: bool,
    pub wake: Arc<Notify>,
    /// The app is away, calculating on encrypted accounts, since then. `app` is a copy that answers whoever looks or comes back
    /// meanwhile; a message has to wait until `back`.
    pub calculating: Option<Instant>,
    pub back: Arc<Notify>,
    pub window: Arc<Window>,
    pub checkpoint: Option<Value>,
    outcome: Option<(Vec<i128>, Mark)>,
    pub settlement: Option<Value>,
    pub sockets: Vec<Vec<UnboundedSender<String>>>,
    /// orders that wait for a match, kept only by the practice venue to show what its operator sees
    #[cfg(feature = "practice")]
    pub waiting: Vec<crate::practice::SeenOrder>,
}

pub struct Terms {
    pub id: String,
    pub market: bool,
    pub name: String,
    pub params: Value,
    pub opener: usize,
    pub players: Vec<Option<String>>,
    pub stake: i128,
    pub token: String,
    pub timeout_secs: u64,
    pub settle_window: u64,
}

impl Cell {
    pub fn new(t: Terms, app: Box<dyn App>) -> Self {
        let n = t.players.len();
        let full = t.players.iter().all(Option::is_some);
        Cell {
            id: t.id,
            made: now(),
            market: t.market,
            proven: None,
            name: t.name,
            code: app.code(),
            app,
            params: t.params,
            opener: t.opener,
            players: t.players,
            stake: t.stake,
            token: t.token,
            timeout_secs: t.timeout_secs,
            settle_window: t.settle_window,
            beacon_round: 0,
            seed: rand::random(),
            salt: String::new(),
            number: None,
            on_chain: false,
            deposited: vec![false; n],
            timeout_at: 0,
            phase: if full { Phase::Opening } else { Phase::Seats },
            error: None,
            drand: None,
            log: Vec::new(),
            told: vec![Vec::new(); n],
            votes: vec![false; n],
            over: false,
            wake: Arc::new(Notify::new()),
            calculating: None,
            back: Arc::new(Notify::new()),
            window: Window::new(n),
            checkpoint: None,
            outcome: None,
            settlement: None,
            sockets: vec![Vec::new(); n],
            #[cfg(feature = "practice")]
            waiting: Vec::new(),
        }
    }

    pub fn seat_of(&self, address: &str) -> Option<usize> {
        self.players.iter().position(|p| p.as_deref() == Some(address))
    }
    pub fn ends_at(&self) -> u64 {
        self.timeout_at.saturating_sub(self.settle_window)
    }
    /// No more messages: the app said so, or everybody has nothing to add. A proof needs every bid, so there only the app says so.
    pub(crate) fn finished(&self) -> bool {
        self.over || (self.proven.is_none() && self.votes.iter().all(|v| *v))
    }
    pub fn seed_hash(&self) -> [u8; 32] {
        digest::sha256(&[&self.seed])
    }
    /// What the opener puts on Stellar before the stakes move: the secret's hash and, for an app that was handed in, its code.
    pub fn seed_commitment(&self) -> String {
        hex::encode(commitment(&self.seed_hash(), self.code.as_ref()))
    }

    fn send(&self, seat: usize, text: &str) {
        for tx in &self.sockets[seat] {
            let _ = tx.send(text.into());
        }
    }
    pub fn broadcast(&self, msg: &Value) {
        for seat in 0..self.players.len() {
            self.send(seat, &msg.to_string());
        }
    }
    /// The state goes to everybody, in the words of whoever listens.
    pub fn tell_state(&self) {
        let msg = if self.market {
            let kind = if self.phase == Phase::Signed { "settlement" } else { "state" };
            json!({ "type": kind, "state": crate::markets::public_state(self) })
        } else {
            json!({ "type": "state", "state": crate::server::session_state(self) })
        };
        self.broadcast(&msg);
    }
    /// That a match is being calculated, for how long already, and how long the last one took. In milliseconds.
    pub fn progress(&self) -> Option<Value> {
        self.calculating.map(|t| json!({ "for": t.elapsed().as_millis() as u64, "about": pace::match_ms() }))
    }
    fn tell_progress(&self) {
        if let (true, Some(p)) = (self.market, self.progress()) {
            self.broadcast(&json!({ "type": "calculating", "calculating": p }));
        }
    }
    pub(crate) fn fail(&mut self, why: impl Into<String>) {
        self.phase = Phase::Failed;
        self.error = Some(why.into());
        self.wake.notify_one();
        self.tell_state();
    }

    /// Hands out what the app says. An app that lives by a clock says it anew to who comes back, so only the others are kept.
    pub(crate) fn deliver(&mut self, say: Say) {
        for (to, mut msg) in say.messages {
            if self.market && msg["type"] == "batch" {
                msg["checkpoint"] = json!(self.checkpoint);
            }
            // it would take a second piece on a sealed line, and that shows to whoever passes the line on
            if matches!(to, To::One(_)) && msg.to_string().len() > ANSWER {
                msg = json!({ "type": "error", "message": format!("the app's answer is longer than {ANSWER} bytes") });
            }
            let seats = match to {
                To::All => 0..self.players.len(),
                To::One(seat) if seat < self.players.len() => seat..seat + 1,
                To::One(_) => 0..0,
            };
            let msg: Arc<str> = msg.to_string().into();
            for seat in seats {
                self.send(seat, &self.wrap(&msg, false));
                if self.app.every().is_none() {
                    self.told[seat].push(msg.clone());
                }
            }
        }
        if say.over && !self.over {
            self.over = true;
            self.wake.notify_one();
        }
    }
    fn wrap(&self, msg: &str, replay: bool) -> String {
        match self.market {
            true => msg.into(),
            false => format!(r#"{{"type":"said","message":{msg},"replay":{replay}}}"#),
        }
    }

    /// Everything a player may see who has just come (back).
    pub fn welcome(&mut self, seat: usize) {
        match self.app.on_join(seat) {
            Some(say) => self.deliver(say),
            None => self.told[seat].iter().for_each(|m| self.send(seat, &self.wrap(m, true))),
        }
    }

    /// One opened message of a player, on its way into the app. Answers with its name in the log. The same sealed message again, from a
    /// player whose line broke or from somebody on the way, gets the same answer and does nothing.
    pub fn message(&mut self, seat: usize, envelope: &OrderEnvelope, msg: &Value) -> Result<[u8; 32], String> {
        let hash = envelope.hash();
        if self.log.contains(&hash) {
            return Ok(hash);
        }
        if self.phase != Phase::Running || self.finished() {
            return Err(match self.phase {
                Phase::Running | Phase::Drawing | Phase::Signed => "it is over".into(),
                Phase::Failed => "the session failed".into(),
                _ => "not yet: the stakes are not in".into(),
            });
        }
        self.act(seat, msg)?;
        self.log.push(hash);
        Ok(hash)
    }
    /// The same for what a player says in the clear: a market's `cancel`.
    pub fn act(&mut self, seat: usize, msg: &Value) -> Result<(), String> {
        // whoever calls this looks first: the copy that stands here meanwhile must not take anything
        if self.calculating.is_some() {
            return Err("calculating: send it again".into());
        }
        let app = &mut self.app;
        match guard(|| app.on_message(seat, msg)) {
            Ok(said) => self.deliver(said?),
            Err(why) => {
                // the machine of an app that was handed in is gone now; one that is compiled in goes on
                if self.code.is_some() {
                    self.fail(why.clone());
                }
                return Err(why);
            }
        }
        Ok(())
    }

    /// The player has nothing more to send.
    pub fn done(&mut self, seat: usize) {
        self.votes[seat] = true;
        if self.finished() {
            self.wake.notify_one();
        }
        self.tell_state();
    }
}

/// An app that panics or breaks can end its own session, not the server.
pub(crate) fn guard<T>(f: impl FnOnce() -> T) -> Result<T, String> {
    catch_unwind(AssertUnwindSafe(f)).map_err(|why| why.downcast::<Broke>().map_or_else(|_| "the app broke on this".into(), |b| b.0))
}

/// Is the session on Stellar the one agreed on here?
pub fn agrees(c: &Cell, chain: &OnChainSession, enclave: &str, oracle: Option<(String, String)>) -> Result<(), &'static str> {
    let players: Vec<Option<String>> = chain.players.iter().cloned().map(Some).collect();
    let checks = [
        (chain.enclave == enclave, "names a different enclave key"),
        (chain.seed_commitment == c.seed_commitment(), "has a different seed commitment"),
        (chain.beacon_round == c.beacon_round, "has a different drand round"),
        (players == c.players, "has different traders"),
        (chain.stake == c.stake, "has a different stake"),
        (chain.token == c.token, "uses a different token (USDC expected)"),
        (chain.oracle == oracle, "names a different oracle (Reflector XLM expected)"),
        (chain.status == 0, "is not open"),
    ];
    match checks.iter().find(|(ok, _)| !ok) {
        Some((_, why)) => Err(why),
        None => Ok(()),
    }
}

pub(crate) async fn pause(secs: u64) {
    tokio::time::sleep(Duration::from_secs(secs)).await
}

/// Takes a session from its opening on Stellar to a signed result.
pub async fn run(s: Arc<AppState>, e: Arc<Enclave>, cell: Arc<Mutex<Cell>>) {
    let hub = digest::contract_id_bytes(&s.cfg.hub).unwrap();
    let feed = digest::contract_id_bytes(&s.cfg.oracle).unwrap();
    let (number, round, market, ticks) = {
        let c = cell.lock().unwrap();
        (c.number.unwrap(), c.beacon_round, c.market, c.app.every().is_some())
    };
    let enclave = hex::encode(e.keys.ed_public);
    let oracle = ticks.then(|| (s.cfg.oracle.clone(), s.cfg.oracle_asset.clone()));
    let poll = if market { s.cfg.timing.batch_secs.min(4) } else { 2 };

    // 1. on Stellar, with every stake
    loop {
        pause(poll).await;
        let chain = match s.rpc.get_session(&hub, number).await {
            Ok(chain) => chain,
            Err(x) => {
                let mut c = cell.lock().unwrap();
                // once its drand number is out, nobody can open it any more: the opener may ask for new terms
                if !c.on_chain && x.to_string().contains("simulation failed") && now() > drand::round_time(round) + 10 {
                    c.beacon_round = 0;
                    c.tell_state();
                    return;
                }
                tracing::debug!("session {number}: {x}");
                continue;
            }
        };
        let mut c = cell.lock().unwrap();
        if !c.on_chain {
            if let Err(why) = agrees(&c, &chain, &enclave, oracle.clone()) {
                return c.fail(format!("the session on Stellar {why}"));
            }
            c.on_chain = true;
            c.phase = Phase::Deposits;
        }
        c.timeout_at = chain.timeout_at;
        let news = c.deposited != chain.deposited;
        c.deposited = chain.deposited;
        if chain.status != 0 || now() >= c.ends_at() {
            return c.fail("the session closed or ran out of time on chain before trading started");
        }
        if c.deposited.iter().all(|d| *d) {
            if market {
                c.phase = Phase::Beacon;
            }
            break;
        }
        if market || news {
            c.tell_state();
        }
    }
    if market {
        cell.lock().unwrap().tell_state();
        number_of(&s, &cell, round).await;
    }
    let decimals = match ticks {
        true => match s.rpc.oracle_decimals(&feed).await {
            Ok(d) => d,
            Err(x) => return cell.lock().unwrap().fail(format!("oracle unreadable: {x}")),
        },
        false => 0,
    };

    // 2. the app
    blocking(&cell, move |c| {
        c.phase = Phase::Running;
        c.tell_state();
        let app = &mut c.app;
        match guard(|| watch::through(&c.window, || app.on_start(number))) {
            Ok(say) => c.deliver(say),
            Err(why) => c.fail(why),
        }
    })
    .await;
    loop {
        let (wake, ends, over) = {
            let c = cell.lock().unwrap();
            if c.phase == Phase::Failed {
                return;
            }
            (c.wake.clone(), c.ends_at(), c.finished())
        };
        if over || now() >= ends {
            break;
        }
        let wait = if ticks { s.cfg.timing.batch_secs } else { ends - now() };
        tokio::select! {
            _ = pause(wait) => {}
            _ = wake.notified() => continue,
        }
        if !ticks || now() >= ends {
            continue;
        }
        let mark = match s.rpc.oracle_last(&feed, &s.cfg.oracle_asset).await {
            Ok(m) => m,
            Err(x) => {
                tracing::warn!("oracle: {x}");
                continue;
            }
        };
        let price = price_to_micro(mark.price, decimals);
        if pace::SLOW && cell.lock().unwrap().app.as_perps().is_some_and(|p| p.idle(price)) {
            continue;
        }
        let latest = drand::round_at(now()).saturating_sub(1);
        let (drand_round, randomness) = match drand::fetch(&s.http, latest).await {
            Ok((r, rnd)) => (r.round, rnd),
            Err(x) => {
                tracing::warn!("drand {latest}: {x}");
                continue;
            }
        };
        let nonce = s.rpc.get_session(&hub, number).await.map(|c| c.nonce).unwrap_or(0) + 1;
        let (e2, s2) = (e.clone(), s.clone());
        let tick = Tick { mark, price, drand_round, randomness, last: false };
        calculate(&cell, move |app| app.on_tick(&tick), move |c, said, ms| match said {
            Ok(say) => {
                let signed = checkpoint(&s2, &e2, c, mark, nonce);
                c.window.signed("match", &signed);
                c.checkpoint = Some(signed);
                c.deliver(say);
                if c.app.as_perps().and_then(|p| p.market()?.batches.last()).is_some_and(|b| b.cleared) {
                    pace::note(ms);
                }
            }
            Err(why) => c.fail(why),
        })
        .await;
    }

    // 3. the end: the random number nobody could know, the last price, the payouts, two signatures
    {
        let mut c = cell.lock().unwrap();
        c.phase = Phase::Drawing;
        c.tell_state();
    }
    number_of(&s, &cell, round).await;
    let mark = loop {
        if !ticks {
            break Mark::default();
        }
        match s.rpc.oracle_last(&feed, &s.cfg.oracle_asset).await {
            Ok(m) => break m,
            Err(x) => tracing::warn!("oracle: {x}"),
        }
        pause(2).await;
    };
    let nonce = loop {
        match s.rpc.get_session(&hub, number).await {
            Ok(c) => break c.nonce + 1,
            Err(x) => tracing::warn!("session {number}: {x}"),
        }
        pause(2).await;
    };
    let (e2, s2) = (e.clone(), s.clone());
    let randomness = {
        let c = cell.lock().unwrap();
        final_randomness(&c.seed, &c.drand.unwrap())
    };
    let end = move |app: &mut dyn App| {
        if ticks {
            app.on_tick(&Tick { mark, price: price_to_micro(mark.price, decimals), drand_round: round, randomness, last: true });
        }
        app.finish(randomness)
    };
    calculate(&cell, end, move |c, end, _| {
        let (payouts, say) = match end {
            Ok(x) => x,
            Err(why) => return c.fail(why),
        };
        if let Err(why) = adds_up(&payouts, c.players.len(), c.stake) {
            return c.fail(why);
        }
        c.outcome = Some((payouts, mark));
        let signed = sign(&s2, &e2, c, nonce);
        c.window.signed("payout", &signed);
        c.settlement = Some(signed);
        c.deliver(say);
        c.phase = Phase::Signed;
        c.tell_state();
    })
    .await;
}

/// The machine's secret from before the start, hashed with drand's number: no player knows it before the end, and the machine
/// could not choose it, because the secret's hash was on Stellar first.
pub fn final_randomness(seed: &[u8; 32], drand: &[u8; 32]) -> [u8; 32] {
    digest::sha256(&[seed, drand])
}

/// What a session commits to on Stellar before the stakes move: s = H(secret), or H(domain, s, code) for an app that was handed in.
pub fn commitment(seed_hash: &[u8; 32], code: Option<&Code>) -> [u8; 32] {
    code.map_or(*seed_hash, |code| digest::sha256(&[b"lathra/seed/v2", seed_hash, code]))
}

/// And at the end: r0 = H(domain, session), r(i+1) = H(r(i), log(i)). An app that was handed in has its code in r0.
pub fn log_root(session: u64, code: Option<&Code>, log: &[[u8; 32]]) -> [u8; 32] {
    let first = match code {
        None => digest::sha256(&[b"lathra/log/v1", &session.to_be_bytes()]),
        Some(code) => digest::sha256(&[b"lathra/log/v2", &session.to_be_bytes(), code]),
    };
    log.iter().fold(first, |r, h| digest::sha256(&[&r, h]))
}

/// The contract refuses anything else, so nothing else is ever signed.
pub fn adds_up(payouts: &[i128], players: usize, stake: i128) -> Result<(), String> {
    let pot = stake * players as i128;
    if payouts.len() != players || payouts.iter().any(|p| !(0..=pot).contains(p)) || payouts.iter().sum::<i128>() != pot {
        return Err("the app's payouts do not add up to the pot, so nothing is signed: the stakes go back when the time is over".into());
    }
    Ok(())
}

/// Heavy work on a session, off the async threads.
pub(crate) async fn blocking(cell: &Arc<Mutex<Cell>>, work: impl FnOnce(&mut Cell) + Send + 'static) {
    let cell = cell.clone();
    let _ = tokio::task::spawn_blocking(move || work(&mut cell.lock().unwrap())).await;
}

/// `work` by the app itself, off the async threads, then `then` with what it said and the milliseconds it took. On encrypted accounts
/// that takes seconds or minutes, and nobody should stand before a locked session for so long: the app leaves a copy of itself there.
async fn calculate<T: 'static>(
    cell: &Arc<Mutex<Cell>>,
    work: impl FnOnce(&mut dyn App) -> T + Send + 'static,
    then: impl FnOnce(&mut Cell, Result<T, String>, u64) + Send + 'static,
) {
    let own = cell.clone();
    let done = tokio::task::spawn_blocking(move || {
        let began = Instant::now();
        let ms = || began.elapsed().as_millis() as u64;
        let mut c = own.lock().unwrap();
        let copy = c.app.as_perps().filter(|_| pace::SLOW).cloned();
        let Some(copy) = copy else {
            let app = &mut c.app;
            let made = guard(|| work(app.as_mut()));
            return then(&mut c, made, ms());
        };
        let mut app = std::mem::replace(&mut c.app, Box::new(copy));
        c.calculating = Some(began);
        c.tell_progress();
        let window = c.window.clone();
        drop(c);
        window.begin();
        let made = guard(|| watch::through(&window, || work(app.as_mut())));
        let mut c = own.lock().unwrap();
        c.app = app;
        c.calculating = None;
        then(&mut c, made, ms());
        window.end(ms());
        c.back.notify_waiters();
    });
    tokio::pin!(done);
    if pace::SLOW {
        let window = cell.lock().unwrap().window.clone();
        let mut beats = tokio::time::interval(Duration::from_millis(watch::BEAT));
        for n in 1u64.. {
            tokio::select! {
                _ = &mut done => return,
                _ = beats.tick() => window.beat(),
            }
            // a line that says nothing for minutes looks dead, to the page and to every proxy on the way
            if n % (20_000 / watch::BEAT) == 0 {
                cell.lock().unwrap().tell_progress();
            }
        }
    }
    let _ = done.await;
}

/// Waits for the session's own drand number.
async fn number_of(s: &AppState, cell: &Arc<Mutex<Cell>>, round: u64) {
    while cell.lock().unwrap().drand.is_none() {
        pause((drand::round_time(round) + 2).saturating_sub(now())).await;
        match drand::fetch(&s.http, round).await {
            Ok((_, r)) => cell.lock().unwrap().drand = Some(r),
            Err(x) => {
                tracing::warn!("drand round {round}: {x}");
                pause(2).await;
            }
        }
    }
}

fn root(c: &Cell) -> [u8; 32] {
    c.app.state_root().unwrap_or_else(|| log_root(c.number.unwrap(), c.code.as_ref(), &c.log))
}

/// Every batch of a market yields a checkpoint anybody may post, at the chain's next nonce.
fn checkpoint(s: &AppState, e: &Enclave, c: &Cell, mark: Mark, nonce: u64) -> Value {
    let (number, root, deadline) = (c.number.unwrap(), root(c), now() + 600);
    let d = digest::checkpoint_digest(&s.ctx(), number, nonce, deadline, &root, &mark);
    let sig = e.keys.sign_hybrid(&d);
    json!({
        "sessionId": number.to_string(), "nonce": nonce, "deadline": deadline, "stateRoot": hex::encode(root),
        "mark": { "price": mark.price.to_string(), "timestamp": mark.timestamp },
        "digest": hex::encode(d), "signature": hex::encode(sig.ed), "pqSignature": hex::encode(&sig.pq),
    })
}

/// Signs SessionHub.settle at `nonce`, with ed25519 and ML-DSA-65. Amounts in stroops: `server.rs` turns them into tokens.
pub fn sign(s: &AppState, e: &Enclave, c: &Cell, nonce: u64) -> Value {
    let (payouts, mark) = c.outcome.as_ref().unwrap();
    let (number, root, drand, deadline) = (c.number.unwrap(), root(c), c.drand.unwrap(), now() + 900);
    let d = digest::settle_digest(&s.ctx(), number, nonce, deadline, &root, mark, &drand, payouts);
    let sig = e.keys.sign_hybrid(&d);
    json!({
        "sessionId": number.to_string(),
        "payouts": payouts.iter().map(|p| p.to_string()).collect::<Vec<_>>(),
        "stateRoot": hex::encode(root),
        "nonce": nonce,
        "deadline": deadline,
        "mark": { "price": mark.price.to_string(), "timestamp": mark.timestamp },
        "beaconRound": c.beacon_round,
        "randomness": hex::encode(drand),
        "digest": hex::encode(d),
        "signature": hex::encode(sig.ed),
        "pqSignature": hex::encode(&sig.pq),
        "enclaveKey": hex::encode(e.keys.ed_public),
    })
}
