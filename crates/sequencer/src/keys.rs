//! The enclave's keys, all generated inside the TD at boot and never exported:
//!
//! - ed25519 session key and ML-DSA-65 key: the hybrid pair that signs every
//!   checkpoint and settlement. SessionHub verifies BOTH on chain.
//! - X25519 order key: traders encrypt orders to it (ECIES below), so the
//!   network and the host only ever see ciphertext.
//!
//! All three are committed in the TDX quote's report_data (digest::report_data).
use chacha20poly1305::{aead::Aead, aead::Payload, ChaCha20Poly1305, KeyInit, Nonce};
use ed25519_dalek::{Signer, SigningKey};
use hkdf::Hkdf;
use ml_dsa::{MlDsa65, SigningKey as PqSigningKey};
use sha2::Sha256;
use x25519_dalek::{PublicKey as XPublic, StaticSecret};

use crate::digest;

/// FIPS 204 context string of every Lathra ML-DSA-65 signature.
pub const PQ_CONTEXT: &[u8] = b"lathra/v2";
/// HKDF info string of an order for the trading page's markets.
pub const ORDER_INFO: &[u8] = b"lathra/order/v1";
/// HKDF info string of a message to an app's session.
pub const MESSAGE_INFO: &[u8] = b"lathra/message/v1";
/// HKDF info strings of one player's line, by who speaks: `lathra/line/v1/player:<session>:<nonce>`, `…/machine:…`.
pub const LINE_INFO: &str = "lathra/line/v1";
/// Everything on a sealed line travels in pieces of this one size, both ways, so a length tells nothing about what was said. A piece is
/// `+` if the text goes on in the next one and `.` if not, then the text, filled up with spaces: JSON stays JSON with them.
const PIECE: usize = 4096;
/// The longest answer an app gives one player, in bytes of JSON. With what the engine puts around it that is one piece, always.
pub const ANSWER: usize = 4000;

pub struct EnclaveKeys {
    ed: SigningKey,
    pq: PqSigningKey<MlDsa65>,
    order: StaticSecret,
    pub ed_public: [u8; 32],
    pub pq_public: Vec<u8>,
    pub order_public: [u8; 32],
}

/// ed25519 (64 bytes) + ML-DSA-65 (3309 bytes) over the same 32-byte digest.
pub struct HybridSignature {
    pub ed: [u8; 64],
    pub pq: Vec<u8>,
}

impl EnclaveKeys {
    /// Fresh keys from the OS RNG (inside the TD: the TD's RNG).
    pub fn generate() -> Self {
        let ed_seed: [u8; 32] = rand::random();
        let pq_seed: [u8; 32] = rand::random();
        let order_seed: [u8; 32] = rand::random();
        Self::from_seeds(ed_seed, pq_seed, order_seed)
    }

    /// Deterministic keys, for tests and cross-language vectors only.
    pub fn from_seeds(ed_seed: [u8; 32], pq_seed: [u8; 32], order_seed: [u8; 32]) -> Self {
        let ed = SigningKey::from_bytes(&ed_seed);
        let pq = PqSigningKey::<MlDsa65>::from_seed(&pq_seed.into());
        let order = StaticSecret::from(order_seed);
        EnclaveKeys {
            ed_public: ed.verifying_key().to_bytes(),
            pq_public: pq.expanded_key().verifying_key().encode().to_vec(),
            order_public: XPublic::from(&order).to_bytes(),
            ed,
            pq,
            order,
        }
    }

    pub fn report_data(&self) -> [u8; 64] {
        digest::report_data(&self.ed_public, &self.pq_public, &self.order_public)
    }

    pub fn pq_key_hash(&self) -> [u8; 32] {
        digest::sha256(&[&self.pq_public])
    }

    pub fn sign_hybrid(&self, digest: &[u8; 32]) -> HybridSignature {
        let ed = self.ed.sign(digest).to_bytes();
        let pq = self
            .pq
            .expanded_key()
            .sign_deterministic(digest, PQ_CONTEXT)
            .expect("context is under 255 bytes")
            .encode()
            .to_vec();
        HybridSignature { ed, pq }
    }

