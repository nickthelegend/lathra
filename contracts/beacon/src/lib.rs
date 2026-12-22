//! Lathra beacon: drand quicknet rounds verified on chain.
//!
//! Every round is checked with Soroban's BLS12-381 host functions:
//! `hash_to_g1(sha256(round_be), DST)` and one two-pair pairing check against
//! the pinned quicknet public key. The randomness of a round is
//! `sha256(compressed signature)`, byte for byte what drand publishes.
//!
//! This is beacon randomness, not a VRF. A drand round is public the moment it
//! is published, so `commit` only accepts a round that is still in the future.
//!
//! Prior art: kaankacar/Drand-Relay (same verifier idea, feeder stopped Oct
//! 2026), NebulaVRF (BLS commit-reveal with an app-held key) and VRF-Soroban
//! (SCF #44, ECVRF seeded by drand).
#![no_std]

mod consts;

use consts::{FP_HALF, G2_GENERATOR, QUICKNET_PK};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::bls12_381::{Bls12381G1Affine, Bls12381G2Affine},
    vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env,
};

pub const GENESIS: u64 = 1_692_803_367;
pub const PERIOD: u64 = 3;
pub const DST: &[u8] = b"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";
/// A commitment must name a round at least this many rounds past the current
/// one (2 rounds = 6 s), so a round published between simulation and
/// inclusion can't slip in.
pub const MIN_LEAD_ROUNDS: u64 = 2;
/// And no more than ~30 days ahead.
pub const MAX_LEAD_ROUNDS: u64 = 864_000;

