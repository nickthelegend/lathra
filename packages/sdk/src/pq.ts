/**
 * Post-quantum half of Lathra's hybrid signature: ML-DSA-65 (FIPS 204),
 * context "lathra/v2", over the same 32-byte digest the ed25519 half signs.
 * SessionHub checks it on chain with the CAP-87 host function
 * `ml_dsa_65_verify` (Protocol 30); this module mirrors that check off chain.
 */
import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ML_DSA_65_PK_LEN, ML_DSA_65_SIG_LEN, PQ_CONTEXT } from "./digest.js";

const ctx = new TextEncoder().encode(PQ_CONTEXT);

export interface HybridKeys {
  /** 32-byte ed25519 public key */
  edPublic: Uint8Array;
  /** 1952-byte ML-DSA-65 public key */
  pqPublic: Uint8Array;
}

export interface HybridSignature {
  /** 64 bytes */
  ed: Uint8Array;
  /** 3309 bytes */
  pq: Uint8Array;
}

/** sha256 of an ML-DSA-65 public key: what `get_enclave` shows as pq_key_hash. */
export function pqKeyHash(pqPublic: Uint8Array): Uint8Array {
  if (pqPublic.length !== ML_DSA_65_PK_LEN) throw new Error(`ML-DSA-65 key must be ${ML_DSA_65_PK_LEN} bytes`);
  return sha256(pqPublic);
}

/** Signs a 32-byte digest with both keys (the enclave does this in Rust; this is for tools and tests). */
export function signHybrid(digest: Uint8Array, edSecret: Uint8Array, pqSecret: Uint8Array): HybridSignature {
  if (digest.length !== 32) throw new Error("digest must be 32 bytes");
  return { ed: ed25519.sign(digest, edSecret), pq: ml_dsa65.sign(digest, pqSecret, { context: ctx }) };
}

/** The contract's rule, off chain: both halves must verify. */
export function verifyHybrid(digest: Uint8Array, keys: HybridKeys, sig: Partial<HybridSignature>): boolean {
  if (!sig.ed || !sig.pq) return false;
  if (sig.pq.length !== ML_DSA_65_SIG_LEN) return false;
  return ed25519.verify(sig.ed, digest, keys.edPublic) && ml_dsa65.verify(sig.pq, digest, keys.pqPublic, { context: ctx });
}

/** A fresh hybrid key pair (32-byte seeds in, keys out). */
export function hybridKeygen(edSeed?: Uint8Array, pqSeed?: Uint8Array) {
  const edSecret = edSeed ?? ed25519.utils.randomSecretKey();
  const pq = ml_dsa65.keygen(pqSeed);
  return {
    edSecret,
    pqSecret: pq.secretKey,
    keys: { edPublic: ed25519.getPublicKey(edSecret), pqPublic: pq.publicKey } as HybridKeys,
  };
}
