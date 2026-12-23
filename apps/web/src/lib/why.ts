/** One reason for the result of a round, made only from its own numbers: this trader's fills and the oracle's prices. */
import type { PrivateEvent } from "@lathra/sdk";
import { px } from "./format";

export interface Told {
  /** this trader's own events, in any order */
  events: PrivateEvent[];
  /** the oracle price the round was settled at, in micro-USD */
  mark: number;
  /** the oracle price of each match, by its number */
  marks: ReadonlyMap<number, number>;
}
type Fill = Extract<PrivateEvent, { type: "fill" }>;
const average = (fills: Fill[]) => fills.reduce((sum, f) => sum + f.size * f.price, 0) / fills.reduce((n, f) => n + f.size, 0);

export function why({ events, mark, marks }: Told): string {
  const fills = events.filter((e) => e.type === "fill");
  const buys = fills.filter((f) => f.side === "long"), sells = fills.filter((f) => f.side === "short");
  if (!fills.length) return "You did not trade.";
  const out = events.find((e) => e.type === "liquidated");
  if (out) return `Your margin ran out, so the position was closed at ${px(out.mark)}.`;
  const still = fills.every((f) => marks.get(f.batch) === mark);
  if (buys.length && sells.length) return `You bought at ${px(average(buys))} and sold at ${px(average(sells))}.${still ? " The oracle price did not move." : ""}`;
  const price = average(fills);
  const did = buys.length ? "You bought" : "You sold";
  if (events.some((e) => e.type === "deleveraged")) return `${did} at ${px(price)}. The other side's margin ran out, so your position was cut.`;
  if (!still) return `${did} at ${px(price)}. The round settled at ${px(mark)}.`;
  return px(price) === px(mark) ? `${did} at the oracle price, and it did not move.` : `${did} at ${px(price)}. The oracle price stayed at ${px(mark)}.`;
}
