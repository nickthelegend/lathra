import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { hybridKeygen, pqKeyHash, signHybrid, verifyHybrid } from "../../src/index.js";

describe("hybrid ed25519 + ML-DSA-65", () => {
  const k = hybridKeygen(new Uint8Array(32).fill(1), new Uint8Array(32).fill(2));
  const digest = new Uint8Array(32).fill(5);

  it("has FIPS 204 ML-DSA-65 sizes", () => {
    const sig = signHybrid(digest, k.edSecret, k.pqSecret);
    expect(k.keys.pqPublic.length).toBe(1952);
    expect(sig.pq.length).toBe(3309);
    expect(sig.ed.length).toBe(64);
    expect(pqKeyHash(k.keys.pqPublic).length).toBe(32);
  });

  it("verifies only when both halves are right", () => {
    const sig = signHybrid(digest, k.edSecret, k.pqSecret);
    expect(verifyHybrid(digest, k.keys, sig)).toBe(true);
    expect(verifyHybrid(digest, k.keys, { ed: sig.ed })).toBe(false);
    const other = hybridKeygen(new Uint8Array(32).fill(1), new Uint8Array(32).fill(9));
    expect(verifyHybrid(digest, { ...k.keys, pqPublic: other.keys.pqPublic }, sig)).toBe(false);
    const flipped = sig.pq.slice();
    flipped[100] ^= 1;
    expect(verifyHybrid(digest, k.keys, { ...sig, pq: flipped })).toBe(false);
    expect(verifyHybrid(new Uint8Array(32), k.keys, sig)).toBe(false);
  });

  it("matches the RustCrypto ml-dsa key for the same seed", () => {
    // RustCrypto ml-dsa 0.1.3 (the Soroban host's crate): from_seed([2;32]) public key, first 16 bytes
    expect(bytesToHex(k.keys.pqPublic.slice(0, 16))).toMatchInlineSnapshot(`"0a41f2500f7e596301af6e292029162b"`);
  });
});
