/** After a broken line: did the order get through? */
import { expect, it } from "vitest";
import { Arrivals } from "../../apps/web/src/lib/arrivals.js";
import type { PrivateEvent, RestingOrder } from "../../packages/sdk/src/index.js";

const waits = (id: number) => ({ id, trader: 0, remaining: 5, order: { side: "long", kind: "limit", size: 5, limit: 1, leverage: 1 } }) as RestingOrder;
const fill = (order: number) => ({ type: "fill", order, batch: 1, side: "long", size: 5, price: 1 }) as PrivateEvent;
const expired = (order: number) => ({ type: "expired", order, batch: 1, unfilled: 5 }) as PrivateEvent;
const wiped = { type: "liquidated", batch: 1, size: 5, mark: 1 } as PrivateEvent;

it("an order that filled while the line was broken did get through", () => {
  const a = new Arrivals();
  a.news({ openOrders: [], events: [] });
  a.accepted(3);
  expect(a.news({ openOrders: [], events: [fill(3), fill(5)] })).toBe(1);
});

it("so did one that waits, and one that nobody took", () => {
  const a = new Arrivals();
  expect(a.news({ openOrders: [waits(4)], events: [] })).toBe(1);
  expect(a.news({ openOrders: [waits(4)], events: [expired(6), wiped] })).toBe(1);
});

it("an order the venue does not name has not arrived", () => {
  const a = new Arrivals();
  // a page that was reloaded learns the older orders first
  a.news({ openOrders: [waits(1)], events: [fill(2)] });
  a.accepted(3);
  expect(a.news({ openOrders: [], events: [fill(2), fill(1), fill(3)] })).toBe(0);
});
