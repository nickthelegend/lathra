import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bytesToHex, decryptBid, encryptBid, hexToBytes, verifyRound } from "../../src/index.js";

const load = (name: string) => JSON.parse(readFileSync(new URL(`../../../../fixtures/drand/${name}.json`, import.meta.url), "utf8"));
const fx = load("tender"), r = load("quicknet").rounds[1];
const id = BigInt("0x" + fx.id), bidder = fx.bids[0].bidder;

describe("quicknet tender", () => {
  it("recovers the exact message and sigma of tlock-js 0.9.0 vectors", () => {
    expect(verifyRound(r)).toBe(true);
    expect(r.round).toBe(fx.round);
    for (const b of fx.bids) {
      const opened = decryptBid(r.signature, id, b.bidder, { u: hexToBytes(b.u), v: hexToBytes(b.v), w: hexToBytes(b.w) });
      expect(bytesToHex(opened.message)).toBe(b.message);
      expect(bytesToHex(opened.sigma)).toBe(b.sigma);
      expect(opened.price).toBe(BigInt(b.price));
    }
  });
  it("randomizes equal prices and opens the full unsigned range", () => {
    const seal = () => encryptBid(1000n, id, bidder, (1n << 64n) - 1n);
    const a = seal(), b = seal();
    expect(a.u).not.toEqual(b.u);
    expect(decryptBid(r.signature, id, bidder, a).price).toBe((1n << 64n) - 1n);
    expect(() => encryptBid(1000n, id, bidder, 0n)).toThrow();
    expect(() => encryptBid(1000n, id, bidder, 1n << 64n)).toThrow();
  });
  it("refuses a copy, a different round or a changed component", () => {
    const c = encryptBid(1000n, id, bidder, 1n);
    expect(() => decryptBid(r.signature, id + 1n, bidder, c)).toThrow();
    expect(() => decryptBid(r.signature, id, fx.bids[1].bidder, c)).toThrow();
    expect(() => decryptBid(load("quicknet").rounds[0].signature, id, bidder, c)).toThrow();
    for (const k of ["u", "v", "w"] as const) {
      const altered = c[k].slice();
      altered[1] ^= 1;
      expect(() => decryptBid(r.signature, id, bidder, { ...c, [k]: altered })).toThrow();
    }
  });
});
