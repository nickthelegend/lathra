//! A window onto the encrypted accounts while a match runs on them: what a sealed order looks like as it arrives, the ciphertexts before
//! and after, each step with the time it really took, and everything that is opened on the way. It reads and tells. Nothing here
//! changes a number, a decision or an answer.
//!
//! Only a build with encrypted accounts has it (`HERE`); anywhere else these functions do nothing. It goes out on a trader's own sealed
//! line, once they ask for it (`{ "type": "watch" }`):
//!
//! - It is about the trader's own account: its ciphertexts, its steps, what is opened.
//! - Of anybody else it says nothing. Which steps run for them, and for how long, would say that they ordered, and how much there was to
//!   check. A trader can let the other one see that too (`{ "type": "show" }`), as our bot does on the practice venue. Then there is
//!   ciphertext, and that something was calculated for so long. Not what, and never an answer.
//! - While a match runs, every line gets one piece at every beat, with news in it or without: whoever passes the lines on counts the
//!   same on each, and learns nothing about who had how much to calculate.
use serde_json::Value;

/// Is there a window in this build?
pub const HERE: bool = cfg!(feature = "fhe");
/// How often a line gets its news while a match runs, in milliseconds.
pub const BEAT: u64 = 500;

#[cfg(feature = "fhe")]
pub use here::*;
#[cfg(not(feature = "fhe"))]
pub use nowhere::*;

/// So many bytes of a ciphertext are shown.
#[cfg(feature = "fhe")]
const PIECE: usize = 32;

#[cfg(feature = "fhe")]
mod here {
    use std::{
        cell::RefCell,
        sync::{Arc, Mutex},
        time::{Instant, SystemTime, UNIX_EPOCH},
    };

    use serde_json::json;
    use tokio::sync::mpsc::UnboundedSender;

    use super::{Value, PIECE};
    use crate::{
        accounts::Account,
        fhe::ct_digest,
        keys::{OrderEnvelope, ANSWER},
    };

    #[derive(Default)]
    struct Seat {
        /// each line of this trader's, and how much of `log` it has
        lines: Vec<(UnboundedSender<String>, usize)>,
        /// since the last match but one ended: who comes in the middle sees what they missed
        log: Vec<String>,
        /// so much of it was there when the last match ended
        ended: usize,
        /// this trader shows the others their account, as ciphertext
        shown: bool,
    }