    /// Opens an order envelope sealed to the order key. `aad` binds it to one
    /// market and one trader, so a sealed order cannot be replayed elsewhere.
    pub fn open_order(&self, env: &OrderEnvelope, aad: &[u8]) -> anyhow::Result<Vec<u8>> {
        self.open(env, ORDER_INFO, aad)
    }

    /// Opens a player's message to a session. It only opens for the session and the player it was sealed for.
    pub fn open_message(&self, env: &OrderEnvelope, session: &str, player: &str) -> anyhow::Result<Vec<u8>> {
        self.open(env, MESSAGE_INFO, &message_aad(session, player))
            .map_err(|_| anyhow::anyhow!("this message does not open: it was sealed for another key, session or player, or changed on the way"))
    }

    /// The two directions of one player's socket: what they say, and what they are told. `key` is an X25519 key they made for this
    /// socket and signed together with its `nonce`, so nobody on the way can put another in its place.
    pub fn line(&self, key: &str, session: &str, nonce: &str) -> anyhow::Result<(Line, Line)> {
        let theirs: [u8; 32] = hex::decode(key).ok().and_then(|b| b.try_into().ok()).ok_or_else(|| anyhow::anyhow!("a line's key is 32 bytes in hex"))?;
        let shared = self.order.diffie_hellman(&XPublic::from(theirs));
        if !shared.was_contributory() {
            anyhow::bail!("a low-order line key");
        }
        let of = |who: &str| {
            let info = format!("{LINE_INFO}/{who}:{session}:{nonce}");
            Line { cipher: ChaCha20Poly1305::new(&envelope_key(shared.as_bytes(), &theirs, &self.order_public, info.as_bytes()).into()), count: 0, heard: Vec::new() }
        };
        Ok((of("player"), of("machine")))
    }

    fn open(&self, env: &OrderEnvelope, info: &[u8], aad: &[u8]) -> anyhow::Result<Vec<u8>> {
        let eph = XPublic::from(env.eph);
        let shared = self.order.diffie_hellman(&eph);
        if !shared.was_contributory() {
            anyhow::bail!("order envelope uses a low-order ephemeral key");
        }
        let key = envelope_key(shared.as_bytes(), &env.eph, &self.order_public, info);
        let cipher = ChaCha20Poly1305::new(&key.into());
        cipher
            .decrypt(Nonce::from_slice(&env.nonce), Payload { msg: &env.ct, aad })
            .map_err(|_| anyhow::anyhow!("order envelope does not decrypt (wrong key, market or trader, or tampered)"))
    }
}

/// One direction of a sealed line. Its messages are numbered, so one that was dropped, repeated or moved does not open.
pub struct Line {
    cipher: ChaCha20Poly1305,
    count: u64,
    /// the pieces so far of a text that goes on
    heard: Vec<u8>,
}

impl Line {
    fn next(&mut self) -> Nonce {
        let mut n = [0u8; 12];
        n[4..].copy_from_slice(&self.count.to_be_bytes());
        self.count += 1;
        n.into()
    }
    /// The pieces of one text, in order.
    pub fn seal(&mut self, text: &str) -> Vec<String> {
        let parts: Vec<&[u8]> = text.as_bytes().chunks(PIECE - 1).collect();
        let mut pieces = Vec::with_capacity(parts.len());
        for (i, part) in parts.iter().enumerate() {
            let mut piece = vec![if i + 1 < parts.len() { b'+' } else { b'.' }];
            piece.extend_from_slice(part);
            piece.resize(PIECE, b' ');
            let n = self.next();
            pieces.push(hex::encode(self.cipher.encrypt(&n, piece.as_slice()).expect("encrypts")));
        }
        pieces
    }
    /// The next piece. `None`: its text goes on. A player's text has three pieces at most.
    pub fn open(&mut self, sealed: &str) -> anyhow::Result<Option<String>> {
        anyhow::ensure!(sealed.len() == 2 * (PIECE + 16), "a piece has one size");
        let n = self.next();
        let piece = self.cipher.decrypt(&n, hex::decode(sealed)?.as_slice()).map_err(|_| anyhow::anyhow!("not the next piece of this line"))?;
        self.heard.extend_from_slice(&piece[1..]);
        anyhow::ensure!(self.heard.len() < 3 * PIECE, "too long");
        match piece[0] {
            b'+' => Ok(None),
            _ => Ok(Some(String::from_utf8(std::mem::take(&mut self.heard))?)),
        }
    }
}

