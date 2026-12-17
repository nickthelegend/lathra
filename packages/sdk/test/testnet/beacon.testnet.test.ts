/**
 * Beacon on Stellar testnet with live drand quicknet rounds. Every write is a
 * real transaction, recorded in deployments/testnet-runs.jsonl.
 */
import { readFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { BeaconContract, LathraError, TESTNET, fetchRound, roundTime } from "../../src/index.js";
import { fundedAccount, record, sleep } from "./helpers.js";

const fx = JSON.parse(readFileSync(new URL("../../../../fixtures/drand/quicknet.json", import.meta.url), "utf8"));

describe("beacon on testnet", () => {
  it("the deployed contract derives drand's randomness for a saved round (simulation)", async () => {
    const b = await BeaconContract.connect(TESTNET);
    const r = fx.rounds[3];
    expect(await b.verifyRound(r)).toBe(r.randomness);
  });

  it("rejects a signature for another round (simulation)", async () => {
    const b = await BeaconContract.connect(TESTNET);
    const [a, c] = fx.rounds;
    await expect(b.verifyRound({ ...a, signature: c.signature })).rejects.toMatchObject({ code: "InvalidSignature" });
  });

  it("posts the latest live round", async () => {
    const { signer } = await fundedAccount();
    const b = await BeaconContract.connect(TESTNET, signer);
    const s = await b.submit("latest");
    expect(s.result.randomness).toBe(s.drand.randomness);
    expect(await b.latest()).toBeGreaterThanOrEqual(BigInt(s.drand.round));
    record(`beacon.submit: live quicknet round ${s.drand.round} verified on chain`, s.txHash, s.result.randomness);
  });

  it("commits to a future round, refuses to reveal early, reveals once drand publishes", async () => {
    const { kp, signer } = await fundedAccount();
    const b = await BeaconContract.connect(TESTNET, signer);
    const current = await b.currentRound();
    const target = current + 12n; // ~36 s ahead of ledger time
    const tag = sha256(new TextEncoder().encode(`lathra-testnet-${Date.now()}`));
    const c = await b.commit(kp.publicKey(), target, tag);
    record(`beacon.commit: round ${target} (current ${current} at ledger time)`, c.txHash, String(c.result));

    await expect(b.reveal(c.result)).rejects.toMatchObject({ code: "RoundNotPublished" } satisfies Partial<LathraError>);

    const wait = roundTime(Number(target)) * 1000 - Date.now() + 4000;
    if (wait > 0) await sleep(wait);
    const drand = await fetchRound(Number(target));
    const rev = await b.reveal(c.result, drand.signature);
    const pre = new Uint8Array([...hexToBytes(drand.randomness), ...new Uint8Array(8), ...tag]);
    new DataView(pre.buffer).setBigUint64(32, c.result, false);
    expect(rev.result).toBe(bytesToHex(sha256(pre)));
    const stored = await b.getCommitment(c.result);
    expect(stored.output).toBe(rev.result);
    expect(stored.committedRound).toBeLessThan(target);
    record(`beacon.reveal: commitment ${c.result} opened with drand round ${target}`, rev.txHash, rev.result);
    await expect(b.reveal(c.result, drand.signature)).rejects.toMatchObject({ code: "AlreadyRevealed" });
  });
});
