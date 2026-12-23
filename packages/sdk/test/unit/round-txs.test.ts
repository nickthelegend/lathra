/** Where to start looking for a round's transactions, and when it is too late to look. */
import { expect, it } from "vitest";
import { startAt } from "../../src/index.js";

// what testnet's RPC said on 23 December 2026: seven days of ledgers, five seconds each
const kept = { latestLedger: 6_404_293, oldestLedger: 6_283_334 };
const NOW = 1_798_045_123;

it("starts a little before the ledger the round was opened in", () => {
  // the round of 459f02ac's machine: opened in ledger 6,399,051, seven hours before
  const { ledger, old } = startAt(1_798_018_913, NOW, kept);
  expect(old).toBe(false);
  expect(6_399_051 - ledger).toBeGreaterThan(0);
  expect(6_399_051 - ledger).toBeLessThan(400);
});

it("never asks for a ledger the server does not keep, and says that the round is too old", () => {
  expect(startAt(NOW - 8 * 86_400, NOW, kept)).toEqual({ ledger: kept.oldestLedger, old: true });
  // just inside: it may still find everything
  expect(startAt(NOW - 7 * 86_400 + 60, NOW, kept)).toEqual({ ledger: kept.oldestLedger, old: false });
});
