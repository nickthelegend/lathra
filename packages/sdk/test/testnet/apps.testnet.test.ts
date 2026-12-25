/**
 * The apps on Stellar testnet, played with the SDK's five calls by wallets made here: a whole sealed auction with four of them, a game of
 * rock paper scissors, what the contract and the machine refuse, and the way out when somebody never pays in.
 *
 * Needs a running server: `pnpm start` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { Lathra, LiveSession, balances, connect, fromStroops, settleArgs, toStroops, type Result, type Settled, type Terms } from "../../src/index.js";
import { caughtUp, record, sleep } from "./helpers.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";

/** Every frame that crossed any player's line, and every question and answer beside it: what somebody sees who ends TLS in front of the server. */
const wire: { line: number; out: boolean; text: string }[] = [];
const web: string[] = [];
let lines = 0;
const Plain = globalThis.WebSocket;
class Watched extends Plain {
  readonly line = lines++;
  constructor(url: string | URL) {
    super(url);
    this.addEventListener("message", (e) => wire.push({ line: this.line, out: false, text: String(e.data) }));
  }
  override send(data: string) {
    wire.push({ line: this.line, out: true, text: data });
    super.send(data);
  }
}

type Said = Record<string, unknown> & { type: string };
interface Seat {
  l: Lathra;
  s: LiveSession;
  line: number;
  said: Said[];
  result: Promise<Result>;
}
/** `n` new wallets at one table. */
async function table(app: string, n: number, terms: Omit<Terms, "players">): Promise<Seat[]> {
  const people = await Promise.all(Array.from({ length: n }, () => connect(Keypair.random(), { server })));
  const seats: Seat[] = [];
  for (const [i, l] of people.entries()) {
    const line = lines;
    const s: LiveSession = i ? await l.open(seats[0].s.id) : await l.open(app, { ...terms, players: [l.address, ...Array<string>(n - 1).fill("free")] });
    expect(s.you).toBe(i);
    const said: Said[] = [];
    s.on("message", (m) => said.push(m));
    seats.push({ l, s, line, said, result: new Promise((ok) => s.on("result", ok)) });
  }
  return seats;
}

beforeAll(async () => {
  globalThis.WebSocket = Watched as typeof WebSocket;
  const plain = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const r = await plain(url, init);
    if (String(url).startsWith(server)) web.push(`${url} ${init?.body ?? ""}`, await r.clone().text());
    return r;
  };
  const ok = await fetch(`${server}/apps`).then((r) => r.ok, () => false);
  if (!ok) throw new Error(`no server with apps at ${server}: run \`pnpm start\` first`);
});

