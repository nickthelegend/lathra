/**
 * What an address with a session's id leads to: /demos/auction/447b444ee54f7e63. The server says how far it is. Once it is over,
 * or when the server was started anew and has forgotten it, Stellar has the last word.
 */
import { ProvenAuction, SessionHub, fromStroops, keypairSigner, readRound, roundTxs, type AuctionOnStellar, type LathraError, type Session } from "@lathra/sdk";
import { tokenName } from "./format";
import { NotConnected, link, wallet, type Settled, type State } from "./lathra";
import { me } from "./names";
import { NET, readProven } from "./net";
import { places } from "./place";
import { TENDER } from "./hosted";
import type { Message, Play } from "./play";
import { ATTESTED, PRACTICE } from "./sessions";

/** The part of the server's answer that decides. */
export interface Raw extends Pick<State, "app" | "phase"> {
  players: (string | null)[];
  deposited: boolean[];
  done: boolean[];
  result: Settled["result"];
  /** an auction whose end is proven, and that end once it is there */
  proven?: { contract: string; end: { winner: number; price: string; proof: string; ms?: number } | null } | null;
}
export type Found =
  | { is: "asking" }
  /** there is a seat, or this browser has one and has not played yet. `attested`: it runs in a secure machine that this browser has checked */
  | { is: "free"; attested?: boolean }
  /** this browser has sent its part, and it goes on */
  | { is: "mine" }
  | { is: "busy" }
  /** `back`: this browser's stake, like "20 XLM", and when it can go back, in unix seconds. null: it has none in there */
  | { is: "stopped"; back: { stake: string; at: number } | null; failed?: boolean }
  | { is: "over" }
  | { is: "none" };

/** Stellar does not say which app a session was. These are the demos' own terms (Auction.tsx, Rps.tsx, lib/tender.ts). */
type OnChain = Session | AuctionOnStellar;
const LIKE: Record<string, (s: OnChain) => boolean> = {
  auction: (s) => s.token === NET.nativeToken && !("oracle" in s && s.oracle) && s.players.length === 4 && s.stake === 200_000_000n,
  [TENDER]: (s) => s.token === NET.nativeToken && "oracle" in s && !s.oracle && s.players.length === 4 && s.stake === 200_000_000n,
  rps: (s) => s.token === NET.nativeToken && "oracle" in s && !s.oracle && s.players.length === 2 && s.stake === 100_000_000n,
};

/** `raw`: null when the server does not know it. `chain`: null when Stellar does not. */
export function judge(app: string, raw: Raw | null, chain: OnChain | null, mine: string | null): Found {
  if (raw ? raw.app !== app : !chain || !LIKE[app]?.(chain)) return { is: "none" };
  if (chain && chain.status !== "open") return { is: "over" };
  const seat = mine ? (raw ?? chain!).players.indexOf(mine) : -1;
  if (!raw || raw.phase === "failed") return { is: "stopped", back: chain?.deposited[seat] ? { stake: `${fromStroops(chain.stake)} ${tokenName(chain.token, NET)}`, at: chain.timeoutAt } : null };
  if (raw.phase === "seats") return { is: "free" };
  if (seat < 0) return { is: "busy" };
  if (raw.proven && raw.deposited[seat]) return { is: "mine" }; // the bid went in with the stake
  return { is: raw.done[seat] || raw.phase === "drawing" || raw.phase === "signed" ? "mine" : "free" };
}

const isId = (id: string) => /^[0-9a-f]{16}$/.test(id);
interface Hit { session: OnChain; contract: string }
const gone = (e: LathraError) => (e.code === "UnknownSession" ? null : Promise.reject(e));
/** An auction is on its own contract. Another demo's session is on the practice contract, or on the attested one once its server is. The retired ones never had any. */
async function onStellar(id: string): Promise<Hit | null> {
  const n = BigInt(`0x${id}`), hubs = [PRACTICE, ATTESTED];
  try {
    const [hit, auction] = await Promise.all([readRound(NET, hubs.map((h) => h.contract), n), NET.provenAuction ? readProven().then((a) => a.getSession(n)).catch(gone) : null]);
    if (auction) return { session: auction, contract: NET.provenAuction! };
    if (hit) return hit;
    // the ledger may have put it away: only the contract can still bring it
    const all = await Promise.all(hubs.map(async (hub): Promise<Hit | null> => (await hub.connect()).getSession(n).then((session) => ({ session, contract: hub.contract }), gone)));
    return all.find(Boolean) ?? null;
  } catch {
    throw new NotConnected("Stellar did not answer.");
  }
}

