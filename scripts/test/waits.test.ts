/** How long the page waits, with the answers two real servers gave to /status on 23 December 2026 (the practice one without its long key proof). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SequencerStatus } from "../../packages/sdk/src/index.js";
import { waits } from "../../apps/web/src/lib/waits.js";

const answer = (who: string) => JSON.parse(readFileSync(new URL(`answers/status-${who}.json`, import.meta.url), "utf8")) as SequencerStatus;

describe("how long the page waits", () => {
  it("for the public practice server: it matches every 6 s, so a line silent for 21 s is dead", () => {
    expect(answer("practice").accounts!.scheme).toMatch(/^none:/);
    expect(waits(answer("practice"))).toEqual({ slow: false, quietMs: 21_000, giveUpMs: 90_000 });
  });
  it("for our secure machine: one match on encrypted accounts took up to 290 s", () => {
    const w = waits(answer("machine"));
    expect(w).toEqual({ slow: true, quietMs: 615_000, giveUpMs: 630_000 });
    expect(w.quietMs).toBeGreaterThan((60 + 290) * 1000);
  });
  it("before a venue answered, and for one that says nothing about its accounts", () => {
    expect(waits(null)).toMatchObject({ slow: false, giveUpMs: 90_000 });
    expect(waits({ ...answer("machine"), accounts: undefined })).toEqual({ slow: false, quietMs: 75_000, giveUpMs: 90_000 });
  });
});
