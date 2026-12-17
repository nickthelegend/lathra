//! The exact bytes the SessionHub contract hashes (contracts/session-hub/src/lib.rs).
//! A cross-language vector in the tests pins these against @lathra/sdk.
use sha2::{Digest, Sha256};

pub const ENCLAVE_DOMAIN: &[u8] = b"lathra/enclave/v1";
pub const SETTLE_DOMAIN: &[u8] = b"lathra/settle/v1";
pub const CHECKPOINT_DOMAIN: &[u8] = b"lathra/checkpoint/v1";

pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

/// report_data[0..32] that registers `session_key` (ed25519, 32 bytes).
pub fn enclave_binding(session_key: &[u8; 32]) -> [u8; 32] {
    sha256(&[ENCLAVE_DOMAIN, session_key])
}

/// The 64-byte report_data the sequencer asks the TDX module to sign.
pub fn report_data(session_key: &[u8; 32]) -> [u8; 64] {
    let mut rd = [0u8; 64];
    rd[..32].copy_from_slice(&enclave_binding(session_key));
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

fn base(ctx: &Ctx, domain: &[u8], id: u64, nonce: u64, deadline: u64, root: &[u8; 32]) -> Vec<u8> {
    let mut b = Vec::with_capacity(200);
    b.extend_from_slice(domain);
    b.extend_from_slice(&ctx.network_id);
    b.extend_from_slice(&ctx.hub);
    b.extend_from_slice(&id.to_be_bytes());
    b.extend_from_slice(&nonce.to_be_bytes());
    b.extend_from_slice(&deadline.to_be_bytes());
    b.extend_from_slice(root);
    b
}

pub fn checkpoint_digest(ctx: &Ctx, id: u64, nonce: u64, deadline: u64, root: &[u8; 32]) -> [u8; 32] {
    sha256(&[&base(ctx, CHECKPOINT_DOMAIN, id, nonce, deadline, root)])
}

pub fn settle_digest(
    ctx: &Ctx,
    id: u64,
    nonce: u64,
    deadline: u64,
    root: &[u8; 32],
    randomness: &[u8; 32],
    payouts: &[i128],
) -> [u8; 32] {
    let mut b = base(ctx, SETTLE_DOMAIN, id, nonce, deadline, root);
    b.extend_from_slice(randomness);
    b.extend_from_slice(&(payouts.len() as u32).to_be_bytes());
    for p in payouts {
        b.extend_from_slice(&p.to_be_bytes());
    }
    sha256(&[&b])
}
