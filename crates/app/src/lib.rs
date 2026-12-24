//! A private app for Lathra: three functions, compiled to one wasm file that you hand to a running server (docs/BUILD.md).
//!
//! ```
//! use lathra_app::{json, App, Say, Value};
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
//! lathra_app::app!(High);
//! ```
//!
//! The wasm has no imports: no clock, no network, no disk, no random numbers. What the three functions answer is all that ever
//! leaves it. A panic ends the session and the stakes go back, so answer a message you can't use with an `Err`.
pub use serde_json::{json, Value};

mod say;
#[doc(hidden)]
pub mod wire;
pub use say::{amount, text, Say, To};

pub trait App: Sized {
    /// A new session: the opener's `params`, how many players, and what each of them stakes, in stroops (`amount`, `text`).
    /// An `Err` refuses it, before any money moves.
    fn open(params: &Value, players: usize, stake: i128) -> Result<Self, String>;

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
}

/// Makes the wasm: `lathra_app::app!(YourApp);`, once.
#[macro_export]
macro_rules! app {
    ($app:ty) => {
        const _: () = {
            std::thread_local!(static APP: std::cell::RefCell<Option<$app>> = const { std::cell::RefCell::new(None) });
            #[unsafe(no_mangle)]
            extern "C" fn lathra_room(len: usize) -> usize {
                $crate::wire::room(len)
            }
            #[unsafe(no_mangle)]
            extern "C" fn lathra_v1() -> u64 {
                APP.with(|app| $crate::wire::call(&mut *app.borrow_mut()))
            }
        };
    };
}
