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
use std::{collections::BTreeMap, time::Duration};

pub use serde_json::{json, Value};

use crate::digest::Mark;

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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum To {
    All,
    One(usize),
}

/// What an app says, and to whom.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Say {
    pub messages: Vec<(To, Value)>,
    pub over: bool,
}

impl Say {
    pub fn nothing() -> Self {
        Say::default()
    }
    pub fn all(msg: Value) -> Self {
        Say::nothing().and_all(msg)
    }
    /// For one player only. At most 4,000 bytes of JSON (`keys::ANSWER`): then every answer looks the same on its way.
    pub fn to(player: usize, msg: Value) -> Self {
        Say::nothing().and_to(player, msg)
    }
    pub fn and_all(mut self, msg: Value) -> Self {
        self.messages.push((To::All, msg));
        self
    }
    pub fn and_to(mut self, player: usize, msg: Value) -> Self {
        self.messages.push((To::One(player), msg));
        self
    }
    /// The app needs no more messages: `finish` comes next.
    pub fn done(mut self) -> Self {
        self.over = true;
        self
    }
}

/// "7.5" to 75000000 stroops. Whole tokens, up to 7 places.
pub fn amount(v: &Value) -> Result<i128, String> {
    let s = match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => return Err("an amount is text, like \"7.5\"".into()),
    };
    let (whole, frac) = s.split_once('.').unwrap_or((&s, ""));
    let digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    if !digits(whole) || whole.len() > 12 || frac.len() > 7 || (s.contains('.') && !digits(frac)) {
        return Err(format!("{s:.40} is not an amount: whole tokens with up to 7 places, like \"7.5\""));
    }
    Ok(whole.parse::<i128>().unwrap() * 10_000_000 + format!("{frac:0<7}").parse::<i128>().unwrap())
}

/// 75000000 stroops to "7.5".
pub fn text(stroops: i128) -> String {
    let (sign, v) = if stroops < 0 { ("-", -stroops) } else { ("", stroops) };
    let frac = format!("{:07}", v % 10_000_000);
    let frac = frac.trim_end_matches('0');
    format!("{sign}{}{}{frac}", v / 10_000_000, if frac.is_empty() { "" } else { "." })
}

type Open = Box<dyn Fn(&Value, usize, i128) -> Result<Box<dyn App>, String> + Send + Sync>;

/// The apps a server runs, by name.
#[derive(Default)]
pub struct Apps(BTreeMap<String, Open>);

impl Apps {
    pub fn new() -> Self {
        Apps::default()
    }
    /// The three that come with Lathra.
    pub fn lathra() -> Self {
        use crate::apps::{auction::Auction, perps::Perps, rps::Rps};
        Apps::new().with::<Perps>("perps").with::<Auction>("auction").with::<Rps>("rps")
    }
    pub fn with<A: App + 'static>(mut self, name: &str) -> Self {
        assert!(
            !name.is_empty() && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
            "an app's name is part of an address: a-z, 0-9 and -"
        );
        self.0.insert(name.into(), Box::new(|p, n, s| Ok(Box::new(A::open(p, n, s)?))));
        self
    }
    pub fn names(&self) -> Vec<&str> {
        self.0.keys().map(String::as_str).collect()
    }
    pub fn has(&self, name: &str) -> bool {
        self.0.contains_key(name)
    }
    pub fn open(&self, name: &str, params: &Value, players: usize, stake: i128) -> Result<Box<dyn App>, String> {
        self.0.get(name).ok_or_else(|| format!("this server has no app called {name:.40}"))?(params, players, stake)
    }
}
