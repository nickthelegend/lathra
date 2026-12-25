//! Checks a Groth16 proof over BN254 with Stellar's own curve functions (CAP-74, CAP-80), against the key in `vk.rs`.
use crate::vk;
use soroban_sdk::{
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec, BytesN, Env, Vec,
};

/// The field's size, big-endian. A public number has to be smaller, or two different ones would mean the same.
pub const FIELD: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d, 0x28, 0x33, 0xe8, 0x48,
    0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

pub fn in_field(x: &[u8; 32]) -> bool {
    *x < FIELD
}

/// `proof` is A (64 bytes), B (128) and C (64). A point that is not on its curve stops the call inside the host.
/// e(-A, B) * e(alpha, beta) * e(IC0 + sum(public[i] * IC[i+1]), gamma) * e(C, delta) == 1
pub fn holds(env: &Env, public: &[[u8; 32]; vk::PUBLIC], proof: &BytesN<256>) -> bool {
    if !public.iter().all(in_field) {
        return false;
    }
    let p = proof.to_array();
    let g1 = |b: &[u8]| Bn254G1Affine::from_bytes(BytesN::from_array(env, b.try_into().unwrap()));
    let g2 = |b: &[u8]| Bn254G2Affine::from_bytes(BytesN::from_array(env, b.try_into().unwrap()));
    let bn = env.crypto().bn254();
    let mut points: Vec<Bn254G1Affine> = Vec::new(env);
    let mut numbers: Vec<Bn254Fr> = Vec::new(env);
    for (ic, x) in vk::IC[1..].iter().zip(public) {
        points.push_back(g1(ic));
        numbers.push_back(Bn254Fr::from_bytes(BytesN::from_array(env, x)));
    }
    let sum = bn.g1_add(&g1(&vk::IC[0]), &bn.g1_msm(points, numbers));
    bn.pairing_check(
        vec![env, -g1(&p[..64]), g1(&vk::ALPHA), sum, g1(&p[192..])],
        vec![env, g2(&p[64..192]), g2(&vk::BETA), g2(&vk::GAMMA), g2(&vk::DELTA)],
    )
}