    impl Seat {
        /// One piece for every line, with as much news as fits.
        fn piece(&mut self) {
            let log = &self.log;
            self.lines.retain_mut(|(line, heard)| {
                let (from, mut size) = (*heard, 30);
                while let Some(m) = log.get(*heard).filter(|m| *heard == from || size + m.len() < ANSWER) {
                    size += m.len() + 1;
                    *heard += 1;
                }
                line.send(format!(r#"{{"type":"watch","news":[{}]}}"#, log[from..*heard].join(","))).is_ok()
            });
        }
        /// All of it at once.
        fn rest(&mut self) {
            while self.lines.iter().any(|(_, heard)| *heard < self.log.len()) {
                self.piece();
            }
        }
    }

    #[derive(Default)]
    struct Seats {
        all: Vec<Seat>,
        /// a match runs: news waits for the next beat
        busy: bool,
    }

    /// One session's window.
    pub struct Window(Mutex<Seats>);

    impl Window {
        pub fn new(seats: usize) -> Arc<Self> {
            Arc::new(Window(Mutex::new(Seats { all: (0..seats).map(|_| Seat::default()).collect(), busy: false })))
        }

        /// From now on `line` hears what the trader in this seat may see, after what it has missed of this match.
        pub fn listen(&self, seat: usize, line: UnboundedSender<String>) {
            let mut seats = self.0.lock().unwrap();
            let busy = seats.busy;
            let s = &mut seats.all[seat];
            s.lines.push((line, 0));
            if !busy {
                s.rest();
            }
        }
        /// The trader in this seat lets the other one see their ciphertexts, and how long is calculated on them.
        pub fn show(&self, seat: usize) {
            self.0.lock().unwrap().all[seat].shown = true;
        }

        fn tell(&self, of: Option<usize>, what: &str, mine: Value, theirs: Option<Value>) {
            let mut seats = self.0.lock().unwrap();
            let busy = seats.busy;
            // with more than two, which ciphertext changed would say who traded
            let shown = seats.all.len() == 2 && of.is_some_and(|o| seats.all[o].shown);
            for (i, s) in seats.all.iter_mut().enumerate() {
                let (who, more) = match of {
                    Some(o) if o != i => match &theirs {
                        Some(v) if shown => ("other", v),
                        _ => continue,
                    },
                    Some(_) => ("you", &mine),
                    None => ("all", &mine),
                };
                let mut msg = json!({ "what": what, "who": who, "at": now_ms() });
                msg.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
                s.log.push(msg.to_string());
                if !busy {
                    s.rest();
                }
            }
        }
        /// To be called every `BEAT` while a match runs.
        pub fn beat(&self) {
            let mut seats = self.0.lock().unwrap();
            if seats.busy {
                seats.all.iter_mut().for_each(Seat::piece);
            }
        }

        /// A sealed order has come in. Nobody has opened it yet.
        pub fn arrived(&self, seat: usize, e: &OrderEnvelope) {
            let v = json!({ "bytes": e.eph.len() + e.nonce.len() + e.ct.len(), "piece": hex::encode(&e.ct[..e.ct.len().min(PIECE)]) });
            self.tell(Some(seat), "arrived", v.clone(), Some(v));
        }
        /// And now this process has: orders are matched in the open, in here.
        pub fn opened_order(&self, seat: usize) {
            self.tell(Some(seat), "opened", json!({ "of": "order" }), Some(json!({ "of": "order" })));
        }
        pub fn begin(&self) {
            let mut seats = self.0.lock().unwrap();
            for s in seats.all.iter_mut() {
                s.log.drain(..s.ended);
                s.lines.iter_mut().for_each(|(_, heard)| *heard -= s.ended);
                s.ended = 0;
            }
            seats.busy = true;
            drop(seats);
            self.tell(None, "begin", json!({}), None);
        }
        pub fn end(&self, ms: u64) {
            self.tell(None, "end", json!({ "ms": ms }), None);
            let mut seats = self.0.lock().unwrap();
            seats.busy = false;
            for s in seats.all.iter_mut() {
                s.rest();
                s.ended = s.log.len();
            }
        }
        /// What the two signatures stand under. All of it is public.
        pub fn signed(&self, of: &str, r: &Value) {
            let piece = |k: &str| r[k].as_str().unwrap_or("").chars().take(2 * PIECE).collect::<String>();
            let bytes = |k: &str| r[k].as_str().unwrap_or("").len() / 2;
            let v = json!({
                "of": of, "root": r["stateRoot"],
                "signature": piece("signature"), "bytes": bytes("signature"),
                "pqSignature": piece("pqSignature"), "pqBytes": bytes("pqSignature"),
            });
            self.tell(None, "signed", v, None);
        }
    }

    fn now_ms() -> u64 {
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
    }

    thread_local! {
        /// the window of the session this thread calculates for
        static ON: RefCell<Option<Arc<Window>>> = const { RefCell::new(None) };
    }

    /// Does `work`, and tells `window` what happens in it.
    pub fn through<T>(window: &Arc<Window>, work: impl FnOnce() -> T) -> T {
        struct Off;
        impl Drop for Off {
            fn drop(&mut self) {
                ON.with(|w| w.borrow_mut().take());
            }
        }
        ON.with(|w| *w.borrow_mut() = Some(window.clone()));
        let _off = Off;
        work()
    }

    fn tell(of: Option<usize>, what: &str, mine: Value, theirs: Option<Value>) {
        if let Some(w) = ON.with(|w| w.borrow().clone()) {
            w.tell(of, what, mine, theirs);
        }
    }

    /// One step on the account in this seat: that it starts, and how long it took.
    pub fn step<T>(seat: usize, name: &str, work: impl FnOnce() -> T) -> T {
        tell(Some(seat), "step", json!({ "step": name }), Some(json!({})));
        let t = Instant::now();
        let made = work();
        let ms = t.elapsed().as_millis() as u64;
        tell(Some(seat), "took", json!({ "step": name, "ms": ms }), Some(json!({ "ms": ms })));
        made
    }

    /// A step that ends in a yes or a no, opened because the match depends on it. Only the account's own trader hears of it.
    pub fn ask(seat: usize, name: &str, work: impl FnOnce() -> bool) -> bool {
        let yes = step(seat, name, work);
        tell(Some(seat), "opened", json!({ "of": name, "yes": yes }), None);
        yes
    }

    /// Numbers of this seat's account that were decrypted, and what for.
    pub fn opened(seat: usize, of: &str) {
        tell(Some(seat), "opened", json!({ "of": of }), Some(json!({ "of": of })));
    }

    /// Every account as it stands in memory.
    pub fn accounts(when: &str, all: &[Account]) {
        if ON.with(|w| w.borrow().is_none()) {
            return;
        }
        for (seat, a) in all.iter().enumerate() {
            let sealed = |ct| {
                let bytes = bincode::serialize(ct).expect("ciphertexts serialise");
                // It is 32 blocks, and each starts with its format's own lengths, the same in every ciphertext. This is out of the
                // middle of the 17th, from the numbers themselves
                let mid = bytes.len() / 2 + bytes.len() / 64;
                json!({ "bytes": bytes.len(), "piece": hex::encode(&bytes[mid..mid + PIECE]), "hash": hex::encode(ct_digest(ct)) })
            };
            let v = json!({ "when": when, "position": sealed(&a.pos), "cost": sealed(&a.cost), "cash": sealed(&a.cash) });
            tell(Some(seat), "account", v.clone(), Some(v));
        }
    }
}

#[cfg(not(feature = "fhe"))]
mod nowhere {
    use std::sync::Arc;

