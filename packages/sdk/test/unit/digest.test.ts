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

  it("binds a session key with the enclave domain", () => {
    const key = new Uint8Array(32).fill(1);
    const expected = sha256(new Uint8Array([...new TextEncoder().encode("lathra/enclave/v1"), ...key]));
    expect(enclaveBinding(key)).toEqual(expected);
    expect(() => enclaveBinding(new Uint8Array(31))).toThrow(/32 bytes/);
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
