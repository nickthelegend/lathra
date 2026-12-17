//! FHE rail (EXPERIMENTAL). Hidden dice and chip stacks are tfhe-rs
//! ciphertexts. The sequencer computes on them homomorphically and decrypts
//! only what the game must announce: a challenge's verdict and count, and the
//! final chip stacks.
//!
//! Threat model (docs/SECURITY.md): the FHE client key lives in the same TEE,
//! so confidentiality equals the TEE's. FHE adds defence in depth for state at
//! rest (memory dumps, logs, snapshots hold ciphertext). The contract cannot
//! check the FHE maths. There is no threshold decryption.
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};
use tfhe::prelude::*;
use tfhe::{generate_keys, set_server_key, ClientKey, ConfigBuilder, FheBool, FheUint16, FheUint8, ServerKey};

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

    pub fn encrypt_die(&self, v: u8) -> FheUint8 {
        FheUint8::encrypt(v, &self.client)
    }

    pub fn encrypt_chips(&self, v: u16) -> FheUint16 {
        FheUint16::encrypt(v, &self.client)
    }

    /// Owner-only view: decrypts a player's own dice to send to that player alone.
    pub fn decrypt_dice(&self, dice: &[FheUint8]) -> Vec<u8> {
        dice.iter().map(|d| d.decrypt(&self.client)).collect()
    }

    pub fn decrypt_u8(&self, c: &FheUint8) -> u8 {
        c.decrypt(&self.client)
    }

    pub fn decrypt_bool(&self, c: &FheBool) -> bool {
        c.decrypt(&self.client)
    }

    pub fn decrypt_chips(&self, c: &FheUint16) -> u16 {
        c.decrypt(&self.client)
    }
}

/// Liar's dice count, on ciphertexts: how many dice show `face`, with ones
/// wild unless the bid is on ones. `activate()` must have run on this thread.
pub fn count_matches(dice: &[&FheUint8], face: u8) -> FheUint8 {
    let mut total: Option<FheUint8> = None;
    for d in dice {
        let hit: FheBool = if face == 1 {
            d.eq(1u8)
        } else {
            d.eq(face) | d.eq(1u8)
        };
        let one: FheUint8 = hit.cast_into();
        total = Some(match total {
            None => one,
            Some(t) => t + one,
        });
    }
    total.expect("at least one die")
}

/// True when the bid "at least `quantity` of `face`" holds: count >= quantity.
pub fn bid_holds(count: &FheUint8, quantity: u8) -> FheBool {
    count.ge(quantity)
}

/// The hand's loser pays one chip to the winner, chosen by an encrypted bit.
pub fn pay_one_chip(a_wins: &FheBool, a: &FheUint16, b: &FheUint16) -> (FheUint16, FheUint16) {
    let a_up = a + 1u16;
    let a_down = a - 1u16;
    let b_up = b + 1u16;
    let b_down = b - 1u16;
    (a_wins.select(&a_up, &a_down), a_wins.select(&b_down, &b_up))
}

/// The larger encrypted stack (used for the leader badge without decrypting stacks).
pub fn leader_is_a(a: &FheUint16, b: &FheUint16) -> FheBool {
    a.max(b).eq(a)
}
