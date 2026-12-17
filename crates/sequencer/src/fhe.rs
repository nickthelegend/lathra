//! FHE rail (EXPERIMENTAL). Every trader's perps account (position, cost
//! basis, cash) is a set of tfhe-rs FheInt64 ciphertexts. Fills, funding and
//! the margin and liquidation checks run homomorphically; the sequencer
//! decrypts only single answers it must act on (may this order be placed? is
//! this account below maintenance?), a trader's own account for that trader,
//! and the final equities at settlement.
//!
//! Threat model (docs/SECURITY.md): the FHE client key lives in the same TEE,
//! so confidentiality equals the TEE's. FHE adds defence in depth for state at
//! rest (memory dumps, logs, snapshots and the state root commit to
//! ciphertext). The contract cannot check the FHE maths. There is no
//! threshold decryption.
//!
//! Units: position in whole XLM, prices in micro-USD per XLM, money in
//! micro-USD. equity = cash + position * mark - cost.
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};
use tfhe::prelude::*;
use tfhe::{generate_keys, set_server_key, ClientKey, ConfigBuilder, FheBool, FheInt64, ServerKey};

pub struct FheEngine {
    client: ClientKey,
    server: ServerKey,
    pub keygen_time: Duration,
}

/// sha256 of a ciphertext's bincode serialisation: what goes into the state root.
pub fn ct_digest<T: serde::Serialize>(ct: &T) -> [u8; 32] {
    let bytes = bincode::serialize(ct).expect("ciphertexts serialise");
    Sha256::digest(&bytes).into()
}

pub fn ct_size<T: serde::Serialize>(ct: &T) -> usize {
    bincode::serialized_size(ct).expect("ciphertexts serialise") as usize
}

impl FheEngine {
    /// Generates a fresh key pair (default TFHE-rs parameters). Inside the TEE
    /// this happens at boot, so the client key never leaves the enclave.
    pub fn generate() -> Self {
        let t = Instant::now();
        let config = ConfigBuilder::default().build();
        let (client, server) = generate_keys(config);
        FheEngine {
            client,
            server,
            keygen_time: t.elapsed(),
        }
    }

    /// Server keys are thread-local in tfhe-rs; call this on every thread that computes.
    pub fn activate(&self) {
        set_server_key(self.server.clone());
    }

    pub fn encrypt(&self, v: i64) -> FheInt64 {
        FheInt64::encrypt(v, &self.client)
    }

    pub fn decrypt(&self, c: &FheInt64) -> i64 {
        c.decrypt(&self.client)
    }

    pub fn decrypt_bool(&self, c: &FheBool) -> bool {
        c.decrypt(&self.client)
    }
}

/// One trader's encrypted account.
#[derive(Clone)]
pub struct Account {
    /// signed size in whole XLM (long > 0)
    pub pos: FheInt64,
    /// sum of size * fill price over every fill (micro-USD)
    pub cost: FheInt64,
    /// deposited margin plus funding received (micro-USD)
    pub cash: FheInt64,
}

/// What a trader may see of their own account (decrypted for them alone).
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

impl Account {
    pub fn open(fhe: &FheEngine, cash: i64) -> Self {
        Account {
            pos: fhe.encrypt(0),
            cost: fhe.encrypt(0),
            cash: fhe.encrypt(cash),
        }
    }

    /// A fill of `size` (signed) at `price`: two scalar additions.
    pub fn fill(&mut self, size: i64, price: i64) {
        self.pos = &self.pos + size;
        self.cost = &self.cost + size * price;
    }

    /// Funding of `rate` micro-USD per XLM: longs pay when rate > 0.
    pub fn fund(&mut self, rate: i64) {
        if rate != 0 {
            self.cash = &self.cash - &self.pos * rate;
        }
    }

    pub fn equity(&self, mark: i64) -> FheInt64 {
        &self.cash + &self.pos * mark - &self.cost
    }

    /// equity * leverage >= |position + delta| * mark: may an order of `delta` be placed?
    pub fn can_hold(&self, delta: i64, mark: i64, leverage: i64) -> FheBool {
        let after = &self.pos + delta;
        (self.equity(mark) * leverage).ge(&(after.abs() * mark))
    }

    /// equity < |position| * mark / mm_divisor (maintenance margin 1/mm_divisor).
    pub fn below_maintenance(&self, mark: i64, mm_divisor: i64) -> FheBool {
        (self.equity(mark) * mm_divisor).lt(&(self.pos.abs() * mark))
    }

    pub fn digest(&self) -> [u8; 32] {
        crate::digest::sha256(&[&ct_digest(&self.pos), &ct_digest(&self.cost), &ct_digest(&self.cash)])
    }

    pub fn view(&self, fhe: &FheEngine) -> AccountView {
        AccountView {
            position: fhe.decrypt(&self.pos),
            cost: fhe.decrypt(&self.cost),
            cash: fhe.decrypt(&self.cash),
        }
    }
}
