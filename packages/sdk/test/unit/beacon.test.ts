import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { QUICKNET, roundAt, roundMessage, roundTime, uncompressG1, verifyRound, bytesToHex } from "../../src/index.js";

const fx = JSON.parse(readFileSync(new URL("../../../../fixtures/drand/quicknet.json", import.meta.url), "utf8"));

describe("drand quicknet (real rounds from api.drand.sh)", () => {
  it("pins the key drand served", () => {
    expect(fx.info.public_key).toBe(QUICKNET.publicKey);
    expect(fx.info.period).toBe(QUICKNET.period);
    expect(fx.info.genesis_time).toBe(QUICKNET.genesisTime);
  });

  it("verifies every saved round and its randomness", () => {
    for (const r of fx.rounds) expect(verifyRound(r), `round ${r.round}`).toBe(true);
  });

  it("rejects a signature moved to another round", () => {
    const [a, b] = fx.rounds;
    expect(verifyRound({ ...a, signature: b.signature })).toBe(false);
  });

  it("rejects a randomness that is not sha256(signature)", () => {
    const r = fx.rounds[2];
    expect(verifyRound({ ...r, randomness: r.randomness.replace(/^./, r.randomness[0] === "0" ? "1" : "0") })).toBe(false);
  });

  it("uncompresses to the bytes the contract tests use", () => {
    for (const r of fx.rounds) expect(bytesToHex(uncompressG1(r.signature))).toBe(r.signature_uncompressed);
  });

  it("maps time to rounds like the contract", () => {
    expect(roundAt(QUICKNET.genesisTime - 1)).toBe(0);
    expect(roundAt(QUICKNET.genesisTime)).toBe(1);
    expect(roundAt(roundTime(34_901_231))).toBe(34_901_231);
    expect(roundAt(roundTime(34_901_231) + 2)).toBe(34_901_231);
  });

  it("hashes the round as a big-endian u64", () => {
    expect(bytesToHex(roundMessage(1))).toBe("cd2662154e6d76b2b2b92e70c0cac3ccf534f9b74eb5b89819ec509083d00a50");
  });
});
