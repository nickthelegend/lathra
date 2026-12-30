/** The page controller with real testnet contracts, no browser. Stand in for the tab's string storage only. */
import { expect, it, vi } from "vitest";
import { readTender, toStroops } from "../../packages/sdk/src/index.js";
import { savedTender, tenderDemo, type TenderDemo } from "../../apps/web/src/lib/open-tender.js";

it("reopens sealed bids after losing all four wallets and pays the same tender", async () => {
  const tab = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, s: string) => tab.set(k, s) });
  try {
    let view: TenderDemo | undefined;
    const first = tenderDemo((v) => {
      view = v;
      if (v.status === "No key exists yet") first.stop();
    });
    // Interrupt at the countdown. Every subsequent update of the old page must stop.
    const origin = first.start("1").catch((error: Error) => error);
    await vi.waitFor(() => expect(view?.status).toBe("No key exists yet"), { interval: 500, timeout: 140_000 });
    const saved = savedTender()!;
    expect(saved.id).toBe(view!.id);
    expect(saved.links).toHaveLength(4);
    expect(Object.keys(JSON.parse([...tab.values()][0])).sort()).toEqual(["id", "links", "names"]);
    const before = await readTender(saved.id!);
    expect(before.bids).toHaveLength(3);
    expect(before.bids.every((b) => b.price == null)).toBe(true);
    const resumed = tenderDemo((v) => { view = v; }, saved);
    await resumed.finish();
    expect(await origin).toEqual(new Error("You left this tender."));
    const after = await readTender(saved.id!);
    expect(after.settled && view!.paid).toBe(true);
    expect(after.bids.map((b) => b.bidder)).toEqual(before.bids.map((b) => b.bidder));
    expect(after.bids[0].price).toBe(toStroops("1"));
    expect(after.winner).toBe(before.bids[0].bidder);
    expect(after.owed).toHaveLength(0);
    console.log(String(saved.id), view!.links);
  } finally {
    vi.unstubAllGlobals();
  }
}, 360_000);