describe("a sealed auction with four wallets", () => {
  const BIDS = ["7.1234567", "11.7654321", "3.1415926"];
  let seats: Seat[];
  let done: Settled[];

  it("opens by link, takes four stakes and three sealed bids", async () => {
    seats = await table("auction", 4, { proven: false, stake: 20, params: { item: "One night in the lighthouse", reserve: "2" } });
    const [seller, ...bidders] = seats;
    expect(seller.l.attested).toBe(false);
    expect(seller.l.warning).toBeTruthy();
    const paid = await Promise.all(seats.map((x) => x.s.deposit()));
    expect(paid[0].txs.map((t) => t.what).slice(-2)).toEqual(["opened", "deposit"]);
    for (const t of paid[0].txs) record(`auction ${seller.s.id}: ${t.what}, by the seller`, t.txHash, null);
    paid.slice(1).forEach((p, i) => record(`auction ${seller.s.id}: deposit, bidder ${i + 1}`, p.txHash, null));
    await expect(seller.s.send({ bid: "1" })).rejects.toThrow("you sell here");
    await expect(bidders[0].s.send({ bid: "20.5" })).rejects.toThrow("at most the stake");
    for (const [i, b] of bidders.entries()) {
      const { sealed } = await b.s.send({ bid: BIDS[i] });
      expect(sealed.ct.length).toBe((256 + 16) * 2);
      if (!i) await expect(b.s.send({ bid: "19" })).rejects.toThrow("one bid each");
    }
    const results = await Promise.all(seats.map((x) => x.result));
    expect(results[0].payouts).toEqual(["27.1234567", "20", "12.8765433", "20"]); // the highest wins and pays the second highest
  }, 240_000);

  it("a player cannot read somebody else's bid", async () => {
    const [seller, one, two] = seats;
    // 1. on the way: no bid in anything, in either direction, and nothing to tell from a size. Only the greeting is in the clear
    for (const bid of BIDS) expect([...wire.map((f) => f.text), ...web].filter((x) => x.includes(bid) || x.includes(Buffer.from(bid).toString("hex")))).toEqual([]);
    const clear = wire.filter((f) => f.text.startsWith("{")).map((f) => (JSON.parse(f.text) as { type: string }).type);
    expect([...new Set(clear)].sort()).toEqual(["auth", "challenge"]);
    const sealed = wire.filter((f) => !f.text.startsWith("{"));
    for (const out of [true, false]) expect([...new Set(sealed.filter((f) => f.out === out).map((f) => f.text.length))]).toEqual([8224]);
    expect(sealed.length).toBeGreaterThan(20);
    // and at the end of each line: nobody was told a bid that is not theirs. 7.1234567 is the price, so everybody learns the number, not whose it is
    for (const [i, bid] of BIDS.entries()) {
      const told = seats.filter((s) => JSON.stringify(s.said).includes(bid));
      expect(told.map((s) => s.line)).toEqual(i === 0 ? seats.map((s) => s.line) : [seats[i + 1].line]);
    }
    expect(two.said.find((m) => m.type === "yours")).toEqual({ type: "yours", won: true, bid: "11.7654321", price: "7.1234567" });
    expect(one.said.find((m) => m.type === "yours")).toEqual({ type: "yours", won: false, bid: "7.1234567", price: null });
    expect(seller.said.at(-1)).toEqual({ type: "sold", winner: 2, price: "7.1234567" });
    // 2. the server's public answers
    const state = await (await fetch(`${server}/apps/auction/sessions/${seller.s.id}`)).text();
    expect(state).toContain(seller.s.id);
    expect(BIDS.filter((b) => b !== "7.1234567" && state.includes(b))).toEqual([]);
    expect((await fetch(`${server}/practice/operator/${seller.s.id}`)).status).not.toBe(200);
    // 3. somebody else's line: it opens for their key only
    const spy = Keypair.random(), key = Buffer.alloc(32, 9).toString("hex");
    const ws = new Plain(`${server.replace(/^http/, "ws")}/apps/auction/sessions/${seller.s.id}/ws`);
    const answer = await new Promise<string>((ok) => {
      ws.onmessage = (e) => {
        const m = JSON.parse(String(e.data)) as { type: string; nonce: string; message: string };
        if (m.type !== "challenge") return ok(m.message ?? m.type);
        const signature = spy.sign(Buffer.from(`lathra-ws-auth:${seller.s.id}:${m.nonce}:${key}`)).toString("hex");
        ws.send(JSON.stringify({ type: "auth", address: two.l.address, signature, key }));
      };
    });
    ws.close();
    expect(answer).toBe("not a player of this session, or a bad signature");
  });

  it("the contract refuses a payout that does not add up, and one with a signature missing", async () => {
    const { hub } = seats[0].l;
    const signed = settleArgs(await seats[0].result);
    const { drandRound } = await seats[0].result;
    if (!(await seats[0].l.beacon.getRound(drandRound))) await seats[0].l.beacon.submit(drandRound);
    const more = await hub.refusedSettle({ ...signed, payouts: signed.payouts.map((p, i) => (i ? p : p + 1n)) }, seats[0].l.enclave);
    expect(more.code).toBe("BadPayouts");
    record(`auction ${seats[0].s.id}: settle with one stroop too much, refused`, more.txHash, more.code);
    const one = await hub.refusedSettle({ ...signed, pqSignature: undefined }, seats[0].l.enclave);
    expect(one.code).toBe("PqSignatureMissing");
    record(`auction ${seats[0].s.id}: settle without the ML-DSA-65 signature, refused`, one.txHash, one.code);
    // adds up, but it is not what was signed
    const other = [...signed.payouts];
    [other[0], other[1]] = [other[1], other[0]];
    await expect(hub.settle({ ...signed, payouts: other })).rejects.toThrow(/Error\(Crypto, InvalidInput\)/);
    expect((await hub.getSession(seats[0].s.number)).status).toBe("open");
  }, 120_000);

  it("pays everybody in one transaction", async () => {
    done = await Promise.all(seats.map((x) => x.s.settle()));
    expect(new Set(done.map((d) => d.txHash)).size).toBe(1);
    expect(done.map((d) => d.you)).toEqual(["27.1234567", "20", "12.8765433", "20"]);
    record(`auction ${seats[0].s.id}: settle, 4 payouts`, done[0].txHash, done[0].payouts);
    const { hub } = seats[0].l;
    const chain = await hub.getSession(seats[0].s.number);
    expect(chain).toMatchObject({ status: "settled", stateRoot: done[0].result!.stateRoot });
    expect(chain.payouts.map(fromStroops)).toEqual(done[0].payouts);
    // the loser has the stake back and paid fees only
    await caughtUp();
    expect(Number((await balances(seats[3].l.address)).xlm)).toBeGreaterThan(9_990);
  }, 120_000);
});

