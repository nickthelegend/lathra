//! What an app on Lathra is: three functions. Everything else (seats, stakes, sealed messages, who may read what, the clock, fair
//! randomness, the two signatures) is the same for every app and lives in `session.rs`.
//!
//! ```
//! use lathra_sequencer::{json, App, Say, Value};
//!
//! /// Everybody sends one number. The highest takes the pot.
//! struct High { sent: Vec<Option<u64>>, stake: i128 }
//!
//! impl App for High {
//!     fn open(_params: &Value, players: usize, stake: i128) -> Result<Self, String> {
//!         Ok(High { sent: vec![None; players], stake })
//!     }
//!     fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String> {
//!         self.sent[from] = Some(msg["number"].as_u64().ok_or("send a number")?);
//!         let say = Say::all(json!({ "type": "sent", "seat": from }));
//!         Ok(if self.sent.iter().all(Option::is_some) { say.done() } else { say })
//!     }
//!     fn finish(&mut self, _randomness: [u8; 32]) -> (Vec<i128>, Say) {
//!         let best = (0..self.sent.len()).max_by_key(|&i| self.sent[i]).unwrap();
//!         let mut pay = vec![0; self.sent.len()];
//!         pay[best] = self.stake * self.sent.len() as i128;
//!         (pay, Say::all(json!({ "type": "won", "seat": best })))
//!     }
//! }
//! ```
use std::{collections::BTreeMap, path::PathBuf, time::Duration};

pub use lathra_app::{amount, json, text, Say, To, Value};

use crate::{
    digest::Mark,
    hosted::{address, Code, Shelf},
};

pub trait App: Send {
    /// A new session: the opener's `params`, how many players, and what each of them stakes, in stroops (`amount`, `text`).
    /// An `Err` refuses it, before any money moves.
    fn open(params: &Value, players: usize, stake: i128) -> Result<Self, String>
    where
        Self: Sized;

    /// A message of the player in seat `from`, already opened. Answers what each player may see now. Nobody sees anything else.
    /// An `Err` goes to the sender only, and the message counts as never sent.
    fn on_message(&mut self, from: usize, msg: &Value) -> Result<Say, String>;

    /// The end. `randomness` is new to everybody: a secret from before the start, hashed with a drand number. Answers what each seat
    /// gets, in stroops, which must add up to `players * stake`, and what to say at the end.
    fn finish(&mut self, randomness: [u8; 32]) -> (Vec<i128>, Say);

    /// The stakes are in and messages are welcome. `session` is its number on Stellar.
    fn on_start(&mut self, _session: u64) -> Say {
        Say::nothing()
    }

    // ---- only for an app that lives by a price: Private perps

    /// How often it wants a price and a random number.
    fn every(&self) -> Option<Duration> {
        None
    }
    fn on_tick(&mut self, _tick: &Tick) -> Say {
        Say::nothing()
    }
    /// What a player sees who comes (back) to the session. `None`: everything they were told, once more.
    fn on_join(&mut self, _player: usize) -> Option<Say> {
        None
    }
    /// What the settlement commits to on Stellar. `None`: the log of all sealed messages.
    fn state_root(&self) -> Option<[u8; 32]> {
        None
    }
    /// What an app that was handed in is: the sha256 of its wasm. The machine signs it with the result.
    fn code(&self) -> Option<Code> {
        None
    }
    #[doc(hidden)]
    fn as_sealed(&mut self) -> Option<&mut crate::apps::auction::Sealed> {
        None
    }
    #[doc(hidden)]
    fn as_perps(&self) -> Option<&crate::apps::perps::Perps> {
        None
    }
}

/// The oracle's price and a drand number, for `App::on_tick`.
#[derive(Debug, Clone, Copy)]
pub struct Tick {
    /// as the oracle stores it: the contract compares the settlement with it
    pub mark: Mark,
    /// micro-USD
    pub price: i64,
    pub drand_round: u64,
    pub randomness: [u8; 32],
    /// the price the session ends at; `finish` comes next
    pub last: bool,
}

type Open = Box<dyn Fn(&Value, usize, i128) -> Result<Box<dyn App>, String> + Send + Sync>;

/// The apps a server runs: its own by name, and with `taking` also those somebody hands it, by address (`hosted.rs`).
#[derive(Default)]
pub struct Apps {
    own: BTreeMap<String, Open>,
    handed_in: Option<Shelf>,
}

impl Apps {
    pub fn new() -> Self {
        Apps::default()
    }
    /// The three that come with Lathra, and whatever is handed in. `LATHRA_APPS_DIR`: the folder where that stays.
    pub fn lathra() -> Self {
        use crate::apps::{auction::Auction, perps::Perps, rps::Rps};
        let dir = std::env::var_os("LATHRA_APPS_DIR").map(PathBuf::from);
        Apps::new().with::<Perps>("perps").with::<Auction>("auction").with::<Rps>("rps").taking(dir)
    }
    pub fn with<A: App + 'static>(mut self, name: &str) -> Self {
        assert!(
            !name.is_empty() && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
            "an app's name is part of an address: a-z, 0-9 and -"
        );
        self.own.insert(name.into(), Box::new(|p, n, s| Ok(Box::new(A::open(p, n, s)?))));
        self
    }
    /// Takes apps from anybody who can reach this server. They stay in `dir`, or else until it stops.
    pub fn taking(mut self, dir: Option<PathBuf>) -> Self {
        let shelf = Shelf::new(dir.clone()).unwrap_or_else(|e| panic!("Setup required: the folder for apps, {dir:?}: {e}"));
        self.handed_in = Some(shelf);
        self
    }
    pub fn names(&self) -> Vec<&str> {
        self.own.keys().map(String::as_str).collect()
    }
    pub fn hand_in(&self, wasm: &[u8]) -> Result<Code, String> {
        self.handed_in.as_ref().ok_or("this server runs its own apps only")?.hand_in(wasm)
    }
    pub fn has(&self, name: &str) -> bool {
        self.own.contains_key(name) || address(name).zip(self.handed_in.as_ref()).is_some_and(|((_, code), shelf)| shelf.get(&code).is_some())
    }
    pub fn open(&self, name: &str, params: &Value, players: usize, stake: i128) -> Result<Box<dyn App>, String> {
        if let Some(open) = self.own.get(name) {
            return open(params, players, stake);
        }
        match address(name).zip(self.handed_in.as_ref()) {
            Some(((_, code), shelf)) => Ok(Box::new(shelf.open(code, params, players, stake)?)),
            None => Err(format!("this server has no app called {name:.40}")),
        }
    }
}
