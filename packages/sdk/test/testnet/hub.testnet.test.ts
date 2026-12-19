/**
 * SessionHub on Stellar testnet. Real transactions, recorded in
 * deployments/testnet-runs.jsonl.
 *
 * There is no Lathra enclave yet (no TDX hardware: see README "BLOCKED"), so
 * the session here names an ed25519 key that has NO attestation. The test
 * proves the contract refuses its signed result and that both players get
 * their deposits back after the timeout.
 */
import { readFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { Horizon } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  BeaconContract,
  SessionHub,
  TESTNET,
  fetchRound,
  hybridKeygen,
  roundTime,
  settleDigest,
  signHybrid,
} from "../../src/index.js";
import { adminInvokeTx, fundedAccount, record, sleep } from "./helpers.js";

const sample = new Uint8Array(readFileSync(new URL("../../../../fixtures/dcap/tdx_quote", import.meta.url)));
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const xlm = async (a: string) => {
  const acc = await horizon.loadAccount(a);
  return Number(acc.balances.find((b) => b.asset_type === "native")!.balance);
};

describe("attestation on testnet", () => {
  it("the deployed verifier accepts a real Intel-signed TDX quote (simulation)", async () => {
    const hub = await SessionHub.connect(TESTNET);
    const a = await hub.checkAttestation(sample);
    expect(a.version).toBe(4);
    expect(a.measurement).toBe("8ef444fda246f7e0d5f9a3ba0a2822ae0be7dbec5e321277d03b73b198fa2545");
    expect(a.fmspc).toBe("b0c06f000000");
    expect(a.debug).toBe(false);
  });

  it("rejects the same quote with one byte of the TD report changed (simulation)", async () => {
    const hub = await SessionHub.connect(TESTNET);
    const q = sample.slice();
    q[48 + 136] ^= 1;
    await expect(hub.checkAttestation(q)).rejects.toThrow();
  });

  it("refuses to register a key the quote does not commit to, even with its measurement allowed", async () => {
    const hub = await SessionHub.connect(TESTNET);
    const m = "8ef444fda246f7e0d5f9a3ba0a2822ae0be7dbec5e321277d03b73b198fa2545";
    const { keys } = hybridKeygen();
    const key = bytesToHex(keys.edPublic);
    const pqKey = keys.pqPublic;
    const { signer } = await fundedAccount();
    const asCaller = await SessionHub.connect(TESTNET, signer);
    await expect(asCaller.registerEnclave(sample, key, pqKey)).rejects.toMatchObject({ code: "MeasurementNotAllowed" });
    const allowTx = adminInvokeTx("allow_measurement", ["--measurement", m, "--label", "dcap-qvl SAMPLE quote, not a Lathra enclave"]);
    record("allow_measurement: dcap-qvl SAMPLE measurement (temporarily, to show the report_data check)", allowTx, m);
    try {
      expect((await hub.isMeasurementAllowed(m)).allowed).toBe(true);
      await expect(asCaller.registerEnclave(sample, key, pqKey)).rejects.toMatchObject({ code: "ReportDataMismatch" });
    } finally {
      const tx = adminInvokeTx("disallow_measurement", ["--measurement", m]);
      record("disallow_measurement: SAMPLE measurement removed again", tx, m);
    }
    expect((await hub.isMeasurementAllowed(m)).allowed).toBe(false);
    expect(await hub.getEnclave(key)).toBeNull();
  });
});

