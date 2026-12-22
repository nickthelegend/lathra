import { describe, expect, it } from "vitest";
import { MAX_READS, isBusy, throttled } from "../../src/throttle.js";

const busy = { code: -32004, message: "preflight queue full; retry later" };

describe("reads against a busy RPC", () => {
  it("never has more than MAX_READS in flight, and finishes them all", async () => {
    let now = 0;
    let most = 0;
    const jobs = Array.from({ length: 40 }, (_, i) =>
      throttled(async () => {
        most = Math.max(most, ++now);
        await new Promise((r) => setTimeout(r, 2));
        now--;
        return i;
      }),
    );
    expect(await Promise.all(jobs)).toEqual(Array.from({ length: 40 }, (_, i) => i));
    expect(most).toBe(MAX_READS);
  });

  it("tries again only when the RPC says it is busy, and gives up in the end", async () => {
    let calls = 0;
    expect(await throttled(async () => { if (++calls < 3) throw busy; return "ok"; }, [1, 1, 1])).toBe("ok");
    expect(calls).toBe(3);
    calls = 0;
    await expect(throttled(async () => { calls++; throw new Error("UnknownSession"); }, [1, 1])).rejects.toThrow("UnknownSession");
    expect(calls).toBe(1);
    calls = 0;
    await expect(throttled(async () => { calls++; throw busy; }, [1, 1])).rejects.toBe(busy);
    expect(calls).toBe(3);
  });

  it("frees its place after a failure", async () => {
    await Promise.allSettled(Array.from({ length: 20 }, () => throttled(async () => { throw new Error("no"); }, [])));
    expect(await throttled(async () => 1)).toBe(1);
  });

  it("does not mistake a contract error for a busy RPC", () => {
    expect(isBusy(new Error("HostError: Error(Contract, #20)"))).toBe(false);
    expect(isBusy(new Error("Request failed with status code 429"))).toBe(true);
  });
});
