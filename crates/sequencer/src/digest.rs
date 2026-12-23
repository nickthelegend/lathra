//! The exact bytes the SessionHub v2 contract hashes (contracts/session-hub/src/lib.rs).
//! Cross-language vectors in the tests pin these against @lathra/sdk.
use sha2::{Digest, Sha256};

pub const ENCLAVE_DOMAIN: &[u8] = b"lathra/enclave/v2";
pub const SETTLE_DOMAIN: &[u8] = b"lathra/settle/v2";
pub const CHECKPOINT_DOMAIN: &[u8] = b"lathra/checkpoint/v2";
/// report_data[32..64] = sha256(ORDER_KEY_DOMAIN || x25519 order key).
pub const ORDER_KEY_DOMAIN: &[u8] = b"lathra/orders/v1";

pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

/// report_data[0..32]: binds the ed25519 key and the ML-DSA-65 key together.
pub fn enclave_binding(session_key: &[u8; 32], pq_key: &[u8]) -> [u8; 32] {
    sha256(&[ENCLAVE_DOMAIN, session_key, &sha256(&[pq_key])])
}

/// report_data[32..64]: the X25519 key traders encrypt orders to. The contract
/// does not read this half; clients check it against the on-chain attestation.
pub fn order_key_binding(order_key: &[u8; 32]) -> [u8; 32] {
    sha256(&[ORDER_KEY_DOMAIN, order_key])
}

/// The 64-byte report_data the sequencer asks the TDX module to sign.
pub fn report_data(session_key: &[u8; 32], pq_key: &[u8], order_key: &[u8; 32]) -> [u8; 64] {
    let mut rd = [0u8; 64];
    rd[..32].copy_from_slice(&enclave_binding(session_key, pq_key));
    rd[32..].copy_from_slice(&order_key_binding(order_key));
    rd
}

pub fn network_id(passphrase: &str) -> [u8; 32] {
    sha256(&[passphrase.as_bytes()])
}

pub fn contract_id_bytes(strkey: &str) -> anyhow::Result<[u8; 32]> {
    match stellar_strkey::Strkey::from_string(strkey)? {
        stellar_strkey::Strkey::Contract(c) => Ok(c.0),
        _ => anyhow::bail!("{strkey} is not a contract address"),
    }
}

pub struct Ctx {
    pub network_id: [u8; 32],
    pub hub: [u8; 32],
}

/// An oracle price as the feed stores it, and its timestamp (0/0: no oracle).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, serde::Serialize, serde::Deserialize)]
pub struct Mark {
    pub price: i128,
    pub timestamp: u64,
}

fn base(ctx: &Ctx, domain: &[u8], id: u64, nonce: u64, deadline: u64, root: &[u8; 32], mark: &Mark) -> Vec<u8> {
    let mut b = Vec::with_capacity(240);
    b.extend_from_slice(domain);
    b.extend_from_slice(&ctx.network_id);
    b.extend_from_slice(&ctx.hub);
    b.extend_from_slice(&id.to_be_bytes());
    b.extend_from_slice(&nonce.to_be_bytes());
    b.extend_from_slice(&deadline.to_be_bytes());
    b.extend_from_slice(root);
    b.extend_from_slice(&mark.price.to_be_bytes());
    b.extend_from_slice(&mark.timestamp.to_be_bytes());
    b
}

pub fn checkpoint_digest(ctx: &Ctx, id: u64, nonce: u64, deadline: u64, root: &[u8; 32], mark: &Mark) -> [u8; 32] {
    sha256(&[&base(ctx, CHECKPOINT_DOMAIN, id, nonce, deadline, root, mark)])
}

#[allow(clippy::too_many_arguments)]
pub fn settle_digest(
    ctx: &Ctx,
    id: u64,
    nonce: u64,
    deadline: u64,
    root: &[u8; 32],
    mark: &Mark,
    randomness: &[u8; 32],
    payouts: &[i128],
) -> [u8; 32] {
    let mut b = base(ctx, SETTLE_DOMAIN, id, nonce, deadline, root, mark);
    b.extend_from_slice(randomness);
    b.extend_from_slice(&(payouts.len() as u32).to_be_bytes());
    for p in payouts {
        b.extend_from_slice(&p.to_be_bytes());
    }
    sha256(&[&b])
}

/// The number SessionHub gives a session, from its opener and their salt (`session_id` in contracts/session-hub/src/lib.rs).
pub fn session_id(opener: &str, salt: &[u8; 32]) -> anyhow::Result<u64> {
    use stellar_xdr::{AccountId, Limits, PublicKey, ScAddress, ScVal, Uint256, WriteXdr};
    let key = crate::chain::player_key(opener)?;
    let address = ScVal::Address(ScAddress::Account(AccountId(PublicKey::PublicKeyTypeEd25519(Uint256(key))))).to_xdr(Limits::none())?;
    let h = sha256(&[b"lathra/session-id/v3", &address, salt]);
    Ok(u64::from_be_bytes(h[..8].try_into().unwrap()))
}

/// What a practice key pair signs to register on the practice hub
/// (`practice_digest` in contracts/session-hub/src/lib.rs).
#[cfg(feature = "practice")]
pub fn practice_digest(ctx: &Ctx, session_key: &[u8; 32], pq_key: &[u8]) -> [u8; 32] {
    sha256(&[b"lathra/practice-key/v1", &ctx.network_id, &ctx.hub, session_key, &sha256(&[pq_key])])
}
