/**
 * A new visitor's whole way through a round when storage costs 500, 1,500 and
 * 4,000 XLM per KB for 30 days. Every step costs what testnet's simulation
 * asked for it on Dec 22 2026, in KB: a simulation is about 15% over what is
 * then charged, so this is the careful side. What the wallet does about it is
 * decided by the SDK's own code.
 */
import { describe, expect, it } from "vitest";
import { EACH, LathraError, missing, reach, topUpsFor } from "../../src/index.js";

const XLM = 10_000_000;
/** KB that 30 days of each step's storage come to. */
const STEPS: [string, number][] = [
  ["Register the venue's key", 5.86],
  ["Open a round", 2.3],
  ["Deposit 100 USDC", 0],
  ["Post the drand round", 0.29], // the bot does this, unless it is gone
  ["Settle", 0.09],
];
/** A new wallet after the swap for USDC and what Stellar holds back. */
const START = 9_798;

/** The screen's own rule: a tenth of all it can get stays for the steps after opening. */
const opens = (price: number, has: number, used: number, firstRound: boolean) =>
  (firstRound ? 5.86 + 2.3 : 2.3) * price <= Number(reach(BigInt(Math.floor(has * XLM)), used)) / XLM * 0.9;

function visit(price: number, rounds = 1) {
  let has = START, used = 0;
  const rows: [string, string][] = [];
  for (let round = 0; round < rounds; round++) {
    if (!opens(price, has, used, round === 0)) return { rows: [...rows, ["Open a round", "past round"]] as [string, string][], used, has };
    for (const [name, kb] of round === 0 ? STEPS : STEPS.slice(1)) {
      const cost = kb * price;
      const n = topUpsFor(missing(name, BigInt(Math.ceil(cost * XLM)), BigInt(Math.floor(has * XLM)), used), used)!;
      [used, has] = [used + n, has + (n * Number(EACH)) / XLM - cost];
      expect(has).toBeGreaterThanOrEqual(0);
      rows.push([name, `${Math.round(cost).toLocaleString("en-US")}${n ? `, ${n} top-up${n > 1 ? "s" : ""}` : ""}`]);
    }
  }
  return { rows, used, has };
}

describe("a new visitor when storage is dear", () => {
  it("500 per KB: the first round costs 4,270 XLM and needs no top-up", () => {
    expect(visit(500)).toMatchObject({ used: 0, rows: [["Register the venue's key", "2,930"], ["Open a round", "1,150"], ["Deposit 100 USDC", "0"], ["Post the drand round", "145"], ["Settle", "45"]] });
    expect(visit(500, 5).rows).toHaveLength(21);
  });
  it("1,500 per KB: one top-up", () => {
    expect(visit(1500)).toMatchObject({ used: 1, rows: [["Register the venue's key", "8,790"], ["Open a round", "3,450, 1 top-up"], ["Deposit 100 USDC", "0"], ["Post the drand round", "435"], ["Settle", "135"]] });
  });
  it("4,000 per KB: three top-ups, and one more round after it", () => {
    expect(visit(4000)).toMatchObject({ used: 3, rows: [["Register the venue's key", "23,440, 2 top-ups"], ["Open a round", "9,200, 1 top-up"], ["Deposit 100 USDC", "0"], ["Post the drand round", "1,160"], ["Settle", "360"]] });
    expect(visit(4000, 3)).toMatchObject({ used: 4 });
    expect(visit(4000, 3).rows.at(-1)).toEqual(["Open a round", "past round"]);
  });
  it("past about 5,490 per KB no new wallet can open a first round, and the page shows a past one", () => {
    expect(visit(5400).rows.at(-1)![0]).toBe("Settle");
    expect(visit(5600).rows).toEqual([["Open a round", "past round"]]);
  });
  it("asks for nothing it does not need, and never past the limit", () => {
    const x = (n: number) => BigInt(Math.round(n * XLM));
    expect(missing("open", x(500), x(500), 0)).toBe(0n);
    expect(missing("open", x(500), x(400), 0)).toBe(x(125)); // the fee and 5% on top
    expect(missing("open", x(9_990), x(1), 3)).toBe(EACH); // no room for the whole margin: all that is left
    let no: unknown;
    try { missing("open", x(9_990), x(1), 4); } catch (e) { no = e; }
    expect(no).toBeInstanceOf(LathraError);
    expect(no).toMatchObject({ code: "FeeTooHigh", message: expect.stringMatching(/would cost 9,990 XLM .* this wallet can spend 1\. Nothing was sent\.$/) });
  });
});