describe("alone, with this server's bots", () => {
  it("sells to one of two bidders, and says who is a bot", async () => {
    const me = await connect(Keypair.random(), { server });
    const s = await me.open("auction", { players: ["bot", me.address, "bot"], stake: 10, proven: false, params: { item: "A print" } });
    const said: Said[] = [];
    s.on("message", (m) => said.push(m));
    expect(s.state.players.map((p) => [p.you, p.bot])).toEqual([[false, true], [true, false], [false, true]]);
    await s.deposit();
    await s.send({ bid: "9.5" }); // a bot bids 9 at most
    const { payouts, result, txHash } = await s.settle();
    const { price } = said.find((m) => m.type === "yours") as unknown as { price: string };
    expect(said).toContainEqual({ type: "sold", winner: 1, price });
    expect(Number(price)).toBeGreaterThanOrEqual(2);
    expect(Number(price)).toBeLessThanOrEqual(9);
    expect(payouts).toEqual([fromStroops(100_000_000n + toStroops(price)), fromStroops(100_000_000n - toStroops(price)), "10"]);
    expect(result!.log).toHaveLength(2);
    record(`auction ${s.id}: settle, one person and two bots`, txHash, payouts);
  }, 240_000);
});

describe("a machine that says it is secure", () => {
  it("is looked up on Stellar by a player who has no account yet, and refused: the one of December 23 was taken off", async () => {
    const file = (name: string) => readFileSync(new URL(`../../../../${name}`, import.meta.url), "utf8");
    const status = JSON.stringify({ ...JSON.parse(file("scripts/test/answers/status-machine.json")), apps: ["rps"] });
    const old = createServer((q, a) => a.end(q.url === "/status" ? status : file("docs/proof/2026-12-23/attestation.json"))).listen(0, "127.0.0.1");
    await new Promise((up) => old.once("listening", up));
    try {
      await expect(connect(Keypair.random(), { server: `http://127.0.0.1:${(old.address() as AddressInfo).port}` })).rejects.toThrow("its key is not registered on Stellar");
    } finally {
      old.close();
    }
  });
});

describe("rock paper scissors", () => {
  it("shows both hands at once and pays the winner", async () => {
    const [a, b] = await table("rps", 2, { stake: "10" });
    await Promise.all([a.s.deposit(), b.s.deposit()]);
    await a.s.send({ hand: "rock" });
    await sleep(1500);
    expect(b.said).toEqual([{ type: "played", seat: 0 }]);
    await b.s.send({ hand: "paper" });
    const [x, y] = await Promise.all([a.s.settle(), b.s.settle()]);
    expect(b.said.at(-1)).toEqual({ type: "shown", hands: ["rock", "paper"], winner: 1 });
    expect([x.payouts, x.you, y.you, x.refunded]).toEqual([["0", "20"], "0", "20", false]);
    record(`rps ${a.s.id}: settle, paper beats rock`, x.txHash, x.payouts);
  }, 240_000);
});

describe("the way out", () => {
  it("gives a stake back when the other player never pays in", async () => {
    const [a] = await table("rps", 2, { stake: 5, seconds: 30 });
    await a.s.deposit();
    const errors: string[] = [];
    a.s.on("error", (e) => errors.push(e.message));
    const out = await a.s.settle();
    expect(out).toMatchObject({ refunded: true, payouts: ["5", "0"], result: null });
    expect(errors.length).toBeGreaterThan(0);
    record(`rps ${a.s.id}: refund, the other player never paid in`, out.txHash, out.payouts);
    expect(toStroops(out.you)).toBe(50_000_000n);
  }, 300_000);
});
