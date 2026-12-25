//! A window onto the encrypted accounts while a match runs on them: what a sealed order looks like as it arrives, the ciphertexts before
//! and after, each step with the time it really took, and everything that is opened on the way. It reads and tells. Nothing here
//! changes a number, a decision or an answer.
//!
//! Only the practice build with encrypted accounts has it (`HERE`); anywhere else these functions do nothing. It goes out on a trader's
//! own sealed line, once they ask for it (`{ "type": "watch" }`), and it differs by who looks:
//!
//! - of your own account you see the steps and the answers;
//! - of the other trader's you see ciphertext, its size and hash, and that something is being calculated for so long. Not what, and
//!   never an answer;
//! - with more than two traders nothing about the others goes out at all: which ciphertext changed would say who traded.
use serde_json::Value;

/// Is there a window in this build?
pub const HERE: bool = cfg!(all(feature = "fhe", feature = "practice"));

#[cfg(all(feature = "fhe", feature = "practice"))]
pub use here::*;
#[cfg(not(all(feature = "fhe", feature = "practice")))]
pub use nowhere::*;

/// So many bytes of a ciphertext are shown.
#[cfg(all(feature = "fhe", feature = "practice"))]
const PIECE: usize = 32;

#[cfg(all(feature = "fhe", feature = "practice"))]
mod here {
    use std::{
        cell::RefCell,
        sync::{Arc, Mutex},
        time::{Instant, SystemTime, UNIX_EPOCH},
    };

    use serde_json::json;
    use tokio::sync::mpsc::UnboundedSender;

    use super::{Value, PIECE};
    use crate::{accounts::Account, fhe::ct_digest, keys::OrderEnvelope};

    #[derive(Default)]
    struct Seat {
        lines: Vec<UnboundedSender<String>>,
        /// since the last match but one ended: who comes in the middle sees what they missed
        log: Vec<String>,
        /// so much of it was there when the last match ended
        ended: usize,
    }

    /// One session's window.
    pub struct Window(Mutex<Vec<Seat>>);

    impl Window {
        pub fn new(seats: usize) -> Arc<Self> {
            Arc::new(Window(Mutex::new((0..seats).map(|_| Seat::default()).collect())))
        }

        /// From now on `line` hears what the trader in this seat may see, after what it has missed of this match.
        pub fn listen(&self, seat: usize, line: UnboundedSender<String>) {
            let mut seats = self.0.lock().unwrap();
            let s = &mut seats[seat];
            for m in &s.log {
                let _ = line.send(m.clone());
            }
            s.lines.push(line);
        }

        fn tell(&self, of: Option<usize>, what: &str, mine: Value, theirs: Option<Value>) {
            let mut seats = self.0.lock().unwrap();
            let two = seats.len() == 2;
            for (i, s) in seats.iter_mut().enumerate() {
                let (who, more) = match of {
                    Some(o) if o != i => match &theirs {
                        Some(v) if two => ("other", v),
                        _ => continue,
                    },
                    Some(_) => ("you", &mine),
                    None => ("all", &mine),
                };
                let mut msg = json!({ "type": "watch", "what": what, "who": who, "at": now_ms() });
                msg.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
                let msg = msg.to_string();
                s.lines.retain(|l| l.send(msg.clone()).is_ok());
                s.log.push(msg);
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
            for s in self.0.lock().unwrap().iter_mut() {
                s.log.drain(..s.ended);
                s.ended = 0;
            }
            self.tell(None, "begin", json!({}), None);
        }
        pub fn end(&self, ms: u64) {
            self.tell(None, "end", json!({ "ms": ms }), None);
            for s in self.0.lock().unwrap().iter_mut() {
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

    /// A step that ends in a yes or a no, opened because the match depends on it. Only the account's own trader hears which. The other
    /// one hears that there was an answer: lines that carry as many messages say nothing to whoever passes them on.
    pub fn ask(seat: usize, name: &str, work: impl FnOnce() -> bool) -> bool {
        let yes = step(seat, name, work);
        tell(Some(seat), "opened", json!({ "of": name, "yes": yes }), Some(json!({ "of": "answer" })));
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

#[cfg(not(all(feature = "fhe", feature = "practice")))]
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

#[cfg(all(test, feature = "fhe", feature = "practice"))]
mod tests {
    use serde_json::json;
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    use super::*;
    use crate::keys::OrderEnvelope;

    fn heard(rx: &mut UnboundedReceiver<String>) -> Vec<Value> {
        std::iter::from_fn(|| rx.try_recv().ok()).map(|m| serde_json::from_str(&m).unwrap()).collect()
    }
    fn a_match(w: &std::sync::Arc<Window>) {
        w.begin();
        through(w, || {
            assert!(ask(0, "margin", || true));
            assert!(!ask(1, "closing", || false));
            step(1, "fill", || ());
            opened(1, "account");
        });
        w.end(7);
    }

    #[test]
    fn the_other_traders_steps_and_answers_stay_untold() {
        let w = Window::new(2);
        let (tx, mut rx) = unbounded_channel();
        w.listen(0, tx);
        a_match(&w);
        let all = heard(&mut rx);
        let mine: Vec<&Value> = all.iter().filter(|m| m["who"] == "you").collect();
        assert_eq!(mine.len(), 3);
        assert_eq!((&mine[2]["of"], &mine[2]["yes"]), (&json!("margin"), &json!(true)));
        let theirs: Vec<&Value> = all.iter().filter(|m| m["who"] == "other").collect();
        // two steps begin and end, one of them has an answer, and the account is opened for its own trader
        assert_eq!(theirs.len(), 6);
        for m in theirs {
            assert!(m.get("step").is_none() && m.get("yes").is_none(), "{m}");
        }
        assert!(!all.iter().any(|m| m["who"] == "other" && m["of"] == "closing"));
    }

    #[test]
    fn with_three_traders_nothing_about_the_others_goes_out() {
        let w = Window::new(3);
        let (tx, mut rx) = unbounded_channel();
        w.listen(2, tx);
        w.arrived(0, &OrderEnvelope { eph: [1; 32], nonce: [2; 12], ct: vec![3; 90] });
        a_match(&w);
        let whats: Vec<Value> = heard(&mut rx).into_iter().map(|m| m["what"].clone()).collect();
        assert_eq!(whats, ["begin", "end"]);
    }

    #[test]
    fn who_comes_in_the_middle_hears_this_match_and_not_the_one_before() {
        let w = Window::new(2);
        a_match(&w);
        w.arrived(0, &OrderEnvelope { eph: [1; 32], nonce: [2; 12], ct: vec![3; 90] });
        w.begin();
        let (tx, mut rx) = unbounded_channel();
        w.listen(0, tx);
        let all = heard(&mut rx);
        assert_eq!(all.iter().map(|m| m["what"].as_str().unwrap()).collect::<Vec<_>>(), ["arrived", "begin"]);
        assert_eq!((&all[0]["bytes"], all[0]["piece"].as_str().unwrap().len()), (&json!(134), 64));
    }
}