    use tokio::sync::mpsc::UnboundedSender;

    use super::Value;
    use crate::{accounts::Account, keys::OrderEnvelope};

    pub struct Window;
    impl Window {
        pub fn new(_seats: usize) -> Arc<Self> {
            Arc::new(Window)
        }
        pub fn listen(&self, _seat: usize, _line: UnboundedSender<String>) {}
        pub fn show(&self, _seat: usize) {}
        pub fn beat(&self) {}
        pub fn arrived(&self, _seat: usize, _e: &OrderEnvelope) {}
        pub fn opened_order(&self, _seat: usize) {}
        pub fn begin(&self) {}
        pub fn end(&self, _ms: u64) {}
        pub fn signed(&self, _of: &str, _r: &Value) {}
    }
    pub fn through<T>(_window: &Arc<Window>, work: impl FnOnce() -> T) -> T {
        work()
    }
    pub fn step<T>(_seat: usize, _name: &str, work: impl FnOnce() -> T) -> T {
        work()
    }
    pub fn ask(_seat: usize, _name: &str, work: impl FnOnce() -> bool) -> bool {
        work()
    }
    pub fn opened(_seat: usize, _of: &str) {}
    pub fn accounts(_when: &str, _all: &[Account]) {}
}

#[cfg(all(test, feature = "fhe"))]
mod tests {
    use serde_json::json;
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    use super::*;
    use crate::keys::{OrderEnvelope, ANSWER};

