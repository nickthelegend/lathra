import { describe, expect, it } from "vitest";
import { commitBid, explain, FALSE_END, HUB_ERRORS, MAX_AUCTION_STAKE, payoutsOf, proofSession, PROVEN_ERRORS, secretBid, TESTNET, VRF_ERRORS } from "../../src/index.js";

describe("the proven auction, worked out here", () => {
  it("names a session as the server does (crates/sequencer/src/proven.rs)", () => {
    expect(proofSession(TESTNET, "CDM23UVUHDT3QQIV4JEENKIFXEEOXIS7RATFW3Q7HZ4QB6FWTSVVPQ2P", 0x0123456789abcdefn)).toBe("00fc41959dce4f9cd5c5e7bad2209a82431b67bc50b6dc8599b2f563d16c387e");
  });
  it("makes the same commitment as the prover (crates/auction-proof/tests/prover.rs)", () => {
    const session = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0")).join("");
    expect(commitBid(session, 1, { bid: 120n, blinding: `0001${"07".repeat(30)}` })).toBe("25d06c95cd5358aa4a69f0e29697201da86da140efce43b6d45285a640b7e07b");
  });
  it("blinds each bid anew, and the blinding fits the field", () => {
    const [a, b] = [secretBid(5n), secretBid(5n)];
    expect(a.blinding).toMatch(/^00[0-9a-f]{62}$/);
    expect(a.blinding).not.toBe(b.blinding);
  });
  it("takes a stake that can be paid out twice over", () => {
    expect(MAX_AUCTION_STAKE).toBe(4_611_686_018_427_387_903n);
    expect(payoutsOf(2, MAX_AUCTION_STAKE, { winner: 1, price: MAX_AUCTION_STAKE })[0]).toBeLessThan(2n ** 63n);
  });
  it("knows an end that is false from a node that doesn't answer", () => {
    const code = (text: string, table = PROVEN_ERRORS) => explain(text, table).code;
    const crypto = "HostError: Error(Crypto, InvalidInput)\n\nEvent log (newest first):";
    expect([code("HostError: Error(Contract, #1)"), code("HostError: Error(Contract, #2)"), code(crypto)]).toEqual(FALSE_END);
    for (const other of ["fetch failed", "HostError: Error(Contract, #16)", "HostError: Error(Storage, MissingValue)"]) expect(FALSE_END).not.toContain(code(other));
    expect(code(crypto, VRF_ERRORS)).toBe("BadProof");
    expect(explain(crypto, VRF_ERRORS).message).toContain("Crypto"); // whoever looked for the ledger's word still finds it
    expect(code(crypto, HUB_ERRORS)).toBe("Rpc"); // there it is a quote
  });
  it("moves the price inside the stakes, as the contract does", () => {
    expect(payoutsOf(4, 200n, { winner: 2, price: 75n })).toEqual([275n, 200n, 125n, 200n]);
    expect(payoutsOf(3, 200n, { winner: 0, price: 0n })).toEqual([200n, 200n, 200n]);
  });
});
