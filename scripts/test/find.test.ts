/** What the address of a session leads to, for its players and for everybody else. */
import { expect, it } from "vitest";
import type { AuctionOnStellar, Session } from "@lathra/sdk";
import { judge, proofOf, type Raw } from "../../apps/web/src/lib/find";
import { TENDER } from "../../apps/web/src/lib/hosted";
import { NET } from "../../apps/web/src/lib/net";
import { plain } from "../../apps/web/src/lib/plain";

const [SELLER, ME, B, C, SOMEBODY] = ["SELLER", "ME", "B", "C", "SOMEBODY"];
const raw = (phase: Raw["phase"], more: Partial<Raw> = {}): Raw => ({ app: "auction", phase, players: [SELLER, ME, B, C], deposited: [true, true, true, true], done: [false, false, false, false], result: null, ...more });
const chain = (status: Session["status"], more: Partial<Session> = {}) => ({ status, token: NET.nativeToken, oracle: null, players: [SELLER, ME, B, C], deposited: [true, true, false, true], stake: 200_000_000n, timeoutAt: 1000, ...more }) as Session;
const is = (r: Raw | null, s: Session | null, who: string | null = ME, app = "auction") => judge(app, r, s, who).is;

it("shows the end to everybody once Stellar has it, whether the server remembers or not", () => {
  for (const r of [raw("signed"), raw("failed"), null]) for (const who of [ME, SOMEBODY, null]) for (const s of ["settled", "refunded"] as const) expect(is(r, chain(s), who)).toBe("over");
});
it("offers a seat only where one is free, or to a player who has not played yet", () => {
  expect(is(raw("seats", { players: [SELLER, ME, null, C] }), null, SOMEBODY)).toBe("free");
  for (const phase of ["opening", "deposits", "running"] as const) {
    expect(is(raw(phase), null, ME)).toBe("free");
    expect(is(raw(phase), null, SOMEBODY)).toBe("busy");
    expect(is(raw(phase), null, null)).toBe("busy");
  }
});
it("takes a player who has played back to it, until it is paid", () => {
  expect(is(raw("running", { done: [true, true, false, false] }), null)).toBe("mine");
  expect(is(raw("drawing"), null)).toBe("mine");
  expect(is(raw("signed"), chain("open"))).toBe("mine");
  expect(is(raw("signed"), chain("open"), SOMEBODY)).toBe("busy");
});
it("says when a stake comes back, and only to whose stake is in there", () => {
  for (const r of [raw("failed"), null]) {
    expect(judge("auction", r, chain("open"), ME)).toEqual({ is: "stopped", back: { stake: "20 XLM", at: 1000 } });
    for (const who of [B, SOMEBODY, null]) expect(judge("auction", r, chain("open"), who)).toEqual({ is: "stopped", back: null });
  }
  expect(judge("auction", raw("failed"), null, ME)).toEqual({ is: "stopped", back: null });
});
it("knows a tender from Stellar alone, and not from an auction's address", () => {
  for (const status of ["settled", "refunded"] as const) expect(is(null, chain(status), SOMEBODY, TENDER)).toBe("over");
  expect(judge(TENDER, null, chain("open"), ME)).toEqual({ is: "stopped", back: { stake: "20 XLM", at: 1000 } });
  expect(is(null, chain("settled", { players: [ME, B] }), ME, TENDER)).toBe("none");
  expect(is(raw("running"), null, ME, TENDER)).toBe("none");
  expect(is(raw("running", { app: TENDER }), null, SOMEBODY, TENDER)).toBe("busy");
});
// ------------------------------------------------------------ an auction whose end is proven: on a contract of its own, and the bid goes in with the stake
const proven = (end: NonNullable<Raw["proven"]>["end"] = null) => ({ contract: NET.provenAuction!, end });
const own = (status: AuctionOnStellar["status"], more: Partial<AuctionOnStellar> = {}) => {
  const { oracle: _, ...rest } = chain("open", { deposited: [true, true, false, true] });
  return { ...rest, status, reserve: 0n, commitments: ["00", "ab", "00", "cd"], winner: 0, price: 0n, owed: [0n, 0n, 0n, 0n], ...more } as unknown as AuctionOnStellar;
};
it("takes a bidder back to a proven auction from the stake on: there is nothing more to send", () => {
  for (const phase of ["deposits", "running", "drawing", "signed"] as const) expect(judge("auction", raw(phase, { proven: proven() }), null, ME).is).toBe("mine");
  expect(judge("auction", raw("deposits", { proven: proven(), deposited: [true, false, true, true] }), null, ME).is).toBe("free");
  expect(judge("auction", raw("running", { proven: proven() }), null, SOMEBODY).is).toBe("busy");
});
it("knows a proven auction from Stellar alone, when the server has forgotten it", () => {
  for (const status of ["settled", "refunded"] as const) for (const who of [ME, SOMEBODY, null]) expect(judge("auction", null, own(status), who).is).toBe("over");
  expect(judge("auction", null, own("open"), ME)).toEqual({ is: "stopped", back: { stake: "20 XLM", at: 1000 } });
  expect(judge("auction", null, own("open"), B)).toEqual({ is: "stopped", back: null });
  expect(judge("rps", null, own("settled", { players: [ME, B], stake: 100_000_000n }), ME).is).toBe("none");
});
it("shows the server's proof only for the end that Stellar has", async () => {
  const on = { winner: 1, price: 75_000_000n }, end = { winner: 1, price: "7.5", proof: "ab".repeat(256), ms: 210 };
  const payouts = ["27.5", "12.5", "20", "20"];
  expect(await proofOf(on, raw("signed", { proven: proven(end) }), payouts, "")).toEqual({ contract: NET.provenAuction, winner: 1, price: "7.5", payouts, proof: end.proof, ms: 210 });
  for (const said of [proven({ ...end, winner: 2 }), proven({ ...end, price: "7" }), proven(), null]) {
    expect(await proofOf(on, raw("signed", { proven: said }), payouts, "")).toMatchObject({ winner: 1, price: "7.5", proof: null, ms: null });
  }
});
it("does not take one app's session for another's", () => {
  expect(is(null, null)).toBe("none");
  expect(is(raw("running"), null, ME, "rps")).toBe("none");
  expect(is(null, chain("settled"), ME, "rps")).toBe("none");
  expect(is(null, chain("settled", { players: [ME, B], stake: 100_000_000n }), ME, "rps")).toBe("over");
  expect(is(null, chain("settled", { oracle: { contract: "C", asset: "XLM" } }))).toBe("none");
});
it("puts the server's words into sentences", () => {
  expect(plain("it is over")).toBe("This round is over.");
  expect(plain("one bid each")).toBe("One bid each.");
  expect(plain("Too many questions from your network. Try again in a minute.")).toBe("Too many questions from your network. Try again in a minute.");
});
