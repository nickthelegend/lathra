import type { Session } from "@lathra/sdk";
import { money } from "./format";

export type State = "open" | "stopped" | "settled" | "refunded";
/** "stopped": the timeout passed without a settlement, so anyone can send the money back. */
export const stateOf = (s: Session): State => (s.status !== "open" ? s.status : s.timeoutAt * 1000 < Date.now() ? "stopped" : "open");
export const STATE: Record<State, string> = { open: "Open", stopped: "Refund due", settled: "Settled", refunded: "Refunded" };

const units = (stroops: bigint) => Number(stroops) / 1e7;
export const amount = (stroops: bigint) => money(units(stroops));
/** What went in, over every trader. */
export const pot = (s: Session) => s.stake * BigInt(s.deposited.filter(Boolean).length);
