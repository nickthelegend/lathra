//! Private sessions for any Stellar app: the program that runs inside an Intel TDX
//! confidential VM (Phala dstack), or unattested on an ordinary computer. It takes
//! apps (`App`, three functions) and runs their sessions; Lathra's own are a sealed
//! auction, rock paper scissors and private perps. Yours: docs/BUILD.md. What is
//! protected from whom: docs/SECURITY.md.

#[cfg(not(any(feature = "fhe", feature = "practice")))]
compile_error!("the attested sequencer needs the `fhe` feature; only the `practice` venue may be built without it");

pub mod accounts;
pub mod app;
pub mod apps;
mod boot;
pub mod chain;
pub mod digest;
pub mod drand;
#[cfg(feature = "fhe")]
pub mod fhe;
pub mod hosted;
pub mod keys;
pub mod markets;
pub mod perps;
#[cfg(not(feature = "fhe"))]
pub mod plain;
#[cfg(feature = "practice")]
pub mod practice;
pub mod server;
pub mod session;
pub mod tee;

pub use app::{amount, json, text, App, Apps, Say, Value};
pub use boot::run;
