/** What a recorded round on encrypted accounts is: record.ts writes it, the page plays it (apps/web/src/components/Replay.tsx). */
import type { PerpOrder, WatchMsg } from "../../../packages/sdk/src/index.js";

export interface Recording {
  /** when our order left, in unix seconds. Every `at` below is in ms from then on */
  playedAt: number;
  /** the server's program */
  commit?: string;
  /** the session on Stellar, and its contract */
  sessionId: string;
  hub: string;
  tx: { opened: string; deposit: string; payout: string };
  /** what each put in and got back, in stroops: ours first, then our bot's */
  stake: string;
  payouts: string[];
  order: PerpOrder;
  /** what one match takes there, as it was measured when the round began */
  about: number | null;
  /** all that the server told our own line about our account and its work */
  news: WatchMsg[];
  /** our account as it was opened for us, whenever it changed */
  accounts: { at: number; position: number; cost: number; cash: number }[];
  /** we asked for the money, both signatures were there, the payout was on Stellar */
  left: number;
  signed: number;
  paid: number;
}
