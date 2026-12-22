import { describe, expect, it } from "vitest";
import { rpc, xdr } from "@stellar/stellar-sdk";
import { MAX_FEE, offerFor, rentShort, tooDear, withMargin } from "../../src/chain.js";

const XLM = 10_000_000n;
const { FAILED, SUCCESS } = rpc.Api.GetTransactionStatus;
const result = (b64: string) => xdr.TransactionResult.fromXDR(b64, "base64");
// what testnet returned for deposit 9a878539…1bed (ledger 6381967, Dec 22 2026): rent rose after the simulation
const SHORT = "AAAAAAAAIOX/////AAAAAQAAAAAAAAAY////+wAAAAA=";
// the same result with the "trapped" code: the contract itself failed
const TRAPPED = "AAAAAAAAIOX/////AAAAAQAAAAAAAAAY/////gAAAAA=";
// the same results as the network writes them for a fee bump: fee, code -13, the inner hash, the inner result, ext
const bumped = (inner: string) =>
  result(Buffer.concat([Buffer.alloc(8), Buffer.from("fffffff3", "hex"), Buffer.alloc(32, 7), Buffer.from(inner, "base64"), Buffer.alloc(4)]).toString("base64"));

describe("room for rent", () => {
  it("leaves 1 XLM even when the simulation saw no rent", () => {
    // that deposit was simulated at 14,393 stroops; 25% on top was not enough
    expect(withMargin(14_393n)).toBe(14_393n + 10_000_000n);
  });

  it("leaves 5% once that is more, however dear storage gets", () => {
    expect([200n, 1_000n, 23_400n].map((x) => offerFor(x * XLM) / XLM)).toEqual([210n, 1_050n, 24_570n]);
  });

  it("never offers more than the wallet has", () => {
    expect(withMargin(100n * XLM, XLM, 102n * XLM)).toBe(102n * XLM);
    expect(withMargin(100n * XLM, XLM, 200n * XLM)).toBe(105n * XLM);
  });

  it("stays inside the 32-bit fee of a transaction, and never goes under the simulated fee", () => {
    expect(withMargin(4_200_000_000n)).toBe(MAX_FEE);
    expect(withMargin(4_000_000_000n)).toBeGreaterThan(4_000_000_000n);
    expect(withMargin(5_000_000_000n)).toBe(5_000_000_000n);
  });

  it("says plainly what is missing, and that nothing was sent", () => {
    const e = tooDear("open_session", 5_890_000_000n, 1_200_000_000n, "this wallet can spend");
    expect(MAX_FEE).toBeLessThan(2n ** 32n);
    expect(e.code).toBe("FeeTooHigh");
    expect(e.message).toBe("Stellar storage is unusually expensive right now: open_session would cost 589 XLM in network fees, and this wallet can spend 120. Nothing was sent.");
  });

  it("retries only the failure that rent caused", () => {
    expect(rentShort({ status: FAILED, resultXdr: result(SHORT) })).toBe(true);
    expect(rentShort({ status: FAILED, resultXdr: result(TRAPPED) })).toBe(false);
    expect(rentShort({ status: SUCCESS, resultXdr: result(SHORT) })).toBe(false);
    expect(rentShort(undefined)).toBe(false);
  });

  it("finds that failure inside a fee bump too", () => {
    const [short, trapped] = [SHORT, TRAPPED].map((r) => ({ status: FAILED, resultXdr: bumped(r) }));
    expect(short.resultXdr.result.type).toBe("txFeeBumpInnerFailed");
    expect(rentShort(short)).toBe(true);
    expect(rentShort(trapped)).toBe(false);
  });
});
