/**
 * The perps margin path on Stellar testnet with real USDC: two burner
 * traders buy testnet USDC on the DEX, open an oracle session (Reflector
 * XLM/USD) and deposit USDC margin into SessionHub. With no attested enclave
 * (BLOCKED on Phala, see README) nothing can settle it, so after the timeout
 * the margin comes back by refund. Every transaction is recorded.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import {
  BeaconContract,
  PriceFeed,
  SessionHub,
  TESTNET,
  balances,
  buyTestUsdc,
  hybridKeygen,
} from "../../src/index.js";
import { caughtUp, fundedAccount, record, sleep } from "./helpers.js";

describe("USDC margin session on testnet (unattested enclave -> refund)", () => {
  it("buys USDC, deposits margin into an oracle session and refunds it after the timeout", async () => {
    const [alice, bob] = await Promise.all([fundedAccount(), fundedAccount()]);
    for (const [name, t] of [["alice", alice], ["bob", bob]] as const) {
      const r = await buyTestUsdc(TESTNET, t.kp, "50");
      record(`usdc: ${name} adds a USDC trustline and swaps 50 XLM for ${r.received} USDC on the testnet DEX`, r.txHash, r.received);
      expect(Number(r.received)).toBeGreaterThan(5);
    }
    const margin = 50_000_000n; // 5 USDC (7 decimals)
    const before = await Promise.all([alice, bob].map((t) => balances(t.kp.publicKey())));

    const hubA = await SessionHub.connect(TESTNET, alice.signer);
    const hubB = await SessionHub.connect(TESTNET, bob.signer);
    const beacon = await BeaconContract.connect(TESTNET);
    const enc = hybridKeygen();
    const open = await hubA.openSession(alice.kp.publicKey(), {
      enclave: bytesToHex(enc.keys.edPublic),
      token: TESTNET.usdcToken,
      players: [alice.kp.publicKey(), bob.kp.publicKey()],
      stake: margin,
      beaconRound: (await beacon.currentRound()) + 8n,
      seedCommitment: bytesToHex(sha256(crypto.getRandomValues(new Uint8Array(32)))),
      timeoutSecs: 60,
      oracle: { contract: TESTNET.oracle, asset: "XLM" },
    });
    const id = open.result;
    record(`open_session #${id}: XLM-PERP margin session, USDC SAC, Reflector XLM/USD oracle, 5 USDC each (UNATTESTED enclave)`, open.txHash, String(id));
    const dA = await hubA.deposit(id, alice.kp.publicKey());
    record(`deposit #${id}: alice escrows 5 USDC margin (SAC transfer)`, dA.txHash, null);
    const dB = await hubB.deposit(id, bob.kp.publicKey());
    record(`deposit #${id}: bob escrows 5 USDC margin (SAC transfer)`, dB.txHash, null);
    const s = await hubA.getSession(id);
    expect(s.deposited).toEqual([true, true]);
    expect(s.token).toBe(TESTNET.usdcToken);

    // the mark price a settlement would have to name, checked by the hub against Reflector
    const last = (await (await PriceFeed.connect(TESTNET)).last())!;
    expect(await hubA.verifyMark(id, last)).toBe(true);

    const left = s.timeoutAt * 1000 - Date.now() + 8000;
    if (left > 0) await sleep(left);
    const r = await hubB.refund(id);
    expect(r.result).toBe(margin * 2n);
    record(`refund #${id}: no attested settle before the timeout; 5 USDC margin back to each trader`, r.txHash, String(r.result));
    await caughtUp();
    const after = await Promise.all([alice, bob].map((t) => balances(t.kp.publicKey())));
    for (let i = 0; i < 2; i++) expect(after[i].usdc).toBe(before[i].usdc);
  });
});
