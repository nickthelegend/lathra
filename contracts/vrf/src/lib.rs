//! Lathra VRF: verifiable random numbers for any Soroban contract.
//!
//! A BLS signature is unique: one key and one message have exactly one. So the
//! signature of a pinned key over a draw's id is a number nobody can choose and
//! everybody can check. It is mixed with a drand round that does not exist yet
//! when the signature lands, so the key's holder does not know the result either.
//!
//!   1. `draw(caller, seed)`    fixes the id. Bets must be closed by now.
//!   2. `prove(id, proof)`      checks the signature and only now names the
//!                              drand round, four rounds ahead.
//!   3. `finish(id, signature)` checks drand's signature. The number is there.
//!
//! Anybody may send 2 and 3. To know a number early or to steer it, somebody
//! needs our key and most of drand's operators, or Stellar validators who hold
//! the ledger's clock back several ledgers in a row (see LEAD_ROUNDS).
//!
//! What stays with the caller: a new seed is a new draw. A contract takes one
//! seed per bet, from its own state, and has a deadline for a draw nobody proves.
//!
//! No admin, no upgrade, no money. The key and the beacon are fixed at deployment.
//!
//! Prior art: NibrasD/Stellar-VRF (its own BLS key and drand, on mainnet),
//! NebulaVRF (BLS commit-reveal with an app-held key) and kaankacar/Drand-Relay.
#![no_std]

#[allow(dead_code)]
#[path = "../../beacon/src/consts.rs"]
mod consts;

use consts::G2_GENERATOR;
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::bls12_381::{Bls12381G1Affine, Bls12381G2Affine},
    vec,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env,
};

pub const ID_DOMAIN: &[u8] = b"lathra/vrf/id/v1";
pub const VALUE_DOMAIN: &[u8] = b"lathra/vrf/value/v1";
/// The proof's own hash-to-curve tag: no signature made for drand or anything else fits.
pub const DST: &[u8] = b"LATHRA-VRF-V01-with-BLS12381G1_XMD:SHA-256_SSWU_RO_";

/// drand quicknet's clock.
pub const GENESIS: u64 = 1_692_803_367;
pub const PERIOD: u64 = 3;
/// `prove` names the round this many past the current one: 10 to 12 s after the
/// ledger's time. Not more, because a person waits for the number.
///
/// Stellar only asks that a ledger's time is later than the last one's. So a
/// validator who leads three ledgers in a row, or one after a gap of about 12 s,
/// can keep our `prove` out, let the clock fall behind by adding one second each
/// time, and then take it in for a round that is public already. With real money
/// deploy this with 10 rounds (28 to 30 s): much harder, not impossible.
pub const LEAD_ROUNDS: u64 = 4;

const DAY_LEDGERS: u32 = 17_280;
const KEEP_LEDGERS: u32 = 30 * DAY_LEDGERS;
const RENEW_BELOW: u32 = 29 * DAY_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// This caller has used this seed. There is one draw per seed, for good.
    AlreadyDrawn = 1,
    UnknownDraw = 2,
    AlreadyProved = 3,
    /// Not the pinned key's signature over this id.
    InvalidProof = 4,
    /// finish() needs a proved draw: before that no drand round belongs to it.
    NotProved = 5,
    AlreadyFinished = 6,
    /// finish() without a signature needs the round on the beacon contract.
    RoundNotPosted = 7,
    /// Not drand's signature for the draw's round.
    InvalidRoundSignature = 8,
    NotFinished = 9,
    /// number() needs min <= max.
    EmptyRange = 10,
    /// The public key is not a usable G2 point.
    InvalidKey = 11,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Draw {
    pub caller: Address,
    pub seed: BytesN<32>,
    /// The ledger's time at draw(), in unix seconds.
    pub drawn_at: u64,
    /// The signature over the id, uncompressed G1. `prove` sets it and the round together.
    pub proof: Option<BytesN<96>>,
    /// The drand quicknet round that completes the number.
    pub round: Option<u64>,
    pub value: Option<BytesN<32>>,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    PublicKey,
    Beacon,
    Draw(BytesN<32>),
}

/// What is used of Lathra's live drand beacon (contracts/beacon).
#[contractclient(name = "BeaconClient")]
pub trait BeaconApi {
    fn verify_round(env: Env, round: u64, signature: BytesN<96>) -> BytesN<32>;
    fn randomness(env: Env, round: u64) -> Option<BytesN<32>>;
}

#[contractevent(topics = ["vrf", "draw"])]
pub struct Drawn {
    #[topic]
    pub id: BytesN<32>,
    pub caller: Address,
}

#[contractevent(topics = ["vrf", "prove"])]
pub struct Proven {
    #[topic]
    pub id: BytesN<32>,
    pub round: u64,
}

