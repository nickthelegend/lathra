/**
 * Random numbers on testnet, through a server that proves (LATHRA_SERVER, with LATHRA_VRF_KEY_FILE and LATHRA_VRF_PAYER_FILE set there).
 * Real draws, real drand rounds, the live contract.
 */
import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { Vrf, checkRandom, connect, fetchRound, newSeed, txUrl, usualServer, TESTNET } from "../../src/index.js";
import { fundedAccount, record } from "./helpers.js";

const SERVER = usualServer();
const text = (e: unknown) => (e as { code?: string }).code ?? (e as Error).message;

describe(`random numbers from ${SERVER}`, () => {
  it("makes a number in one call, and anybody can check it", async () => {
    const lathra = await connect(Keypair.random(), { server: SERVER });
    const start = Date.now();
    const { number, id, value, txs } = await lathra.random({ min: 1, max: 100 });
    const seconds = (Date.now() - start) / 1000;
    expect(number).toBeGreaterThanOrEqual(1);
    expect(number).toBeLessThanOrEqual(100);
    for (const tx of [txs.draw, txs.prove, txs.finish]) expect(tx).toMatch(/^[0-9a-f]{64}$/);
    const again = await checkRandom(id, { min: 1, max: 100 });
    expect([again.number, again.value, again.caller]).toEqual([number, value, lathra.address]);
    expect(await (await Vrf.connect()).number(id, 1, 100)).toBe(number);
    // drand's round came after the proof was in a ledger
    expect(again.round).toBeGreaterThan(0);
    console.log(`number ${number} in ${seconds.toFixed(1)} s: ${txUrl(TESTNET, txs.draw!)}`);
    for (const what of ["draw", "prove", "finish"] as const) record(`vrf ${what}, by a server`, txs[what], what === "draw" ? id : number);
    // the same draw again: nothing is sent, and it is the same number
    const same = await lathra.random({ min: 1, max: 100, id });
    expect([same.number, same.txs.draw]).toEqual([number, null]);
  }, 180_000);

  it("gives one number per seed, and refuses what is false", async () => {
    const { kp, signer } = await fundedAccount();
    const lathra = await connect(kp, { server: SERVER });
    const seed = newSeed();
    const { id } = await lathra.random({ min: 1, max: 6, seed });
    await expect(lathra.random({ min: 1, max: 6, seed }).catch(text)).resolves.toBe("AlreadyDrawn");
    await expect(lathra.random({ min: 6, max: 1 })).rejects.toThrow(RangeError);
    const vrf = await Vrf.connect(TESTNET, signer);
    const { proof, round, value } = await vrf.checked(id);
    const { signature } = await fetchRound(round);
    expect(await vrf.check(id, proof, round, signature)).toBe(value);
    const bent = proof.slice(0, -1) + (parseInt(proof.at(-1)!, 16) ^ 1).toString(16);
    await expect(vrf.check(id, bent, round, signature)).rejects.toThrow(/Crypto/);
    await expect(vrf.check(id, proof, round - 1, signature).catch(text)).resolves.toBe("InvalidRoundSignature");
  }, 240_000);

  it("proves nothing that is not drawn on Stellar", async () => {
    const id = newSeed();
    const res = await fetch(`${SERVER}/vrf/${id}`, { method: "POST" });
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toMatch(/no such draw/);
  }, 30_000);
});
