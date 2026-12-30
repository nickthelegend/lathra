import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { TENDER, patience, play, plays, thinkMs } from "../src/plays.js";

describe("what a bot sends", () => {
  it("bids between 20% and 90% of the stake, whatever the stake, and never when it sells", () => {
    for (const stake of ["20", "0.5", "100"]) {
      for (const luck of [0, 0.5, 0.999999]) {
        const { bid } = play("auction", 1, stake, luck) as { bid: string };
        expect(Number(bid)).toBeGreaterThanOrEqual(Number(stake) * 0.2 - 0.005);
        expect(Number(bid)).toBeLessThanOrEqual(Number(stake) * 0.9 + 0.005);
        expect(bid).toMatch(/^\d+\.\d\d$/);
      }
    }
    expect(play("auction", 1, "0.001", 0.5)).toEqual({ bid: "0.001" }); // too small for two places: still more than 0
    expect(play("auction", 0, "20")).toBeNull();
  });

  it("asks a price for the job in our tender, known by its code, and never gives the job", () => {
    const wasm = readFileSync(new URL("../../web/public/tender.wasm", import.meta.url));
    expect(createHash("sha256").update(wasm).digest("hex")).toBe(TENDER);
    const ours = `tender@${TENDER}`;
    expect([0, 0.5, 0.999999].map((luck) => play(ours, 2, "20", luck))).toEqual([{ price: "4.00" }, { price: "11.00" }, { price: "18.00" }]);
    expect(play(ours, 0, "20")).toBeNull();
    // somebody else's app of the same name could keep a bot's stake
    const theirs = `tender@${"0".repeat(64)}`;
    expect([ours, "auction", "rps", theirs, "tender", "chess"].map(plays)).toEqual([true, true, true, false, false, false]);
    expect(play(theirs, 1, "20")).toBeNull();
    // Stellar holds a result's stakes for 120 seconds
    expect([ours, "auction"].map(patience)).toEqual([90, 45]);
  });

  it("plays each hand, answers after 2 to 8 seconds, and stays out of what it doesn't know", () => {
    expect([0, 0.34, 0.99].map((luck) => play("rps", 1, "10", luck))).toEqual([{ hand: "rock" }, { hand: "paper" }, { hand: "scissors" }]);
    expect([thinkMs(0), thinkMs(1)]).toEqual([2000, 8000]);
    expect(play("chess", 1, "10")).toBeNull();
  });
});
