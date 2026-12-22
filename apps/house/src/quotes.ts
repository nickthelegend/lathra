/** What the house trader offers: one bid and one ask around the oracle price. */
import { MAX_LEVERAGE, MAX_ORDER_XLM, type PerpOrder, type RestingOrder } from "../../../packages/sdk/src/index.js";

/** Distance of each quote from the oracle price: 5 basis points. */
export const SPREAD = 0.0005;
/** The house keeps its position under this many times its equity (the market allows 10). */
export const HOUSE_LEVERAGE = 9;

export interface Book {
  /** micro-USD per XLM */
  mark: number;
  /** whole XLM, negative when short */
  position: number;
  /** micro-USD */
  equity: number;
}

/**
 * The orders the house wants open. The side that shrinks its position gets the
 * room of the whole position on top, so a trader can always close.
 */
export function quotes({ mark, position, equity }: Book): PerpOrder[] {
  const room = Math.max(0, Math.floor((equity * HOUSE_LEVERAGE) / mark));
  const order = (side: "long" | "short", limit: number, size: number): PerpOrder[] => {
    const s = Math.min(Math.floor(size), MAX_ORDER_XLM);
    return s > 0 ? [{ side, kind: "limit", size: s, limit, leverage: MAX_LEVERAGE }] : [];
  };
  return [
    ...order("long", Math.floor(mark * (1 - SPREAD)), room - position),
    ...order("short", Math.ceil(mark * (1 + SPREAD)), room + position),
  ];
}

/** True when the open orders already are exactly the wanted ones. */
export function sameQuotes(open: RestingOrder[], want: PerpOrder[]): boolean {
  return (
    open.length === want.length &&
    want.every((w) => open.some((o) => o.order.side === w.side && o.order.limit === w.limit && o.remaining === w.size))
  );
}
