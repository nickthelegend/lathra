import type { Session } from "@lathra/sdk";
import { money } from "./format";

export type State = "open" | "empty" | "stopped" | "settled" | "refunded";
/** Once the timeout has passed without a settlement: "stopped" when money is in it, which anyone can send back; "empty" when nobody paid in. */
export const stateOf = (s: Session): State => (s.status !== "open" ? s.status : s.timeoutAt * 1000 > Date.now() ? "open" : s.deposited.some(Boolean) ? "stopped" : "empty");
export const STATE: Record<State, string> = { open: "Open", empty: "Never started", stopped: "Refund due", settled: "Settled", refunded: "Refunded" };

const units = (stroops: bigint) => Number(stroops) / 1e7;
export const amount = (stroops: bigint) => money(units(stroops));
/** What went in, over every trader. */
export const pot = (s: Session) => s.stake * BigInt(s.deposited.filter(Boolean).length);
