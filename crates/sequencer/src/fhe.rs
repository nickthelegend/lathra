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
use crate::accounts::AccountView;
use tfhe::{
    conformance::ListSizeConstraint,
    generate_keys,
    safe_serialization::{safe_deserialize_conformant, safe_serialize},
    set_server_key,
    shortint::parameters::{
        current_params::compact_public_key_only::p_fail_2_minus_128::ks_pbs::V1_8_PARAM_PKE_TO_BIG_MESSAGE_2_CARRY_2_KS_PBS_TUNIFORM_2M128_ZKV2 as INPUT,
        PARAM_KEYSWITCH_TO_BIG_MESSAGE_2_CARRY_2_KS_PBS_TUNIFORM_2M128 as INPUT_TO_ACCOUNT,
    },
    ClientKey, CompactCiphertextList, CompactCiphertextListConformanceParams, CompactPublicKey, ConfigBuilder, FheBool, FheInt32, FheInt64, ServerKey,
};

pub struct FheEngine {
    client: ClientKey,
    server: ServerKey,
    /// Whoever has this can encrypt a number for the engine (`fhe_code.rs`), and nothing else. Serialised.
    pub public: Vec<u8>,
    /// what an encrypted number from outside has to look like
    input: CompactCiphertextListConformanceParams,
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
    pub const SCHEME: &str = "TFHE (tfhe-rs, default parameters), FheInt64 accounts";

    /// Generates a fresh key pair (default TFHE-rs parameters). Inside the TEE
    /// this happens at boot, so the client key never leaves the enclave.
    pub fn generate() -> Self {
        let t = Instant::now();
        // Numbers from outside come in under a key of their own, and are switched to the key of the accounts here. Whoever sends broken
        // ciphertexts on purpose and has them opened can work out a key bit by bit: then it is that one, which opens no account.
        let config = ConfigBuilder::default().use_dedicated_compact_public_key_parameters((INPUT, INPUT_TO_ACCOUNT)).build();
        let (client, server) = generate_keys(config);
        let mut public = Vec::new();
        safe_serialize(&CompactPublicKey::new(&client), &mut public, LARGEST).expect("the public key serialises");
        FheEngine {
            client,
            server,
            public,
            input: CompactCiphertextListConformanceParams::from_parameters_and_size_constraint(INPUT, ListSizeConstraint::exact_size(1)),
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

    pub fn decrypt_32(&self, c: &FheInt32) -> i32 {
        c.decrypt(&self.client)
    }

    /// One 32-bit number that somebody encrypted to `public` with Zama's library, in Rust or in a browser. Needs `activate`.
    pub fn take(&self, bytes: &[u8]) -> Result<FheInt32, String> {
        let list: CompactCiphertextList = safe_deserialize_conformant(bytes, LARGEST, &self.input).map_err(|e| format!("that is no ciphertext for this engine: {e:.200}"))?;
        let not = "that is not one 32-bit number with a sign";
        list.expand().map_err(|e| format!("{not}: {e:.200}"))?.get::<FheInt32>(0).map_err(|_| not)?.ok_or_else(|| not.into())
    }
}

/// Bytes of a serialised public key or input, at most. They have 33 KB and 17 KB.
const LARGEST: u64 = 64 << 10;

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