const DAY_LEDGERS: u32 = 17_280;
const KEEP_LEDGERS: u32 = 30 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The BLS pairing check failed: this is not drand's signature for that round.
    InvalidSignature = 1,
    /// The signature is not a point in the G1 subgroup.
    SignatureNotInSubgroup = 2,
    /// Round 0 does not exist.
    InvalidRound = 3,
    /// commit() needs a round that is still in the future.
    RoundNotInFuture = 4,
    /// commit() refuses rounds further ahead than MAX_LEAD_ROUNDS.
    RoundTooFarAhead = 5,
    UnknownCommitment = 6,
    AlreadyRevealed = 7,
    /// reveal() needs the committed round to be published (and its signature).
    RoundNotPublished = 8,
    /// This owner already committed to this round with this tag.
    AlreadyCommitted = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoundRecord {
    pub round: u64,
    /// sha256(compressed signature), equal to drand's `randomness`.
    pub randomness: BytesN<32>,
    pub ledger: u32,
    pub verified_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Commitment {
    pub id: u64,
    pub owner: Address,
    pub round: u64,
    /// App-chosen 32 bytes mixed into the output (e.g. a session id).
    pub tag: BytesN<32>,
    pub committed_at: u64,
    pub committed_round: u64,
    /// sha256(randomness || id || tag) once revealed.
    pub output: Option<BytesN<32>>,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Round(u64),
    Latest,
    Commit(u64),
}

#[contractevent(topics = ["beacon", "round"])]
pub struct RoundVerified {
    #[topic]
    pub round: u64,
    pub randomness: BytesN<32>,
}

#[contractevent(topics = ["beacon", "commit"])]
pub struct Committed {
    #[topic]
    pub id: u64,
    pub owner: Address,
    pub round: u64,
}

#[contractevent(topics = ["beacon", "reveal"])]
pub struct Revealed {
    #[topic]
    pub id: u64,
    pub round: u64,
    pub output: BytesN<32>,
}

#[contract]
pub struct Beacon;

fn round_message(env: &Env, round: u64) -> Bytes {
    let digest = env.crypto().sha256(&Bytes::from_array(env, &round.to_be_bytes()));
    Bytes::from_array(env, &digest.to_array())
}

/// drand's compressed G1 encoding of an uncompressed point (zcash format).
fn compress_g1(sig: &[u8; 96]) -> [u8; 48] {
    let mut out = [0u8; 48];
    out.copy_from_slice(&sig[..48]);
    out[0] |= 0x80;
    let y: [u8; 48] = sig[48..].try_into().unwrap();
    if y > FP_HALF {
        out[0] |= 0x20;
    }
    out
}

/// Verifies drand quicknet's signature for `round` and returns its randomness.
pub fn verify_quicknet(env: &Env, round: u64, signature: &BytesN<96>) -> Result<BytesN<32>, Error> {
    if round == 0 {
        return Err(Error::InvalidRound);
    }
    let raw = signature.to_array();
    // Only uncompressed, non-infinity points; the host enforces the encoding.
    if raw[0] & 0xe0 != 0 {
        return Err(Error::InvalidSignature);
    }
    let bls = env.crypto().bls12_381();
    let sig = Bls12381G1Affine::from_bytes(signature.clone());
    if !bls.g1_is_in_subgroup(&sig) {
        return Err(Error::SignatureNotInSubgroup);
    }
    let h = bls.hash_to_g1(&round_message(env, round), &Bytes::from_slice(env, DST));
    let g2 = Bls12381G2Affine::from_bytes(BytesN::from_array(env, &G2_GENERATOR));
    let pk = Bls12381G2Affine::from_bytes(BytesN::from_array(env, &QUICKNET_PK));
    // e(sig, g2) == e(H(m), pk)  <=>  e(-sig, g2) * e(H(m), pk) == 1
    if !bls.pairing_check(vec![env, -sig, h], vec![env, g2, pk]) {
        return Err(Error::InvalidSignature);
    }
    let compressed = compress_g1(&raw);
    Ok(env.crypto().sha256(&Bytes::from_array(env, &compressed)).to_bytes())
}

/// First 8 bytes of sha256("lathra/commit-id/v2" || owner XDR || round || tag).
fn commit_id(env: &Env, owner: &Address, round: u64, tag: &BytesN<32>) -> u64 {
    let mut pre = Bytes::from_slice(env, b"lathra/commit-id/v2");
    pre.append(&owner.to_xdr(env));
    pre.extend_from_array(&round.to_be_bytes());
    pre.extend_from_array(&tag.to_array());
    let h = env.crypto().sha256(&pre).to_array();
    let mut id = [0u8; 8];
    id.copy_from_slice(&h[..8]);
    u64::from_be_bytes(id)
}

fn current_round_at(ts: u64) -> u64 {
    if ts < GENESIS {
        0
    } else {
        (ts - GENESIS) / PERIOD + 1
    }
}

fn store_round(env: &Env, round: u64, randomness: &BytesN<32>) -> RoundRecord {
    let rec = RoundRecord {
        round,
        randomness: randomness.clone(),
        ledger: env.ledger().sequence(),
        verified_at: env.ledger().timestamp(),
    };
    let key = Key::Round(round);
    env.storage().persistent().set(&key, &rec);
    env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS, KEEP_LEDGERS);
    let latest: u64 = env.storage().instance().get(&Key::Latest).unwrap_or(0);
    if round > latest {
        env.storage().instance().set(&Key::Latest, &round);
    }
    env.storage().instance().extend_ttl(KEEP_LEDGERS, KEEP_LEDGERS);
    RoundVerified {
        round,
        randomness: randomness.clone(),
    }
    .publish(env);
    rec
}

#[contractimpl]
impl Beacon {
    /// Checks a round without storing it. Returns its randomness.
    pub fn verify_round(env: Env, round: u64, signature: BytesN<96>) -> Result<BytesN<32>, Error> {
        verify_quicknet(&env, round, &signature)
    }

    /// Verifies a round and records it. Anyone may submit: the pairing check
    /// is the only authority. Re-submitting a known round is a no-op.
    pub fn submit(env: Env, round: u64, signature: BytesN<96>) -> Result<RoundRecord, Error> {
        if let Some(rec) = env.storage().persistent().get::<_, RoundRecord>(&Key::Round(round)) {
            return Ok(rec);
        }
        let randomness = verify_quicknet(&env, round, &signature)?;
        Ok(store_round(&env, round, &randomness))
    }

