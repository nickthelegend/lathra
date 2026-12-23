/** The numbers beside the rounds: right for every round, or not there. */
import { expect, it } from "vitest";
import { numberRounds, type Session } from "../../src/index.js";

const round = (id: number, openedAt: number) => ({ id: BigInt(id), openedAt }) as Session;
const hub = (contract: string, since: number, count: number, opened: number[]) => ({ contract, since, count, sessions: opened.map((t) => round(t, t)) });
const numbers = (hubs: Parameters<typeof numberRounds>[0]) => numberRounds(hubs).map((r) => [r.session.openedAt, r.n]);

it("numbers the rounds of all hubs in the order they opened", () => {
  expect(numbers([hub("a", 5, 2, [30, 10]), hub("b", 5, 1, [20])])).toEqual([[30, 3], [20, 2], [10, 1]]);
  expect(numbers([hub("a", 5, 0, [])])).toEqual([]);
});

it("gives no number to a round when a hub no longer lists all the rounds around it", () => {
  // hub b opened 5 rounds since 50 and lists two: three more lie somewhere between 50 and 90
  const got = numbers([hub("a", 55, 3, [95, 70, 60]), hub("b", 50, 5, [100, 90]), hub("old", 1, 2, [20, 10])]);
  expect(got).toEqual([[100, 10], [95, 9], [90, 8], [70, null], [60, null], [20, 2], [10, 1]]);
});
