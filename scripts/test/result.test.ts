/** What a round's end says: amounts that add up to the pot, a reason from the real numbers, and who is who. */
import { expect, it } from "vitest";
import type { PrivateEvent } from "@lathra/sdk";
import { shares } from "../../apps/web/src/lib/format.js";
import { losingBid, nameAll } from "../../apps/web/src/lib/names.js";
import { why } from "../../apps/web/src/lib/why.js";

const sum = (l: number[]) => Math.round(l.reduce((a, b) => a + b, 0) * 100) / 100;

it("payouts shown in cents add up to the pot", () => {
  expect(shares([998_750_000n, 1_001_250_000n])).toEqual([99.88, 100.12]); // one by one: 99.88 and 100.13
  expect(shares([1_622_300_000n, 377_700_000n])).toEqual([162.23, 37.77]);
  expect(shares([])).toEqual([]);
  // four traders, amounts all over the place
  for (let seed = 1n; seed < 400n; seed++) {
    const cuts = [seed * 7_919_333n, seed * 5_104_729n, seed * 1_299_709n].map((x) => x % 1_300_000_000n);
    const paid = [...cuts, 4_000_000_000n - cuts.reduce((a, b) => a + b, 0n)];
    expect(sum(shares(paid))).toBe(400);
    shares(paid).forEach((x, i) => expect(Math.abs(x - Number(paid[i]) / 1e7)).toBeLessThan(0.01));
  }
});

const fill = (side: "long" | "short", size: number, price: number, batch = 1): PrivateEvent => ({ type: "fill", order: batch, batch, side, size, price });
const at = (...marks: number[]) => new Map(marks.map((m, i) => [i + 1, m]));

it("says why a round paid what it paid", () => {
  expect(why({ events: [], mark: 113_700, marks: at() })).toBe("You did not trade.");
  expect(why({ events: [fill("long", 1000, 113_757)], mark: 113_700, marks: at(113_700) })).toBe("You bought at 0.11376. The oracle price stayed at 0.11370.");
  expect(why({ events: [fill("short", 1000, 113_643)], mark: 113_700, marks: at(113_700) })).toBe("You sold at 0.11364. The oracle price stayed at 0.11370.");
  expect(why({ events: [fill("long", 1000, 113_700)], mark: 113_700, marks: at(113_700) })).toBe("You bought at the oracle price, and it did not move.");
  expect(why({ events: [fill("long", 1000, 113_757)], mark: 114_020, marks: at(113_700) })).toBe("You bought at 0.11376. The round settled at 0.11402.");
  expect(why({ events: [fill("long", 1000, 113_757), fill("short", 1000, 113_643, 2)], mark: 113_700, marks: at(113_700, 113_700) })).toBe("You bought at 0.11376 and sold at 0.11364. The oracle price did not move.");
  // two fills count by their size
  expect(why({ events: [fill("short", 300, 100_000), fill("short", 100, 104_000, 2)], mark: 90_000, marks: at(100_000, 100_000) })).toBe("You sold at 0.10100. The round settled at 0.09000.");
  expect(why({ events: [fill("long", 9000, 121_000), { type: "liquidated", batch: 1, size: 9000, mark: 113_700 }], mark: 113_700, marks: at(113_700) })).toBe("Your margin ran out, so the position was closed at 0.11370.");
});

it("does not say that the price stood still when it does not know", () => {
  expect(why({ events: [fill("long", 1000, 113_757)], mark: 113_700, marks: at() })).toBe("You bought at 0.11376. The round settled at 0.11370.");
});

it("names this browser and the bots, and nobody else", () => {
  expect(nameAll(["A", "B"], "B", ["A"])).toEqual(["Bot", "You"]);
  expect(nameAll(["A", "B", "C", "D"], "A", ["B", "D"])).toEqual(["You", "Bot 1", "Trader C", "Bot 2"]);
  expect(nameAll(["A", "B"], null, [])).toEqual(["Trader A", "Trader B"]);
});

it("an auction's losing bids say what the price gives away, and no more", () => {
  expect(losingBid("17.42", 1, null)).toBe("17.42"); // two bidders: the price is the loser's
  expect(losingBid("17.42", 2, "12")).toBe("17.42"); // I bid less, so it was the other loser
  expect(losingBid("17.42", 2, "17.42")).toBe("17.42 or less"); // it was me: the other stays open
  expect(losingBid("17.42", 2, null)).toBe("17.42 or less"); // the winner, or somebody who looks: one of the two
  expect(losingBid("17.42", 3, "12")).toBe("17.42 or less");
});
