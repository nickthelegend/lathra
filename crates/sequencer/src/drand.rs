//! drand quicknet: fetch a round and verify it (BLS12-381, G1 signatures,
//! RFC 9380 hash-to-curve) before the sequencer uses it to deal.
use bls12_381::{
    hash_to_curve::{ExpandMsgXmd, HashToCurve},
    pairing, G1Affine, G1Projective, G2Affine,
};
use serde::Deserialize;

pub const CHAIN_HASH: &str = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
pub const PUBLIC_KEY: &str = "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a";
pub const GENESIS: u64 = 1_692_803_367;
pub const PERIOD: u64 = 3;
pub const DST: &[u8] = b"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";
pub const ENDPOINTS: &[&str] = &["https://api.drand.sh", "https://api2.drand.sh", "https://drand.cloudflare.com"];

#[derive(Debug, Clone, Deserialize)]
pub struct Round {
    pub round: u64,
    pub signature: String,
    pub randomness: String,
}

pub fn round_at(unix: u64) -> u64 {
    if unix < GENESIS {
        0
    } else {
        (unix - GENESIS) / PERIOD + 1
    }
}

pub fn round_time(round: u64) -> u64 {
    GENESIS + (round.saturating_sub(1)) * PERIOD
}

/// Verifies a quicknet round; returns its 32-byte randomness (sha256 of the signature).
pub fn verify(r: &Round) -> anyhow::Result<[u8; 32]> {
    let sig: [u8; 48] = hex::decode(&r.signature)?
        .try_into()
        .map_err(|_| anyhow::anyhow!("signature is not 48 bytes"))?;
    let pk: [u8; 96] = hex::decode(PUBLIC_KEY)?.try_into().unwrap();
    let sig_pt = Option::<G1Affine>::from(G1Affine::from_compressed(&sig))
        .ok_or_else(|| anyhow::anyhow!("signature is not a G1 point"))?;
    let pk_pt = Option::<G2Affine>::from(G2Affine::from_compressed(&pk)).unwrap();
    let msg = crate::digest::sha256(&[&r.round.to_be_bytes()]);
    let h = <G1Projective as HashToCurve<ExpandMsgXmd<sha2_09::Sha256>>>::hash_to_curve(msg, DST);
    if pairing(&sig_pt, &G2Affine::generator()) != pairing(&G1Affine::from(h), &pk_pt) {
        anyhow::bail!("drand round {} failed the BLS check", r.round);
    }
    let randomness = crate::digest::sha256(&[&sig]);
    if hex::encode(randomness) != r.randomness.to_lowercase() {
        anyhow::bail!("drand round {}: randomness is not sha256(signature)", r.round);
    }
    Ok(randomness)
}

pub async fn fetch(http: &reqwest::Client, round: u64) -> anyhow::Result<(Round, [u8; 32])> {
    let mut errors = Vec::new();
    for base in ENDPOINTS {
        let url = format!("{base}/{CHAIN_HASH}/public/{round}");
        match http.get(&url).timeout(std::time::Duration::from_secs(8)).send().await {
            Ok(res) if res.status().is_success() => {
                let r: Round = res.json().await?;
                if r.round != round {
                    anyhow::bail!("drand returned round {} for {round}", r.round);
                }
                let rnd = verify(&r)?;
                return Ok((r, rnd));
            }
            Ok(res) => errors.push(format!("{base}: HTTP {}", res.status())),
            Err(e) => errors.push(format!("{base}: {e}")),
        }
    }
    anyhow::bail!("drand round {round} unavailable: {}", errors.join("; "))
}
