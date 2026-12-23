/** What the address of a session leads to, for its players and for everybody else. */
import { expect, it } from "vitest";
import type { Session } from "@lathra/sdk";
import { judge, type Raw } from "../../apps/web/src/lib/find";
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
