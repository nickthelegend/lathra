/**
 * /demos/agents says that the losing offers are told to nobody. Here three agents make offers this test knows, in a real tender on testnet,
 * and then it looks for the two that lost: in everything the job's owner was told, in every answer the server gave to anybody, and in
 * every byte of the round on Stellar. A number can hide in many forms, so it looks for each of them; and it looks for the winner's in the
 * same way, because a search that finds nothing anywhere proves nothing.
 *
 * What it can't look into is the server's own memory: whoever runs one that isn't attested could read the offers there (docs/SECURITY.md).
 *
 * Needs a running server: `pnpm start` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, it } from "vitest";
import { askMessage, beaconTx, connect, deploy, roundTxs, toStroops, type LiveSession } from "../../src/index.js";
import { SealedLine } from "../../src/line.js";
import { record } from "./helpers.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
const WASM = new Uint8Array(readFileSync(new URL("../../../../apps/web/public/tender.wasm", import.meta.url)));
const STAKE = "20";

const text = (stroops: bigint) => `${stroops / 10_000_000n}.${String(stroops % 10_000_000n).padStart(7, "0")}`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** Every way an offer could stand somewhere: itself, or as what it would make of a stake; as text, in stroops, as bytes; or hashed without a secret, which anybody could undo by trying all offers. */
function forms(offer: string): string[] {
  const [n, stake] = [toStroops(offer), toStroops(STAKE)];
  const sizes = [n, stake - n, stake + n].flatMap((x) => {
    const big = x.toString(16).padStart(16, "0");
    return [text(x), String(x), big, big.match(/../g)!.reverse().join("")];
  });
  const said = [offer, String(n), JSON.stringify({ price: offer }), JSON.stringify({ price: String(n) }), JSON.stringify({ type: "send", price: offer })];
  return [...sizes, ...said.map(sha)];
}
const has = (heap: string, offer: string) => forms(offer).filter((f) => heap.includes(f));

/** All that a server answered in this test, and all that the sealed lines to its players said when they were opened. */
let answers: string[] = [];
const lines = new Map<SealedLine, string[]>();
const [realFetch, realRead] = [globalThis.fetch, SealedLine.prototype.read];
beforeEach(() => {
  answers = [];
  lines.clear();
  globalThis.fetch = async (...a) => {
    const r = await realFetch(...a);
    const url = String(a[0] instanceof Request ? a[0].url : a[0]);
    if (url.startsWith(server)) answers.push(await r.clone().text());
    return r;
  };
  SealedLine.prototype.read = function (piece) {
    const said = realRead.call(this, piece);
    if (said) lines.set(this, [...(lines.get(this) ?? []), JSON.stringify(said)]);
    return said;
  };
});
afterEach(() => void ((globalThis.fetch = realFetch), (SealedLine.prototype.read = realRead)));

/** Every byte that Stellar has of this round: its transactions with what they changed and the events, and the contract's own record. */
async function onStellar(s: LiveSession, l: Awaited<ReturnType<typeof connect>>, drandRound: number) {
  const there = await l.hub.getSession(s.number);
  const { txs } = await roundTxs(l.net, l.net.sessionHub, there);
  const drand = await beaconTx(l.net, drandRound, there.openedAt);
  const node = new rpc.Server(l.net.rpcUrl), all: string[] = [];
  for (const hash of new Set([...txs.map((t) => t.txHash), ...(drand ? [drand] : [])])) {
    const t = await node._getTransaction(hash) as unknown as Record<string, unknown>;
    expect(t.status).toBe("SUCCESS");
    const xdr = (v: unknown): string => (typeof v === "string" ? Buffer.from(v, "base64").toString("hex") : v && typeof v === "object" ? Object.values(v).map(xdr).join(" ") : "");
    all.push(xdr([t.envelopeXdr, t.resultXdr, t.resultMetaXdr, t.events]));
    const horizon = await realFetch(`https://horizon-testnet.stellar.org/transactions/${hash}/effects?limit=200`);
    expect(horizon.status).toBe(200);
    all.push(await horizon.text());
  }
  all.push(JSON.stringify(there, (_k, v) => (typeof v === "bigint" ? String(v) : v)));
  return { txs, heap: all.join("\n") };
}