#[contractevent(topics = ["vrf", "finish"])]
pub struct Finished {
    #[topic]
    pub id: BytesN<32>,
    pub value: BytesN<32>,
}

#[contract]
pub struct Vrf;

/// sha256(domain || network || this contract || caller || seed). Both addresses
/// are XDR, which says its own length, so no two inputs give the same bytes.
fn id_of(env: &Env, caller: &Address, seed: &BytesN<32>) -> BytesN<32> {
    let mut pre = Bytes::from_slice(env, ID_DOMAIN);
    pre.append(env.ledger().network_id().as_ref());
    pre.append(&env.current_contract_address().to_xdr(env));
    pre.append(&caller.to_xdr(env));
    pre.append(seed.as_ref());
    env.crypto().sha256(&pre).to_bytes()
}

/// Whether `proof` is THE signature over `id`. There is one only because of all
/// three: a point has one encoding (no flags, and the host wants coordinates below
/// p), it must be in the subgroup, and the pairing must hold. The host's pairing
/// tests the subgroup too; asking first gives a readable error.
fn is_proof(env: &Env, public_key: BytesN<192>, id: &BytesN<32>, proof: &BytesN<96>) -> bool {
    if proof.get_unchecked(0) & 0xe0 != 0 {
        return false; // compressed, infinity or sort flag
    }
    let bls = env.crypto().bls12_381();
    let sig = Bls12381G1Affine::from_bytes(proof.clone());
    if !bls.g1_is_in_subgroup(&sig) {
        return false;
    }
    let h = bls.hash_to_g1(id.as_ref(), &Bytes::from_slice(env, DST));
    let g2 = Bls12381G2Affine::from_bytes(BytesN::from_array(env, &G2_GENERATOR));
    // e(sig, g2) == e(H(id), pk)  <=>  e(-sig, g2) * e(H(id), pk) == 1
    bls.pairing_check(vec![env, -sig, h], vec![env, g2, Bls12381G2Affine::from_bytes(public_key)])
}

/// sha256(domain || id || sha256(proof) || drand's randomness)
fn value_of(env: &Env, id: &BytesN<32>, proof: &BytesN<96>, randomness: &BytesN<32>) -> BytesN<32> {
    let mut pre = Bytes::from_slice(env, VALUE_DOMAIN);
    pre.append(id.as_ref());
    pre.append(env.crypto().sha256(proof.as_ref()).to_bytes().as_ref());
    pre.append(randomness.as_ref());
    env.crypto().sha256(&pre).to_bytes()
}

/// All 256 bits modulo the range. No number is likelier than another by more than 2^-192.
fn in_range(value: &BytesN<32>, min: u64, max: u64) -> u64 {
    let span = (max - min) as u128 + 1; // up to 2^64
    let mut rest = 0u128;
    for limb in value.to_array().chunks_exact(8) {
        rest = ((rest << 64) | u64::from_be_bytes(limb.try_into().unwrap()) as u128) % span;
    }
    min + rest as u64
}

fn beacon(env: &Env) -> BeaconClient<'_> {
    BeaconClient::new(env, &Vrf::beacon(env.clone()))
}

fn load(env: &Env, id: &BytesN<32>) -> Result<Draw, Error> {
    env.storage().persistent().get(&Key::Draw(id.clone())).ok_or(Error::UnknownDraw)
}

/// Persistent, never temporary: an entry that could vanish would be a second try.
fn save(env: &Env, id: &BytesN<32>, draw: &Draw) {
    let key = Key::Draw(id.clone());
    env.storage().persistent().set(&key, draw);
    env.storage().persistent().extend_ttl(&key, RENEW_BELOW, KEEP_LEDGERS);
}

#[contractimpl]
impl Vrf {
    /// `public_key` is an uncompressed G2 point, `beacon` a deployed contracts/beacon.
    pub fn __constructor(env: Env, public_key: BytesN<192>, beacon: Address) -> Result<(), Error> {
        let point = Bls12381G2Affine::from_bytes(public_key.clone());
        // At infinity one and the same "signature" would fit every id.
        if public_key.get_unchecked(0) & 0xe0 != 0 || !env.crypto().bls12_381().g2_is_in_subgroup(&point) {
            return Err(Error::InvalidKey);
        }
        env.storage().instance().set(&Key::PublicKey, &public_key);
        env.storage().instance().set(&Key::Beacon, &beacon);
        Ok(())
    }