    /// The news in what came on a line, and in how many pieces.
    fn heard(rx: &mut UnboundedReceiver<String>) -> (Vec<Value>, usize) {
        let pieces: Vec<String> = std::iter::from_fn(|| rx.try_recv().ok()).collect();
        assert!(pieces.iter().all(|p| p.len() <= ANSWER));
        let news = pieces.iter().flat_map(|p| serde_json::from_str::<Value>(p).unwrap()["news"].as_array().unwrap().clone()).collect();
        (news, pieces.len())
    }
    fn order() -> OrderEnvelope {
        OrderEnvelope { eph: [1; 32], nonce: [2; 12], ct: vec![3; 90] }
    }
    /// Seat 1 has two orders to check, seat 0 one.
    fn a_match(w: &std::sync::Arc<Window>) {
        w.begin();
        through(w, || {
            assert!(ask(0, "margin", || true));
            assert!(ask(1, "margin", || true));
            w.beat();
            assert!(!ask(1, "closing", || false));
            step(1, "fill", || ());
            w.beat();
            opened(1, "account");
        });
        w.end(7);
    }

    #[test]
    fn nothing_about_a_person_goes_out_to_the_other() {
        let w = Window::new(2);
        let (tx, mut rx) = unbounded_channel();
        w.listen(0, tx);
        w.arrived(1, &order());
        w.opened_order(1);
        a_match(&w);
        let (all, _) = heard(&mut rx);
        assert!(all.iter().all(|m| m["who"] != "other"));
        let whats: Vec<&str> = all.iter().map(|m| m["what"].as_str().unwrap()).collect();
        assert_eq!(whats, ["begin", "step", "took", "opened", "end"]);
        assert_eq!((&all[3]["of"], &all[3]["yes"]), (&json!("margin"), &json!(true)));
    }

    #[test]
    fn every_line_gets_as_many_pieces_whoever_had_more_to_calculate() {
        let w = Window::new(2);
        let ((a, mut ra), (b, mut rb)) = (unbounded_channel(), unbounded_channel());
        w.listen(0, a);
        w.listen(1, b);
        a_match(&w);
        let ((few, n), (many, m)) = (heard(&mut ra), heard(&mut rb));
        assert!(few.len() < many.len());
        assert_eq!((n, m), (3, 3));
    }

    #[test]
    fn a_bot_that_shows_itself_is_seen_without_names_and_answers() {
        let w = Window::new(2);
        let (tx, mut rx) = unbounded_channel();
        w.listen(0, tx);
        w.show(1);
        a_match(&w);
        let theirs: Vec<Value> = heard(&mut rx).0.into_iter().filter(|m| m["who"] == "other").collect();
        // three steps begin and end, and the account is opened for its own trader
        assert_eq!(theirs.len(), 7);
        for m in theirs {
            assert!(m.get("step").is_none() && m.get("yes").is_none(), "{m}");
        }
        // it doesn't see the other one for it
        let (tx, mut rx) = unbounded_channel();
        w.listen(1, tx);
        assert!(heard(&mut rx).0.iter().all(|m| m["who"] != "other"));
    }

    #[test]
    fn with_three_traders_nothing_about_the_others_goes_out() {
        let w = Window::new(3);
        let (tx, mut rx) = unbounded_channel();
        w.listen(2, tx);
        w.show(0);
        w.show(1);
        w.arrived(0, &order());
        a_match(&w);
        let whats: Vec<Value> = heard(&mut rx).0.into_iter().map(|m| m["what"].clone()).collect();
        assert_eq!(whats, ["begin", "end"]);
    }

    #[test]
    fn who_comes_in_the_middle_hears_this_match_and_not_the_one_before() {
        let w = Window::new(2);
        a_match(&w);
        w.arrived(0, &order());
        w.begin();
        let (tx, mut rx) = unbounded_channel();
        w.listen(0, tx);
        w.beat();
        let (all, _) = heard(&mut rx);
        assert_eq!(all.iter().map(|m| m["what"].as_str().unwrap()).collect::<Vec<_>>(), ["arrived", "begin"]);
        assert_eq!((&all[0]["bytes"], all[0]["piece"].as_str().unwrap().len()), (&json!(134), 64));
    }
}
