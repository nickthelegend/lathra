//! Lathra sequencer: the private perps engine that runs inside an Intel TDX
//! confidential VM (Phala dstack). See README and docs/SECURITY.md.

#[cfg(not(any(feature = "fhe", feature = "practice")))]
compile_error!("the attested sequencer needs the `fhe` feature; only the `practice` venue may be built without it");

pub mod accounts;
pub mod chain;
pub mod digest;
pub mod drand;
#[cfg(feature = "fhe")]
pub mod fhe;
pub mod keys;
pub mod perps;
#[cfg(not(feature = "fhe"))]
pub mod plain;
#[cfg(feature = "practice")]
pub mod practice;
pub mod server;
pub mod tee;
