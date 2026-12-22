import { describe, expect, it } from "vitest";
import { MAX_ORDER_XLM, type RestingOrder } from "../../../packages/sdk/src/index.js";
import { HOUSE_LEVERAGE, quotes, sameQuotes } from "../src/quotes.js";

const equity = 100_000_000; // 100 USDC in micro-USD
const mark = 119_114;
const room = Math.floor((equity * HOUSE_LEVERAGE) / mark);

describe("house quotes", () => {
  it("bids under and asks over the oracle price", () => {
    const [bid, ask] = quotes({ mark, position: 0, equity });
    expect(bid).toMatchObject({ side: "long", kind: "limit", size: room });
    expect(ask).toMatchObject({ side: "short", kind: "limit", size: room });
    expect(bid.limit!).toBeLessThan(mark);
    expect(ask.limit!).toBeGreaterThan(mark);
  });

  it("always has room for its opponent to close", () => {
    // the house is short everything it may be: it asks for nothing more and bids for all of it
    const q = quotes({ mark, position: -room, equity });
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ side: "long", size: 2 * room });
  });

  it("stops quoting the growing side when losses eat its equity", () => {
    const q = quotes({ mark, position: 3000, equity: 20_000_000 });
    expect(q.map((o) => o.side)).toEqual(["short"]);
    expect(quotes({ mark, position: 0, equity: -1 })).toEqual([]);
  });

  it("never sends an order the engine would refuse for its size", () => {
    for (const o of quotes({ mark, position: 0, equity: 1e12 })) expect(o.size).toBe(MAX_ORDER_XLM);
  });

  it("leaves unchanged quotes alone", () => {
    const want = quotes({ mark, position: 0, equity });
    const open: RestingOrder[] = want.map((order, i) => ({ id: i + 1, trader: 1, remaining: order.size, order }));
    expect(sameQuotes(open, want)).toBe(true);
    expect(sameQuotes(open, quotes({ mark: mark + 200, position: 0, equity }))).toBe(false);
    expect(sameQuotes([{ ...open[0], remaining: 1 }, open[1]], want)).toBe(false);
    expect(sameQuotes(open.slice(1), want)).toBe(false);
  });
});
