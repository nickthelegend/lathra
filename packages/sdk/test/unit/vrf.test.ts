import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { LathraError, Vrf, isProof, newSeed, numberIn, valueOf } from "../../src/index.js";

const { public_key: key, proofs } = JSON.parse(readFileSync(new URL("../../../../fixtures/vrf/vectors.json", import.meta.url), "utf8")) as { public_key: string; proofs: { id: string; proof: string }[] };
/** A draw from testnet: finish is a3cc0d41…, and the contract says 99 for 1 to 100. */
const REAL = {
  id: "ce9310324f897c6a03247c621f5e5cdfe8cf1e0248f83733d7be8301b23f5349",
  proof: "114e2b13e206e27b7ae9535de648e1713a28707c4b56400d87890523a4649d9b214bb74fc4317cc8f255b42282cb49c804dcd8af8fa3baa9251c6eecf62f5eb62848409406b853332226784c7271882b5451810e32a48f7303fef4aeb3001a22",
  randomness: "ff650522bb75204e38930d57dc2c4728340dab57ca14c6d12ae4677cc1ca7f64",
  value: "825f6240fd2f601dcdd9b85f8c3389c1297d9a10fafa441f9e4b31debd013822",
};
/** `h` with one bit of its n-th byte changed */
const bent = (h: string, n: number) => h.slice(0, 2 * n) + (parseInt(h.slice(2 * n, 2 * n + 2), 16) ^ 1).toString(16).padStart(2, "0") + h.slice(2 * n + 2);

describe("random numbers", () => {
  it("takes the key's proofs, each for its own draw only", () => {
    for (const [i, p] of proofs.entries()) {
      expect(isProof(key, p.id, p.proof)).toBe(true);
      expect(isProof(key, proofs[(i + 1) % proofs.length].id, p.proof)).toBe(false);
    }
  });

  it("refuses a proof with a changed bit, wherever it is", () => {
    const { id, proof } = proofs[0];
    for (const n of [0, 1, 47, 48, 95]) expect(isProof(key, id, bent(proof, n))).toBe(false);
  });

  it("knows one encoding of a proof: not the short one, and not a point at infinity", () => {
    const { id, proof } = proofs[0];
    expect(isProof(key, id, bls12_381.G1.Point.fromHex(proof).toHex(true))).toBe(false);
    expect(isProof(key, id, `40${"00".repeat(95)}`)).toBe(false);
    expect(isProof(key, id, "")).toBe(false);
  });

  it("comes to the value and the number the contract stored", () => {
    expect(valueOf(REAL.id, REAL.proof, REAL.randomness)).toBe(REAL.value);
    expect(numberIn(REAL.value, 1, 100)).toBe(99);
    for (const other of [valueOf(bent(REAL.id, 0), REAL.proof, REAL.randomness), valueOf(REAL.id, bent(REAL.proof, 95), REAL.randomness), valueOf(REAL.id, REAL.proof, bent(REAL.randomness, 31))]) expect(other).not.toBe(REAL.value);
  });

  it("stays in the range, both ends included", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 300; i++) seen.add(numberIn(newSeed(), 1, 6));
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6]);
    expect(numberIn(REAL.value, 7, 7)).toBe(7);
    expect(numberIn("ff".repeat(32), 0, Number.MAX_SAFE_INTEGER)).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  });

  it("refuses a range that is none", () => {
    for (const [min, max] of [[2, 1], [-1, 5], [0.5, 2], [0, 2 ** 53], [NaN, 1]]) expect(() => numberIn(REAL.value, min, max)).toThrow(RangeError);
  });

  /** A proved draw whose server has gone quiet, and this account's own `finish` fails. `then` is the value that Stellar has afterwards. */
  const late = (no: LathraError, then: () => string | null) => {
    let failed = false;
    const vrf = Object.assign(Object.create(Vrf.prototype) as Vrf, {
      get: async (id: string) => ({ id, caller: "", seed: "", drawnAt: 0, proof: REAL.proof, round: 1, value: failed ? then() : null }),
      finish: async () => {
        failed = true;
        throw no;
      },
    });
    return vrf.made(REAL.id, () => Promise.reject(new Error("the server is gone")));
  };
  const second = new LathraError("TxFailed", "finish was included in ledger 6435444 but failed on chain");

  it("takes the number when somebody else's finish came first", async () => {
    const made = { step: "finished", prove: null, finish: null };
    expect(await late(second, () => REAL.value)).toEqual(made);
    expect(await late(new LathraError("AlreadyFinished", "AlreadyFinished"), () => REAL.value)).toEqual(made);
  });

  it("says why finish failed when there still is no number, or nobody can tell", async () => {
    await expect(late(second, () => null)).rejects.toBe(second);
    await expect(late(second, () => { throw new Error("the node does not answer"); })).rejects.toBe(second);
  });
});
