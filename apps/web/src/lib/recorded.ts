/**
 * One round on encrypted accounts that we played ourselves against our bot, as the server's recorder wrote it down (apps/house/src/record.ts;
 * the public server still has the newest one at /recording). Nothing here is made up: the numbers our trader saw, and out of each of the
 * 526,872 bytes the server held for them, the 32 it told us.
 */
import type { SealedNumber, WatchStep } from "@lathra/sdk";
import type { Recording } from "../../../house/src/recording";
import raw from "./recorded.json";

export const ROUND = raw as unknown as Recording;
export const PLAYED = new Date(ROUND.playedAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export type Held = Record<"position" | "cost" | "cash", SealedNumber>;
const accounts = ROUND.news.filter((m) => m.what === "account" && m.who === "you") as unknown as Held[];
/** Before the trade and after it. */
export const HELD = [accounts[0]!, accounts.at(-1)!] as const;
export const SAW = [ROUND.accounts[0]!, ROUND.accounts.at(-1)!] as const;
export const ORDER_BYTES = (ROUND.news.find((m) => m.what === "arrived" && m.who === "you") as { piece: string }).piece;

/** in the order the server takes them */
const NAME: Partial<Record<WatchStep, string>> = { margin: "Enough margin?", fill: "Add the trade", funding: "Pay funding", closing: "Liquidate?" };
export interface Did { say: string; /** null: not done yet */ ms: number | null; /** the one bit that was opened */ yes?: boolean }
/** What the server calculated on our account, with the time each step took there. */
export const DID: Did[] = ROUND.news.flatMap((m, i) => {
  if (m.what !== "took" || m.who !== "you" || !m.step || !NAME[m.step]) return [];
  const next = ROUND.news[i + 1];
  return [{ say: NAME[m.step]!, ms: m.ms, yes: next?.what === "opened" && "yes" in next ? next.yes : undefined }];
});
