/**
 * Post-quantum signatures and the oracle mark price on Stellar testnet, against
 * the deployed SessionHub v2 and the live Reflector feed. Real transactions,
 * recorded in deployments/testnet-runs.jsonl.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  BeaconContract,
  PriceFeed,
  REFLECTOR_TESTNET,
  SessionHub,
  TESTNET,
  enclaveBinding,
  hybridKeygen,
  signHybrid,
} from "../../src/index.js";
import { fundedAccount, record, sleep } from "./helpers.js";

describe("ML-DSA-65 hybrid signatures on testnet", () => {
  const k = hybridKeygen();
  const digest = sha256(new TextEncoder().encode(`lathra pq check ${Date.now()}`));
  const sig = signHybrid(digest, k.edSecret, k.pqSecret);
  const args = {
    digest: bytesToHex(digest),
    edKey: bytesToHex(k.keys.edPublic),
    signature: bytesToHex(sig.ed),
    pqKey: bytesToHex(k.keys.pqPublic),
    pqSignature: bytesToHex(sig.pq),
  };

  it("the contract computes the same quote binding as the SDK", async () => {
    const hub = await SessionHub.connect(TESTNET);
    expect(await hub.bindingFor(args.edKey, k.keys.pqPublic)).toBe(
      bytesToHex(enclaveBinding(k.keys.edPublic, k.keys.pqPublic)),
    );
  });

  it("verifies ed25519 + ML-DSA-65 in a real transaction", async () => {
    const { signer } = await fundedAccount();
    const hub = await SessionHub.connect(TESTNET, signer);
    const r = await hub.checkHybridSignatureTx(args);
    expect(r.result).toBe(true);
    record("check_hybrid_signature: ed25519 + ML-DSA-65 (FIPS 204, ctx lathra/v2) verified on chain", r.txHash, true);
  });

  it("rejects a missing PQ signature, a wrong PQ key and a tampered PQ signature", async () => {
    const hub = await SessionHub.connect(TESTNET);
    await expect(hub.checkHybridSignature({ ...args, pqSignature: undefined })).rejects.toMatchObject({
      code: "PqSignatureMissing",
    });
    const other = hybridKeygen();
    await expect(hub.checkHybridSignature({ ...args, pqKey: bytesToHex(other.keys.pqPublic) })).rejects.toThrow();
    const bad = sig.pq.slice();
    bad[500] ^= 1;
    await expect(hub.checkHybridSignature({ ...args, pqSignature: bytesToHex(bad) })).rejects.toThrow();
    // a valid PQ half does not rescue a wrong ed25519 half
    const edBad = sig.ed.slice();
    edBad[0] ^= 1;
    await expect(hub.checkHybridSignature({ ...args, signature: bytesToHex(edBad) })).rejects.toThrow();
  });
});

describe("Reflector mark price checked by SessionHub on testnet", () => {
  it("accepts the price Reflector recorded and refuses any other", async () => {
    const feed = await PriceFeed.connect(TESTNET);
    expect(await feed.decimals()).toBe(14);
    const last = await feed.last();
    expect(last).not.toBeNull();
    const at = await feed.at(last!.timestamp);
    expect(at).toEqual(last);

    const [alice, bob, relayer] = await Promise.all([fundedAccount(), fundedAccount(), fundedAccount()]);
    const hub = await SessionHub.connect(TESTNET, alice.signer);
    const beacon = await BeaconContract.connect(TESTNET, relayer.signer);
    const enc = hybridKeygen();
    const open = await hub.openSession(alice.kp.publicKey(), {
      enclave: bytesToHex(enc.keys.edPublic),
      token: TESTNET.nativeToken,
      players: [alice.kp.publicKey(), bob.kp.publicKey()],
      stake: 10_000_000n,
      beaconRound: (await beacon.currentRound()) + 8n,
      seedCommitment: bytesToHex(sha256(crypto.getRandomValues(new Uint8Array(32)))),
      timeoutSecs: 60,
      oracle: { contract: REFLECTOR_TESTNET, asset: "XLM" },
    });
    const id = open.result;
    record(`open_session #${id}: perps-style session with Reflector XLM/USD as the mark-price oracle (UNATTESTED enclave)`, open.txHash, String(id));
    const s = await hub.getSession(id);
    expect(s.oracle).toEqual({ contract: REFLECTOR_TESTNET, asset: "XLM" });

    const v = await hub.verifyMarkTx(id, last!);
    expect(v.result).toBe(true);
    record(
      `verify_mark #${id}: SessionHub read Reflector XLM/USD at ${last!.timestamp} and matched ${last!.price} (14 decimals)`,
      v.txHash,
      { price: String(last!.price), timestamp: String(last!.timestamp) },
    );
    await expect(hub.verifyMark(id, { ...last!, price: last!.price + 1n })).rejects.toMatchObject({
      code: "OraclePriceMismatch",
    });
    await expect(hub.verifyMark(id, { ...last!, timestamp: last!.timestamp + 1n })).rejects.toMatchObject({
      code: "OraclePriceMismatch",
    });
    await expect(hub.verifyMark(id, { price: 0n, timestamp: 0n })).rejects.toMatchObject({ code: "OraclePriceMismatch" });

    // nobody deposited; close it out so it does not linger
    const left = s.timeoutAt * 1000 - Date.now() + 8000;
    if (left > 0) await sleep(left);
    const r = await hub.refund(id);
    record(`refund #${id}: oracle demo session closed after its timeout (no deposits)`, r.txHash, String(r.result));
  });
});