/// HKDF-SHA256(ikm = X25519 shared secret, salt = eph || enclave order key, info).
pub fn envelope_key(shared: &[u8; 32], eph: &[u8; 32], order_key: &[u8; 32], info: &[u8]) -> [u8; 32] {
    let mut salt = [0u8; 64];
    salt[..32].copy_from_slice(eph);
    salt[32..].copy_from_slice(order_key);
    let hk = Hkdf::<Sha256>::new(Some(&salt), shared);
    let mut out = [0u8; 32];
    hk.expand(info, &mut out).expect("32 bytes is a valid HKDF length");
    out
}

/// The additional data an order envelope is bound to.
pub fn order_aad(market_id: &str, trader: &str) -> Vec<u8> {
    format!("lathra/order/v1:{market_id}:{trader}").into_bytes()
}

/// The additional data a message is bound to.
pub fn message_aad(session: &str, player: &str) -> Vec<u8> {
    format!("lathra/message/v1:{session}:{player}").into_bytes()
}

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
pub struct OrderEnvelope {
    #[serde(with = "hex32")]
    pub eph: [u8; 32],
    #[serde(with = "hex12")]
    pub nonce: [u8; 12],
    #[serde(with = "hexv")]
    pub ct: Vec<u8>,
}

impl OrderEnvelope {
    /// Names the sealed message in a session's log.
    pub fn hash(&self) -> [u8; 32] {
        digest::sha256(&[&self.eph, &self.nonce, &self.ct])
    }
}

/// Seals an order like the SDK does (tests and tools; traders seal in the browser).
pub fn seal_order(order_key: &[u8; 32], plaintext: &[u8], aad: &[u8], eph_seed: [u8; 32], nonce: [u8; 12]) -> OrderEnvelope {
    seal(order_key, plaintext, ORDER_INFO, aad, eph_seed, nonce)
}

pub fn seal(order_key: &[u8; 32], plaintext: &[u8], info: &[u8], aad: &[u8], eph_seed: [u8; 32], nonce: [u8; 12]) -> OrderEnvelope {
    let eph = StaticSecret::from(eph_seed);
    let eph_pub = XPublic::from(&eph).to_bytes();
    let shared = eph.diffie_hellman(&XPublic::from(*order_key));
    let key = envelope_key(shared.as_bytes(), &eph_pub, order_key, info);
    let ct = ChaCha20Poly1305::new(&key.into())
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: plaintext, aad })
        .expect("encrypts");
    OrderEnvelope { eph: eph_pub, nonce, ct }
}

macro_rules! hex_fixed {
    ($name:ident, $n:expr) => {
        mod $name {
            use serde::{Deserialize, Deserializer, Serializer};
            pub fn serialize<S: Serializer>(v: &[u8; $n], s: S) -> Result<S::Ok, S::Error> {
                s.serialize_str(&hex::encode(v))
            }
            pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<[u8; $n], D::Error> {
                let s = String::deserialize(d)?;
                hex::decode(&s)
                    .map_err(serde::de::Error::custom)?
                    .try_into()
                    .map_err(|_| serde::de::Error::custom(concat!("expected ", stringify!($n), " bytes")))
            }
        }
    };
}
hex_fixed!(hex32, 32);
hex_fixed!(hex12, 12);

mod hexv {
    use serde::{Deserialize, Deserializer, Serializer};
    pub fn serialize<S: Serializer>(v: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&hex::encode(v))
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        hex::decode(String::deserialize(d)?).map_err(serde::de::Error::custom)
    }
}