    pub fn randomness(env: Env, round: u64) -> Option<BytesN<32>> {
        env.storage()
            .persistent()
            .get::<_, RoundRecord>(&Key::Round(round))
            .map(|r| r.randomness)
    }

    pub fn get_round(env: Env, round: u64) -> Option<RoundRecord> {
        env.storage().persistent().get(&Key::Round(round))
    }

    /// The highest round verified on chain so far (0 if none).
    pub fn latest(env: Env) -> u64 {
        env.storage().instance().get(&Key::Latest).unwrap_or(0)
    }

    /// The quicknet round current at this ledger's close time.
    pub fn current_round(env: Env) -> u64 {
        current_round_at(env.ledger().timestamp())
    }

    /// The id `commit` will give these arguments.
    pub fn commit_id_for(env: Env, owner: Address, round: u64, tag: BytesN<32>) -> u64 {
        commit_id(&env, &owner, round, &tag)
    }

    /// Locks a future round for `owner`. The id comes from the arguments, not a
    /// counter, so commits in the same ledger never collide. The output is fixed by drand once that
    /// round is published and nobody, including the owner, can choose it.
    pub fn commit(env: Env, owner: Address, round: u64, tag: BytesN<32>) -> Result<u64, Error> {
        owner.require_auth();
        let now = env.ledger().timestamp();
        let current = current_round_at(now);
        if round < current + MIN_LEAD_ROUNDS {
            return Err(Error::RoundNotInFuture);
        }
        if round > current + MAX_LEAD_ROUNDS {
            return Err(Error::RoundTooFarAhead);
        }
        let id = commit_id(&env, &owner, round, &tag);
        if env.storage().persistent().has(&Key::Commit(id)) {
            return Err(Error::AlreadyCommitted);
        }
        let c = Commitment {
            id,
            owner: owner.clone(),
            round,
            tag,
            committed_at: now,
            committed_round: current,
            output: None,
        };
        let key = Key::Commit(id);
        env.storage().persistent().set(&key, &c);
        env.storage().persistent().extend_ttl(&key, KEEP_LEDGERS, KEEP_LEDGERS);
        env.storage().instance().extend_ttl(KEEP_LEDGERS, KEEP_LEDGERS);
        Committed { id, owner, round }.publish(&env);
        Ok(id)
    }

    /// Reveals a commitment. Pass the round's signature, or `None` if the round
    /// was already submitted. Output = sha256(randomness || id || tag).
    pub fn reveal(env: Env, id: u64, signature: Option<BytesN<96>>) -> Result<BytesN<32>, Error> {
        let key = Key::Commit(id);
        let mut c: Commitment = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::UnknownCommitment)?;
        if c.output.is_some() {
            return Err(Error::AlreadyRevealed);
        }
        let randomness = match env.storage().persistent().get::<_, RoundRecord>(&Key::Round(c.round)) {
            Some(rec) => rec.randomness,
            None => {
                let sig = signature.ok_or(Error::RoundNotPublished)?;
                let r = verify_quicknet(&env, c.round, &sig)?;
                store_round(&env, c.round, &r);
                r
            }
        };
        let mut pre = Bytes::from_array(&env, &randomness.to_array());
        pre.extend_from_array(&id.to_be_bytes());
        pre.extend_from_array(&c.tag.to_array());
        let output = env.crypto().sha256(&pre).to_bytes();
        c.output = Some(output.clone());
        env.storage().persistent().set(&key, &c);
        Revealed {
            id,
            round: c.round,
            output: output.clone(),
        }
        .publish(&env);
        Ok(output)
    }

    pub fn get_commitment(env: Env, id: u64) -> Result<Commitment, Error> {
        env.storage()
            .persistent()
            .get(&Key::Commit(id))
            .ok_or(Error::UnknownCommitment)
    }
}

#[cfg(test)]
mod test;
