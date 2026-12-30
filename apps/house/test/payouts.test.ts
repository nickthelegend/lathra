/** Queue unit tests. The real gate, sequencer and testnet are exercised in scripts/test/payout.testnet.test.ts. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TESTNET } from "../../../packages/sdk/src/index.js";
import { Payouts, type Candidate } from "../src/payouts.js";
import { TENDER } from "../src/plays.js";

let dir: string;
const now = 1_000_000;
const session: Candidate = {
  id: "0000000000000010", app: "tender@" + TENDER, phase: "signed", endsAt: now + 90,
  stake: "20", token: TESTNET.nativeToken, players: [],
  result: { sessionId: "16", payouts: ["19", "21"], stateRoot: "", nonce: 1, deadline: now + 900, mark: { price: "0", timestamp: 0 },
    signature: "", pqSignature: "", drandRound: 1 },
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "payouts-"));
  vi.useFakeTimers({ now: now * 1000 });
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true });
});
const read = async () => ({ status: "open", timeoutAt: now + 210 });
const pay = () => vi.fn(async () => "hash");
const quiet = () => {};

it("keeps a signed tender without a player and preserves the due time on restart", async () => {
  const send = pay();
  const queue = new Payouts(dir, read, send, quiet);
  const result = { ...session.result!, seed: "private", log: ["private"] };
  queue.remember({ ...session, result });
  expect(readFileSync(join(dir, session.id + ".json"), "utf8")).not.toContain("private");
  vi.advanceTimersByTime(74_000);
  await queue.tick();
  expect(send).not.toHaveBeenCalled();
  const restarted = new Payouts(dir, read, send, quiet);
  expect(restarted.idle).toBe(false);
  restarted.remember(session);
  vi.advanceTimersByTime(1000);
  await Promise.all([restarted.tick(), restarted.tick()]);
  await new Payouts(dir, read, send, quiet).tick();
  expect(restarted.idle).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ signed: session.result }));
  expect(readdirSync(dir)).toEqual([]);
});

it("checks again after a lost response, including across a restart", async () => {
  const send = vi.fn(async () => { throw new Error("No response."); });
  const queue = new Payouts(dir, read, send, quiet);
  queue.remember({ ...session, app: "rps" });
  vi.advanceTimersByTime(30_000);
  await queue.tick();
  expect(readdirSync(dir)).toHaveLength(1);
  await new Payouts(dir, async () => ({ ...await read(), status: "settled" }), send, quiet).tick();
  expect(send).toHaveBeenCalledTimes(1);
  expect(readdirSync(dir)).toEqual([]);
});

it("retries a proven auction with the original proof while it is open", async () => {
  const send = pay().mockRejectedValueOnce(new Error("Busy."));
  const queue = new Payouts(dir, read, send, quiet);
  const end = { winner: 1, price: "2", proof: "ab".repeat(256) };
  queue.remember({ ...session, app: "auction", result: null, proven: { contract: TESTNET.provenAuction!, end } });
  vi.advanceTimersByTime(30_000);
  await queue.tick();
  vi.advanceTimersByTime(5000);
  await queue.tick();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ proof: end }));
  expect(readdirSync(dir)).toEqual([]);
});

it("skips unknown apps, unsigned results, wrong session numbers and expired payments", async () => {
  const send = pay();
  const queue = new Payouts(dir, read, send, quiet);
  queue.remember({ ...session, app: "tender" });
  queue.remember({ ...session, phase: "running" });
  queue.remember({ ...session, id: "0000000000000011" });
  expect(readdirSync(dir)).toEqual([]);
  queue.remember(session);
  vi.advanceTimersByTime(210_000);
  await queue.tick();
  expect(send).not.toHaveBeenCalled();
  expect(readdirSync(dir)).toEqual([]);
});
