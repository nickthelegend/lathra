import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { enclaveBinding, i128be, settleDigest, checkpointDigest, networkId, u64be } from "../../src/index.js";

const ctx = { passphrase: "Test SDF Network ; September 2015", hub: "CBK7S5M6GR3HXPLIQNEQSUDLYARDIVUIEWRTTEUQVKWNM2FY4SIHPG6L" };
const root = new Uint8Array(32).fill(9);
const rnd = new Uint8Array(32).fill(7);

describe("signed message encodings", () => {
  it("encodes integers big-endian like the contract", () => {
    expect(bytesToHex(u64be(1))).toBe("0000000000000001");
    expect(bytesToHex(i128be(1n))).toBe("00000000000000000000000000000001");
    expect(bytesToHex(i128be(-1n))).toBe("ff".repeat(16));
  });

  it("uses the testnet network id", () => {
    expect(bytesToHex(networkId(ctx.passphrase))).toBe(
      "cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472",
    );
  });

  it("binds the ed25519 key and the ML-DSA-65 key together", () => {
    const key = new Uint8Array(32).fill(1);
    const pq = new Uint8Array(1952).fill(2);
    const expected = sha256(new Uint8Array([...new TextEncoder().encode("lathra/enclave/v2"), ...key, ...sha256(pq)]));
    expect(enclaveBinding(key, pq)).toEqual(expected);
    expect(bytesToHex(enclaveBinding(key, new Uint8Array(1952).fill(3)))).not.toBe(bytesToHex(expected));
    expect(() => enclaveBinding(new Uint8Array(31), pq)).toThrow(/32 bytes/);
    expect(() => enclaveBinding(key, new Uint8Array(1951))).toThrow(/1952 bytes/);
  });

  it("changes when any settled field changes", () => {
    const a = { id: 1n, nonce: 1n, deadline: 100n, stateRoot: root, randomness: rnd, payouts: [2n, 0n] };
    const d = bytesToHex(settleDigest(ctx, a));
    for (const b of [
      { ...a, id: 2n },
      { ...a, nonce: 2n },
      { ...a, deadline: 101n },
      { ...a, payouts: [0n, 2n] },
      { ...a, payouts: [2n, 0n, 0n] },
      { ...a, randomness: new Uint8Array(32) },
      { ...a, stateRoot: new Uint8Array(32) },
      { ...a, mark: { price: 1n, timestamp: 0n } },
      { ...a, mark: { price: 0n, timestamp: 1n } },
    ]) {
      expect(bytesToHex(settleDigest(ctx, b))).not.toBe(d);
    }
    expect(bytesToHex(settleDigest({ ...ctx, passphrase: "Public Global Stellar Network ; September 2015" }, a))).not.toBe(d);
  });

  it("separates checkpoint and settle domains", () => {
    const c = checkpointDigest(ctx, { id: 1n, nonce: 1n, deadline: 100n, stateRoot: root });
    const s = settleDigest(ctx, { id: 1n, nonce: 1n, deadline: 100n, stateRoot: root, randomness: rnd, payouts: [] });
    expect(bytesToHex(c)).not.toBe(bytesToHex(s));
    expect(hexToBytes(bytesToHex(c)).length).toBe(32);
  });
});

// Shared with crates/sequencer/tests/digest_drand_tee.rs: both sides must produce these bytes.
describe("cross-language vectors (v2)", () => {
  const a = {
    id: 7n,
    nonce: 1n,
    deadline: 1797500000n,
    stateRoot: root,
    mark: { price: 11911057307404n, timestamp: 1797510000n },
    randomness: rnd,
    payouts: [150000000n, 50000000n],
  };
  it("settle", () => {
    expect(bytesToHex(settleDigest(ctx, a))).toMatchInlineSnapshot(`"dc79e111081bf66eec69f56a6e45cd1da9dd800df625a291fad85f305d3ac5e0"`);
  });
  it("checkpoint", () => {
    expect(bytesToHex(checkpointDigest(ctx, a))).toMatchInlineSnapshot(`"ba57be9027bcfed76a493646725ea63a8576fe7ed124d6802336039f3d41e9d7"`);
  });
  it("binding of ed [1;32] and pq [2;1952]", () => {
    expect(bytesToHex(enclaveBinding(new Uint8Array(32).fill(1), new Uint8Array(1952).fill(2)))).toMatchInlineSnapshot(`"28aece8aba14f357b76f145100376315d7ff21fc56607a1cf91bbca66d03955c"`);
  });
});
