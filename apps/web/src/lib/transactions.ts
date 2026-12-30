import { rpc, scValToNative, StrKey, type xdr } from "@stellar/stellar-sdk";
import { Vrf, type LathraNetwork } from "@lathra/sdk";
import { hexOf } from "./format";
import { named, type Kind } from "./runs";

export interface Entry { tx: string | null; at: number; kind: Kind; name: string; draw?: string }
const names: Record<string, [Kind, string]> = {
  opened: ["round", "Round opened"], deposit: ["round", "Deposit"], checkpoint: ["round", "Checkpoint"],
  settled: ["round", "Payout"], refunded: ["round", "Refund"], claimed: ["round", "Claim"],
  attested: ["quote", "Quote check"], enclave: ["quote", "Machine registered"], practice: ["setup", "Practice key"],
  draw: ["beacon", "Draw"], prove: ["beacon", "Draw proof"], finish: ["beacon", "Draw finished"],
  round: ["beacon", "Random number"], commit: ["beacon", "Number locked"], reveal: ["beacon", "Number revealed"],
};
function event(net: LathraNetwork, contract: string, topics: xdr.ScVal[], tx: string, at: number): Entry | null {
  const [family, step, id] = topics.map((t) => scValToNative(t));
  const hit = names[String(step)];
  if (!hit) return null;
  const draw = contract === net.vrf && family === "vrf" && id instanceof Uint8Array ? hexOf(id) : undefined;
  return { kind: hit[0], name: hit[1], tx, at, draw };
}
export const archive = (runs: { tx: string | null; at: string; label: string; result?: unknown }[]): Entry[] =>
  runs.map((r) => {
    const row = { tx: r.tx, at: Date.parse(r.at) / 1000 };
    const step = /^vrf (draw|prove|finish)\b/.exec(r.label)?.[1];
    if (!step || /refused|failed/i.test(r.label)) return { ...row, ...named(r.label) };
    const draw = step === "draw" && typeof r.result === "string" && /^[0-9a-f]{64}$/.test(r.result) ? r.result : undefined;
    return { ...row, kind: names[step][0], name: names[step][1], draw };
  });

export function merged(saved: Entry[], recent: Entry[]) {
  const seen = new Set<string>();
  return [...recent, ...saved].filter(({ tx }) => {
    if (!tx) return true; // preserve the recorded runs without a transaction hash
    if (seen.has(tx)) return false;
    seen.add(tx);
    return true;
  }).sort((a, b) => b.at - a.at);
}

const contracts = (net: LathraNetwork) => [net.sessionHub, net.practiceHub, net.provenAuction, net.vrf, net.beacon].filter((c): c is string => !!c);
/** getEvents returns oldest first. Narrow a busy window until its newest events fit. */
export async function recentTransactions(net: LathraNetwork) {
  const server = new rpc.Server(net.rpcUrl);
  const { latestLedger, oldestLedger } = await server.getHealth();
  const ids = contracts(net);
  const filters = [ids.slice(0, 3), ids.slice(3)].filter((a) => a.length).map((contractIds) => ({ type: "contract" as const, contractIds }));
  let startLedger = Math.max(oldestLedger, latestLedger - 8000);
  for (;;) {
    const { events } = await server.getEvents({ filters, startLedger, limit: 1000 });
    if (events.length < 1000 || startLedger === latestLedger) {
      return events.reverse().flatMap((e) => event(net, e.contractId!.contractId(), e.topic, e.txHash, Date.parse(e.ledgerClosedAt) / 1000) ?? []);
    }
    startLedger = Math.ceil((startLedger + latestLedger) / 2);
  }
}

/** A transaction can be older than the event window. A draw id also works. */
export async function findHash(net: LathraNetwork, hash: string, entries: Entry[]): Promise<Entry | null> {
  const known = entries.find((t) => t.tx === hash || t.draw === hash);
  if (known?.draw) return known;
  const tx = await new rpc.Server(net.rpcUrl).getTransaction(hash);
  if (tx.status === rpc.Api.GetTransactionStatus.SUCCESS) {
    for (const e of tx.events.contractEventsXdr.flat()) {
      if (!e.contractId) continue;
      const id = StrKey.encodeContract(e.contractId.value);
      if (!contracts(net).includes(id)) continue;
      const hit = event(net, id, e.body.v0.topics, hash, Number(tx.createdAt));
      if (hit) return hit;
    }
  }
  if (known) return known;
  if (net.vrf) {
    const draw = await (await Vrf.connect(net)).get(hash);
    if (draw) return { name: "Draw", kind: "beacon", draw: hash, tx: null, at: draw.drawnAt };
  }
  return null;
}