/** Our server, or the secure machine beside it, whichever has this one. Null: neither. */
async function ask(id: string): Promise<{ raw: Raw; attested: boolean } | null> {
  const available = await places().catch(() => { throw new NotConnected("Not connected"); });
  for (const { seq, attested } of available) {
    const res = seq && (await fetch(`${seq.url}/sessions/${id}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null));
    if (res?.status === 404) continue;
    if (!res?.ok) throw new NotConnected("Our server doesn’t answer.");
    return { raw: (await res.json()) as Raw, attested };
  }
  return null;
}

/** `play`: how it ended, for one that is over. */
export async function find(app: string, id: string): Promise<{ found: Found; play?: Partial<Play> }> {
  if (!isId(id)) return { found: { is: "none" } };
  const asked = await ask(id).catch((e: Error) => e);
  const raw = asked instanceof Error ? null : (asked?.raw ?? null);
  const hit = !raw || raw.phase === "signed" || raw.phase === "failed" ? await onStellar(id) : null;
  const found = judge(app, raw, hit?.session ?? null, me());
  if (found.is === "over") return { found, play: await end(app, id, raw, hit!) };
  if (asked instanceof Error) throw asked; // only the server knows how one goes on
  return { found: found.is === "free" ? { ...found, attested: asked?.attested } : found };
}

/** As the players' own pages had it before they were reloaded, or what everybody may know. */
async function end(app: string, id: string, raw: Raw | null, { session: s, contract }: Hit): Promise<Partial<Play>> {
  const mine = me(), you = mine ? s.players.indexOf(mine) : -1;
  const [txHash, told] = await Promise.all([
    // Stellar's server lists a week: after that the round's ticket is what there is
    roundTxs(NET, contract, s).then(({ txs }) => txs.find((t) => t.what === s.status)?.txHash ?? "", () => ""),
    raw && you >= 0 ? listen(app, id, you).catch(() => null) : null,
  ]);
  const refunded = s.status === "refunded";
  const payouts = refunded ? s.deposited.map((d) => fromStroops(d ? s.stake : 0n)) : s.payouts.map(fromStroops);
  const auction = "commitments" in s ? s : null;
  return {
    id, you, commitment: auction?.commitments[you] ?? null, ...told,
    end: { payouts, you: payouts[you] ?? "", txHash, txs: [], refunded, result: raw?.result ?? null, proven: auction && !refunded ? await proofOf(auction, raw, payouts, txHash) : null, owed: fromStroops(auction?.owed[you] ?? 0n) },
  };
}
/** Winner and price as the contract has them. The proof is in the server's answer, and in the transaction that paid. */
export async function proofOf(s: Pick<AuctionOnStellar, "winner" | "price">, raw: Raw | null, payouts: string[], txHash: string): Promise<Settled["proven"]> {
  const [price, said] = [fromStroops(s.price), raw?.proven?.end];
  const same = said?.winner === s.winner && said.price === price ? said : null;
  const proof = same?.proof ?? (txHash ? await readProven().then((a) => a.endIn(txHash)).then((e) => e.proof, () => null) : null);
  return { contract: NET.provenAuction!, winner: s.winner, price, payouts, proof, ms: same?.ms ?? null };
}

/** The server tells its own players again what the app told them. */
async function listen(app: string, id: string, you: number): Promise<Pick<Play, "state" | "heard">> {
  const s = await (await link(app)).open(id);
  const heard: Message[] = [];
  const last = (m: Message) => m.type === "shown" || m.type === "yours" || (you === 0 && /sold$/.test(m.type)) || m.type === "given";
  await new Promise<void>((ok) => {
    const late = setTimeout(ok, 5000);
    s.on("message", (m) => {
      heard.push(m);
      if (last(m)) clearTimeout(late), ok();
    });
  });
  s.close();
  return { state: s.state, heard };
}

/** After the time limit anybody may send the stakes back. The SDK does it for a session it is in (`settle`); this is for one the server has forgotten. */
export async function sendBack(id: string): Promise<void> {
  const hit = await onStellar(id);
  if (hit?.session.status !== "open") return; // somebody else did
  const signer = keypairSigner(wallet(), NET.passphrase, () => undefined);
  await (hit.contract === NET.provenAuction ? await ProvenAuction.connect(NET, signer) : await SessionHub.connect({ ...NET, sessionHub: hit.contract }, signer)).refund(hit.session.id);
}