describe("session lifecycle on testnet (unattested enclave -> refund)", () => {
  it("opens, takes two deposits, refuses an unattested settle, refunds after the timeout", async () => {
    const [alice, bob, relayer] = await Promise.all([fundedAccount(), fundedAccount(), fundedAccount()]);
    const hubA = await SessionHub.connect(TESTNET, alice.signer);
    const hubB = await SessionHub.connect(TESTNET, bob.signer);
    const beacon = await BeaconContract.connect(TESTNET, relayer.signer);

    const enc = hybridKeygen();
    const enclave = bytesToHex(enc.keys.edPublic);
    const seed = crypto.getRandomValues(new Uint8Array(32));
    const round = (await beacon.currentRound()) + 8n;
    const stake = 10_000_000n; // 1 XLM
    const players = [alice.kp.publicKey(), bob.kp.publicKey()];
    const before = await Promise.all(players.map(xlm));

    const open = await hubA.openSession(alice.kp.publicKey(), {
      enclave,
      token: TESTNET.nativeToken,
      players,
      stake,
      beaconRound: round,
      seedCommitment: bytesToHex(sha256(seed)),
      timeoutSecs: 60,
    });
    const id = open.result;
    record(`open_session #${id}: alice + bob, 1 XLM each, enclave ${enclave.slice(0, 12)}… (UNATTESTED: no TDX hardware yet), drand round ${round}`, open.txHash, String(id));

    const dA = await hubA.deposit(id, alice.kp.publicKey());
    record(`deposit #${id}: alice escrows 1 XLM (SAC transfer)`, dA.txHash, null);
    const dB = await hubB.deposit(id, bob.kp.publicKey());
    record(`deposit #${id}: bob escrows 1 XLM (SAC transfer)`, dB.txHash, null);

    const s = await hubA.getSession(id);
    expect(s.deposited).toEqual([true, true]);
    expect(s.status).toBe("open");
    expect(await hubA.getEnclave(enclave)).toBeNull();

    // the session's drand round, posted once it exists
    const wait = roundTime(Number(round)) * 1000 - Date.now() + 4000;
    if (wait > 0) await sleep(wait);
    const sub = await beacon.submit(await fetchRound(Number(round)));
    record(`beacon.submit: session #${id}'s drand round ${round}`, sub.txHash, sub.result.randomness);

    // the SDK's digest matches the contract's, byte for byte
    const payouts = [stake * 2n, 0n];
    const stateRoot = bytesToHex(sha256(new TextEncoder().encode("final state")));
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 50);
    const onChain = await hubA.settleDigest({ id, payouts, stateRoot, nonce: 1n, deadline });
    const local = bytesToHex(
      settleDigest(
        { passphrase: TESTNET.passphrase, hub: TESTNET.sessionHub },
        { id, nonce: 1n, deadline, stateRoot: hexToBytes(stateRoot), randomness: hexToBytes(sub.result.randomness), payouts },
      ),
    );
    expect(local).toBe(onChain);

    // a correctly hybrid-signed result from an UNATTESTED key pair is refused on chain
    const sig = signHybrid(hexToBytes(local), enc.edSecret, enc.pqSecret);
    await expect(
      hubA.settle({ id, payouts, stateRoot, nonce: 1n, deadline, signature: bytesToHex(sig.ed), pqSignature: bytesToHex(sig.pq) }),
    ).rejects.toMatchObject({ code: "UnknownEnclave" });
    await expect(hubB.refund(id)).rejects.toMatchObject({ code: "TimeoutNotReached" });

    const left = s.timeoutAt * 1000 - Date.now() + 8000;
    if (left > 0) await sleep(left);
    const r = await hubB.refund(id);
    expect(r.result).toBe(stake * 2n);
    record(`refund #${id}: timeout passed with no attested settle; both deposits returned`, r.txHash, String(r.result));
    const after = await hubA.getSession(id);
    expect(after.status).toBe("refunded");
    const now = await Promise.all(players.map(xlm));
    // each player got the 1 XLM stake back; what is missing is only their own
    // tx fees (opening a session pays for its storage, ~0.3-0.55 XLM on testnet,
    // depending on rent and fee levels). Without the refund the loss would be at
    // least the whole stake, so "less than the stake" is the check that matters.
    for (let i = 0; i < 2; i++) expect(before[i] - now[i]).toBeLessThan(Number(stake) / 1e7);
  });
});
