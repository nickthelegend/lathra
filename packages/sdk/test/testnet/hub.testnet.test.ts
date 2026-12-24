/**
 * SessionHub on Stellar testnet. Real transactions, recorded in
 * deployments/testnet-runs.jsonl.
 *
 * There is no attested Lathra enclave yet (no TDX hardware: see README), so
 * the session here names an ed25519 key that has NO attestation. The test
 * proves the contract refuses its signed result and that both players get
 * their deposits back after the timeout.
 */
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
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
  newSalt,
  practiceNet,
  readRound,
  readRounds,
  roundTime,
  settleDigest,
  signHybrid,
} from "../../src/index.js";
import { adminInvokeTx, caughtUp, feesPaid, fundedAccount, record, sleep } from "./helpers.js";

const sample = new Uint8Array(readFileSync(new URL("../../../../fixtures/dcap/tdx_quote", import.meta.url)));
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const xlm = async (a: string) => {
  const acc = await horizon.loadAccount(a);
  return Number(acc.balances.find((b) => b.asset_type === "native")!.balance);
};

/** The hub of Dec 17: it numbered its sessions and keeps no list of them. */
const V2 = "CDX2GDVRSAHUEGG5XHD5IKSEVFMILJOYNZ32PCO7FJQ5BPDN6S5UZBIF";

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

  // changes the live contract's allowlist for five seconds, so it runs only for who names the key to do it with
  it.skipIf(!process.env.LATHRA_ADMIN)("refuses to register a key the quote does not commit to, even with its measurement allowed", async () => {
    const hub = await SessionHub.connect(TESTNET);
    const m = "8ef444fda246f7e0d5f9a3ba0a2822ae0be7dbec5e321277d03b73b198fa2545";
    const { keys } = hybridKeygen();
    const key = bytesToHex(keys.edPublic);
    const pqKey = keys.pqPublic;
    const { signer } = await fundedAccount();
    const asCaller = await SessionHub.connect(TESTNET, signer);
    await expect(asCaller.registerEnclave(sample, key, pqKey)).rejects.toMatchObject({ code: "MeasurementNotAllowed" });
    const refused = await asCaller.refusedRegistration(sample, key, pqKey);
    expect(refused.code).toBe("MeasurementNotAllowed");
    record("register_enclave REFUSED by the attested hub (MeasurementNotAllowed): a genuine Intel quote of a build that is not Lathra's", refused.txHash, "FAILED on chain");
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

describe("session ids on testnet", () => {
  it("opens four sessions at the same moment without a race for one id", async () => {
    const accounts = await Promise.all(Array.from({ length: 4 }, fundedAccount));
    const beacon = await BeaconContract.connect(TESTNET);
    const round = (await beacon.currentRound()) + 40n;
    const enclave = bytesToHex(hybridKeygen().keys.edPublic);
    const hubs = await Promise.all(accounts.map((a) => SessionHub.connect(TESTNET, a.signer)));
    const salts = accounts.map(() => newSalt());
    const expected = await Promise.all(accounts.map((a, i) => hubs[i].sessionIdFor(a.kp.publicKey(), salts[i])));
    const players = accounts.slice(0, 2).map((a) => a.kp.publicKey());
    const opened = await Promise.all(
      accounts.map((a, i) =>
        hubs[i].openSession(a.kp.publicKey(), {
          enclave, token: TESTNET.nativeToken, players, stake: 10_000_000n, beaconRound: round,
          seedCommitment: bytesToHex(sha256(crypto.getRandomValues(new Uint8Array(32)))), timeoutSecs: 60, salt: salts[i],
        }),
      ),
    );
    expect(opened.map((o) => o.result)).toEqual(expected);
    expect(new Set(expected).size).toBe(4);
    opened.forEach((o, i) => record(`open_session ${i + 1} of 4 sent at the same moment: id known before sending (caller-salted)`, o.txHash, String(o.result)));
    const recent = (await hubs[0].listSessions(48)).map((s) => s.id);
    for (const id of expected) expect(recent).toContain(id);
  });

  it("reads the same rounds straight from the ledger as the contracts list themselves", async () => {
    const nets = [TESTNET, practiceNet(TESTNET), { ...TESTNET, sessionHub: V2 }];
    const [asked, read] = await Promise.all([
      Promise.all(nets.map(async (net) => { const hub = await SessionHub.connect(net); return { count: await hub.sessionCount(), sessions: await hub.listSessions(30) }; })),
      readRounds(TESTNET, nets.map((n) => n.sessionHub), 30),
    ]);
    // somebody may open or settle one between the two answers, so only what both hold is compared, and that must be nearly all
    read.forEach((r, i) => {
      const same = r.sessions.filter((s) => asked[i].sessions.some((a) => isDeepStrictEqual(a, s)));
      expect(r.sessions).toHaveLength(Math.min(30, r.count));
      expect(same.length).toBeGreaterThanOrEqual(r.sessions.length - 3);
      expect(Math.abs(r.count - asked[i].count)).toBeLessThanOrEqual(3);
    });
    const { contract, sessions: [newest] } = read[1];
    expect(await readRound(TESTNET, nets.map((n) => n.sessionHub), newest.id)).toMatchObject({ contract, session: { id: newest.id, players: newest.players } });
    expect(await readRound(TESTNET, nets.map((n) => n.sessionHub), 123n)).toBeNull();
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
    // ... and not only in a simulation: the same call, sent, fails in a ledger and moves nothing
    const refused = await hubA.refusedSettle(
      { id, payouts, stateRoot, nonce: 1n, deadline, signature: bytesToHex(sig.ed), pqSignature: bytesToHex(sig.pq) },
      enclave,
    );
    expect(refused.code).toBe("UnknownEnclave");
    expect((await hubA.getSession(id)).status).toBe("open");
    record(`settle #${id} REFUSED by the attested hub (UnknownEnclave): a valid hybrid signature from a key without attestation`, refused.txHash, "FAILED on chain");
    await expect(hubB.refund(id)).rejects.toMatchObject({ code: "TimeoutNotReached" });

    const left = s.timeoutAt * 1000 - Date.now() + 8000;
    if (left > 0) await sleep(left);
    const r = await hubB.refund(id);
    expect(r.result).toBe(stake * 2n);
    record(`refund #${id}: timeout passed with no attested settle; both deposits returned`, r.txHash, String(r.result));
    const after = await hubA.getSession(id);
    expect(after.status).toBe("refunded");
    await caughtUp();
    const now = await Promise.all(players.map(xlm));
    // each player got the whole stake back: what is missing is, to the stroop, the fees the network charged them
    for (let i = 0; i < 2; i++) {
      expect(BigInt(Math.round((before[i] - now[i]) * 1e7))).toBe(await feesPaid(players[i]));
    }
  });
});