    /// Asks for a number. Whatever is bet on it must be fixed before this call.
    /// A contract passes its own address. The id follows from the arguments alone.
    pub fn draw(env: Env, caller: Address, seed: BytesN<32>) -> Result<BytesN<32>, Error> {
        caller.require_auth();
        let id = id_of(&env, &caller, &seed);
        if env.storage().persistent().has(&Key::Draw(id.clone())) {
            return Err(Error::AlreadyDrawn);
        }
        let drawn_at = env.ledger().timestamp();
        save(&env, &id, &Draw { caller: caller.clone(), seed, drawn_at, proof: None, round: None, value: None });
        Drawn { id: id.clone(), caller }.publish(&env);
        Ok(id)
    }

    /// Hands in the key's signature over the id and names the drand round. Returns the round.
    pub fn prove(env: Env, id: BytesN<32>, proof: BytesN<96>) -> Result<u64, Error> {
        let mut draw = load(&env, &id)?;
        if draw.proof.is_some() {
            return Err(Error::AlreadyProved);
        }
        if !is_proof(&env, Self::key(env.clone()), &id, &proof) {
            return Err(Error::InvalidProof);
        }
        let current = (env.ledger().timestamp() - GENESIS) / PERIOD + 1;
        let round = current + LEAD_ROUNDS;
        (draw.proof, draw.round) = (Some(proof), Some(round));
        save(&env, &id, &draw);
        // The rent of the contract's own code: here only, so that a caller's draw
        // costs the same every time.
        env.storage().instance().extend_ttl(RENEW_BELOW, KEEP_LEDGERS);
        Proven { id, round }.publish(&env);
        Ok(round)
    }

    /// Completes the number with drand's signature for the draw's round, or with
    /// `None` if the beacon contract has that round. Returns the value.
    pub fn finish(env: Env, id: BytesN<32>, signature: Option<BytesN<96>>) -> Result<BytesN<32>, Error> {
        let mut draw = load(&env, &id)?;
        if draw.value.is_some() {
            return Err(Error::AlreadyFinished);
        }
        let (Some(proof), Some(round)) = (&draw.proof, draw.round) else {
            return Err(Error::NotProved);
        };
        let randomness = match signature {
            Some(signature) => Self::drand(&env, round, &signature)?,
            None => beacon(&env).randomness(&round).ok_or(Error::RoundNotPosted)?,
        };
        let value = value_of(&env, &id, proof, &randomness);
        draw.value = Some(value.clone());
        save(&env, &id, &draw);
        Finished { id, value: value.clone() }.publish(&env);
        Ok(value)
    }

    /// The finished 32 bytes, or nothing yet.
    pub fn value(env: Env, id: BytesN<32>) -> Option<BytesN<32>> {
        load(&env, &id).ok()?.value
    }

    /// A number from `min` to `max`, both included. The same one every time.
    pub fn number(env: Env, id: BytesN<32>, min: u64, max: u64) -> Result<u64, Error> {
        if min > max {
            return Err(Error::EmptyRange);
        }
        let value = load(&env, &id)?.value.ok_or(Error::NotFinished)?;
        Ok(in_range(&value, min, max))
    }

    /// When drand publishes the round this draw waits for, in unix seconds. Nothing
    /// before `prove`. What a contract needs to tell "nobody proved it" from "wait".
    pub fn round_at(env: Env, id: BytesN<32>) -> Option<u64> {
        Some(GENESIS + (load(&env, &id).ok()?.round? - 1) * PERIOD)
    }

    pub fn get_draw(env: Env, id: BytesN<32>) -> Option<Draw> {
        load(&env, &id).ok()
    }

    pub fn draw_id(env: Env, caller: Address, seed: BytesN<32>) -> BytesN<32> {
        id_of(&env, &caller, &seed)
    }

    /// Checks a proof and a drand signature without a transaction and returns the
    /// value they give. Which round a draw waits for is in `get_draw`.
    pub fn check(
        env: Env,
        id: BytesN<32>,
        proof: BytesN<96>,
        round: u64,
        signature: BytesN<96>,
    ) -> Result<BytesN<32>, Error> {
        if !is_proof(&env, Self::key(env.clone()), &id, &proof) {
            return Err(Error::InvalidProof);
        }
        Ok(value_of(&env, &id, &proof, &Self::drand(&env, round, &signature)?))
    }

    pub fn key(env: Env) -> BytesN<192> {
        env.storage().instance().get(&Key::PublicKey).unwrap()
    }

    pub fn beacon(env: Env) -> Address {
        env.storage().instance().get(&Key::Beacon).unwrap()
    }
}

impl Vrf {
    fn drand(env: &Env, round: u64, signature: &BytesN<96>) -> Result<BytesN<32>, Error> {
        match beacon(env).try_verify_round(&round, signature) {
            Ok(Ok(randomness)) => Ok(randomness),
            _ => Err(Error::InvalidRoundSignature),
        }
    }
}

#[cfg(test)]
mod test;
