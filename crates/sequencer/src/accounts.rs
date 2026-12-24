//! Where a trader's account lives while a market runs. `perps.rs` is written
//! once against this interface:
//!
//! - with the `fhe` feature an account is three tfhe-rs ciphertexts (`fhe.rs`);
//! - without it (the TDX image, and the practice venue `pnpm start` builds) it
//!   is three plain integers in memory (`plain.rs`). In the TDX image nobody
//!   outside the machine can read that memory. On the practice venue its
//!   operator can, which the banner says out loud.
#[cfg(feature = "fhe")]
pub use crate::fhe::{Account, FheEngine as Engine};
#[cfg(not(feature = "fhe"))]
pub use crate::plain::{Account, PlainEngine as Engine};

/// This process's keys for the accounts, made once.
pub fn shared() -> std::sync::Arc<Engine> {
    static KEYS: std::sync::OnceLock<std::sync::Arc<Engine>> = std::sync::OnceLock::new();
    KEYS.get_or_init(|| std::sync::Arc::new(Engine::generate())).clone()
}

/// What a trader may see of their own account.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub struct AccountView {
    pub position: i64,
    pub cost: i64,
    pub cash: i64,
}

impl AccountView {
    pub fn equity(&self, mark: i64) -> i64 {
        self.cash + self.position * mark - self.cost
    }
}
