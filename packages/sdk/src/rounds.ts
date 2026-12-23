/**
 * The rounds of several SessionHubs, read straight from the ledger in two requests: nothing to simulate, and no contract
 * interface to load first. SessionHub.listSessions gives the same rounds by asking the contract, which takes seconds.
 */
import { Address, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { SessionHub, toSession, type Session } from "./hub.js";
import type { LathraNetwork } from "./networks.js";
import { throttled } from "./throttle.js";

export interface HubRounds {
  contract: string;
  /** how many rounds it ever opened */
  count: number;
  /** the newest ones, newest first. Since v3 a hub remembers the ids of its last 48 */
  sessions: Session[];
}

const entryKey = (contract: string, key: xdr.ScVal) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));
const named = (name: string, ...more: xdr.ScVal[]) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), ...more]);
const sessionKey = (contract: string, id: bigint) => entryKey(contract, named("Session", xdr.ScVal.scvU64(xdr.Uint64.fromString(String(id)))));

/** One request, answers in the order of the keys. What the ledger does not hold is undefined. */
async function read(net: LathraNetwork, keys: xdr.LedgerKey[]): Promise<(xdr.ScVal | undefined)[]> {
  if (!keys.length) return [];
  const { entries } = await throttled(() => new rpc.Server(net.rpcUrl).getLedgerEntries(...keys));
  const found = new Map(entries.map((e) => [e.key.toXDR("base64"), e.val.type === "contractData" ? e.val.contractData.val : undefined]));
  return keys.map((k) => found.get(k.toXDR("base64")));
}

export async function readRounds(net: LathraNetwork, contracts: string[], limit = 20): Promise<HubRounds[]> {
  const heads = await read(net, contracts.flatMap((c) => [entryKey(c, xdr.ScVal.scvLedgerKeyContractInstance()), entryKey(c, named("RecentSessions"))]));
  const hubs = contracts.map((contract, i) => {
    const instance = heads[2 * i], recent = heads[2 * i + 1];
    if (instance?.type !== "scvContractInstance") throw new Error(`${contract} is not on the ledger`);
    const kept = (instance.instance.storage ?? []).find((e) => String(scValToNative(e.key)) === "SessionCount");
    const count = kept ? Number(scValToNative(kept.val)) : 0;
    // hubs before v3 keep no list: they numbered their rounds 1, 2, 3. The list has a fixed length, filled up with zeros
    const ids = recent ? (scValToNative(recent) as bigint[]).filter((id) => id > 0n) : Array.from({ length: count }, (_, k) => BigInt(count - k));
    return { contract, count, ids: ids.slice(0, limit) };
  });
  const raw = await read(net, hubs.flatMap((h) => h.ids.map((id) => sessionKey(h.contract, id))));
  let at = 0;
  return Promise.all(hubs.map(async ({ contract, count, ids }) => {
    const mine = raw.slice(at, (at += ids.length));
    return { contract, count, sessions: await Promise.all(mine.map((v, i) => (v ? toSession(scValToNative(v)) : ask(net, contract, ids[i])))) };
  }));
}

/** One round, looked for on all of these hubs in one request. Null when none of them has it live on the ledger. */
export async function readRound(net: LathraNetwork, contracts: string[], id: bigint): Promise<{ contract: string; session: Session } | null> {
  const raw = await read(net, contracts.map((c) => sessionKey(c, id)));
  const i = raw.findIndex(Boolean);
  return i < 0 ? null : { contract: contracts[i], session: toSession(scValToNative(raw[i]!)) };
}

/** An entry the ledger has put away: only the contract can still bring it. */
const ask = async (net: LathraNetwork, sessionHub: string, id: bigint) => (await SessionHub.connect({ ...net, sessionHub })).getSession(id);

export interface NumberedRound {
  contract: string;
  session: Session;
  /** 1 for the first round these hubs ever opened. Null when rounds next to it are missing from a hub's list */
  n: number | null;
}

/** The hubs' rounds as one list, newest first, each with its number in the order they opened. `since`: when each hub was deployed, in seconds. */
export function numberRounds(hubs: (HubRounds & { since: number })[]): NumberedRound[] {
  const total = hubs.reduce((a, h) => a + h.count, 0);
  const all = hubs.flatMap((h) => h.sessions.map((session) => ({ contract: h.contract, session }))).sort((a, b) => b.session.openedAt - a.session.openedAt);
  // a hub with more rounds than it lists: between its deployment and the oldest one listed, rounds are missing
  const short = hubs.filter((h) => h.sessions.length < h.count);
  const from = Math.max(0, ...short.map((h) => h.sessions.at(-1)?.openedAt ?? Infinity));
  const before = Math.min(...short.map((h) => h.since));
  return all.map((r, i) => ({ ...r, n: r.session.openedAt >= from ? total - i : r.session.openedAt < before ? all.length - i : null }));
}
