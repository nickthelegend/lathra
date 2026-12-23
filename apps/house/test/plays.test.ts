import { describe, expect, it } from "vitest";
import { play, thinkMs } from "../src/plays.js";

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

  it("plays each hand, answers after 2 to 8 seconds, and stays out of what it doesn't know", () => {
    expect([0, 0.34, 0.99].map((luck) => play("rps", 1, "10", luck))).toEqual([{ hand: "rock" }, { hand: "paper" }, { hand: "scissors" }]);
    expect([thinkMs(0), thinkMs(1)]).toEqual([2000, 8000]);
    expect(play("chess", 1, "10")).toBeNull();
  });
});