it("nobody is told a losing offer: not the owner, not another agent, not in any answer, not on Stellar", async () => {
  const OFFERS = ["9.1234567", "4.7654321", "6.3141592"], [won, lost] = [OFFERS[1]!, [OFFERS[0]!, OFFERS[2]!]];
  const app = await deploy(WASM, { name: "tender", server });
  const [owner, ...agents] = await Promise.all([0, 1, 2, 3].map(() => connect(Keypair.random(), { server })));
  const job = await owner!.open(app, { players: [owner!.address, "free", "free", "free"], stake: STAKE, params: { job: "Translate a menu" } });
  const seats: LiveSession[] = [];
  for (const a of agents) seats.push(await a.open(job.id));
  const heard: string[] = [];
  for (const e of ["state", "message", "result", "tx", "error"] as const) job.on(e, (x: unknown) => heard.push(JSON.stringify(x)));
  await Promise.all([job, ...seats].map((s) => s.deposit()));
  await Promise.all(seats.map((s, i) => s.send({ price: OFFERS[i] })));
  const ends = await Promise.all([job, ...seats].map((s) => s.settle()));
  expect(ends[0]!.payouts).toEqual(["15.2345679", "20", "24.7654321", "20"]);

  // whatever else somebody could ask the server about this round, as a stranger and as the owner
  for (const path of [`/sessions/${job.id}`, `/apps/${app}/sessions/${job.id}`, `/markets/${job.id}`, `/practice/operator/${job.id}`, "/practice/markets", "/status", "/apps", "/health", "/recording", "/attestation"]) {
    await fetch(server + path);
    const time = Math.floor(Date.now() / 1000);
    await fetch(server + path, { headers: { "x-lathra-trader": owner!.address, "x-lathra-time": String(time), "x-lathra-signature": await owner!.sign(askMessage("GET", path, time, "")) } });
  }
  const { txs, heap } = await onStellar(job, owner!, ends[0]!.result!.drandRound);
  expect(txs.map((t) => t.what).sort()).toEqual(["deposit", "deposit", "deposit", "deposit", "opened", "settled"]);

  const places = { "what the owner was told": [...heard, JSON.stringify(ends[0]), JSON.stringify(job.state)].join("\n"), "the server's answers": answers.join("\n"), "Stellar": heap };
  for (const [place, all] of Object.entries(places)) {
    expect(has(all, won), `the winner's offer, in ${place}`).not.toEqual([]);
    for (const offer of lost) expect(has(all, offer), `${offer}, which lost, in ${place}`).toEqual([]);
  }
  // each sealed line, opened: nobody hears of an offer that lost, not even of their own
  expect(lines.size).toBe(4);
  for (const said of lines.values()) for (const offer of lost) expect(has(said.join("\n"), offer)).toEqual([]);
  record(`agents ${job.id}: the lowest of three offers is paid; the two others are nowhere in the owner's data, the server's answers or on Stellar`, ends[0]!.txHash, ends[0]!.payouts);
}, 300_000);

it("the server's own three bots bid for a job, and the owner hears one price", async () => {
  const app = await deploy(WASM, { name: "tender", server });
  const owner = await connect(Keypair.random(), { server });
  const job = await owner.open(app, { players: [owner.address, "bot", "bot", "bot"], stake: STAKE, params: { job: "Translate a menu" } });
  const told: { type: string; seat?: number; price?: string }[] = [];
  job.on("message", (m) => told.push(m as (typeof told)[number]));
  await job.deposit();
  const end = await job.settle();
  expect(told.map((m) => m.type).sort()).toEqual(["asked", "asked", "asked", "given"]);
  expect(told.filter((m) => m.price !== undefined)).toHaveLength(1);
  const { seat, price } = told.find((m) => m.type === "given")!;
  expect(Number(price)).toBeGreaterThanOrEqual(4);
  expect(Number(price)).toBeLessThanOrEqual(18);
  const [stake, p] = [toStroops(STAKE), toStroops(price!)];
  expect(end.payouts.map(toStroops)).toEqual([stake - p, ...[1, 2, 3].map((s) => (s === seat ? stake + p : stake))]);
  expect(end.result!.log).toHaveLength(3);
  expect(app.endsWith(createHash("sha256").update(WASM).digest("hex"))).toBe(true);
  record(`agents ${job.id}: three bots of the server offer, seat ${seat} wins with ${price}`, end.txHash, end.payouts);
}, 300_000);
