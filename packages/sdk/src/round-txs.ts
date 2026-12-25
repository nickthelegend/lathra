/**
 * The transactions of one round, found by the events its contract wrote. Stellar's RPC keeps events for a limited time only,
 * about seven days on testnet: an older round is still on the ledger, but where to look is no longer told.
 */
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Session } from "./hub.js";
import type { LathraNetwork } from "./networks.js";
import { throttled } from "./throttle.js";

export interface RoundTx {
  what: "opened" | "deposit" | "checkpoint" | "settled" | "refunded" | "claimed";
  txHash: string;
  /** unix seconds */
  at: number;
  /** who paid in */
  player?: string;
}
export interface RoundTxs {
  /** in the order they happened */
  txs: RoundTx[];
  /** the RPC no longer keeps the time this round was opened: `txs` may lack some, or all */
  old: boolean;
}

/** Testnet closes a ledger every 5 seconds. */
const LEDGER_SECS = 5;
/**
 * The first ledger to read for something that happened at `since`, a little early because ledgers do not close on the second.
 * `old`: that ledger is no longer kept.
 */
export function startAt(since: number, now: number, kept: { latestLedger: number; oldestLedger: number }): { ledger: number; old: boolean } {
  const back = Math.max(0, (now - since) / LEDGER_SECS);
  const ledger = Math.floor(kept.latestLedger - back * 1.01) - 30;
  return { ledger: Math.max(kept.oldestLedger, ledger), old: kept.latestLedger - back < kept.oldestLedger };
}

const symbol = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");
const u64 = (n: bigint) => xdr.ScVal.scvU64(xdr.Uint64.fromString(String(n))).toXDR("base64");

async function find(net: LathraNetwork, contract: string, topics: string[], since: number) {
  const server = new rpc.Server(net.rpcUrl);
  const kept = await throttled(() => server.getHealth());
  const { ledger, old } = startAt(since, Date.now() / 1000, kept);
  const { events } = await throttled(() => server.getEvents({ startLedger: ledger, filters: [{ type: "contract", contractIds: [contract], topics: [topics] }], limit: 50 }));
  return { events, old };
}

export async function roundTxs(net: LathraNetwork, contract: string, round: Pick<Session, "id" | "openedAt">): Promise<RoundTxs> {
  const { events, old } = await find(net, contract, [symbol("lathra"), "*", u64(round.id)], round.openedAt);
  const txs = events.map((e): RoundTx => {
    const what = String(scValToNative(e.topic[1])) as RoundTx["what"];
    const player = what === "deposit" ? String((scValToNative(e.value) as { player: unknown }).player) : undefined;
    return { what, txHash: e.txHash, at: Date.parse(e.ledgerClosedAt) / 1000, ...(player && { player }) };
  });
  return { txs, old };
}

/** The transaction that put a drand round on the beacon contract, or null. `since`: when that number came out, in unix seconds. */
export async function beaconTx(net: LathraNetwork, round: bigint | number, since: number): Promise<string | null> {
  const { events } = await find(net, net.beacon, [symbol("beacon"), symbol("round"), u64(BigInt(round))], since);
  return events[0]?.txHash ?? null;
}
