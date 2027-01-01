//! Private sessions for any Stellar app: the program that runs inside an Intel TDX
//! confidential VM (Phala dstack), or unattested on an ordinary computer. It takes
//! apps (`App`, three functions) and runs their sessions; Lathra's own are a sealed
//! auction, rock paper scissors and private perps. Yours: docs/BUILD.md. What is
//! protected from whom: docs/SECURITY.md.

pub mod accounts;
pub mod app;
pub mod apps;
mod boot;
pub mod chain;
pub mod digest;
pub mod drand;
#[cfg(feature = "fhe")]
pub mod fhe;
#[cfg(feature = "fhe")]
pub mod fhe_code;
pub mod hosted;
pub mod keys;
pub mod markets;
pub mod pace;
pub mod perps;
#[cfg(not(feature = "fhe"))]
pub mod plain;
#[cfg(feature = "practice")]
pub mod practice;
pub mod proven;
#[cfg(feature = "fhe")]
pub mod purse;
pub mod server;
pub mod session;
pub mod tee;
pub mod vrf;
pub mod watch;

pub use app::{amount, json, text, App, Apps, Say, Value};
pub use boot::run;
