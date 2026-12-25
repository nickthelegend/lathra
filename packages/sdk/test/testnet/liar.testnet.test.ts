/**
 * A server that lies about a session, or somebody between it and the player: every term it could change, for the one who opens and for the
 * one who joins. Real server, real Stellar; what the player hears is changed: an answer on its way, and on the sealed line, where only the
 * server itself could, after it was opened. No lie may cost a stake.
 *
 * Needs a running server without limits: `pnpm start` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SessionHub, TESTNET, balances, connect, practiceNet, roundAt, toStroops, type Lathra } from "../../src/index.js";
import type { Told } from "../../src/agreed.js";
import { SealedLine } from "../../src/line.js";
import { caughtUp, feesPaid, record } from "./helpers.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
const player = () => connect(Keypair.random(), { server });
const STRANGER = Keypair.random().publicKey();
const REFUSED = { code: "NotAgreed", message: expect.stringContaining("nothing was paid") };
let hub: SessionHub;
beforeAll(async () => void (hub = await SessionHub.connect(practiceNet(TESTNET))));

type Lie = (t: Told) => Partial<Record<keyof Told, unknown>>;
/** What a player hears: the server's answers, with this lie in them. `only`: just in the answers to this question. A socket keeps the ear it was opened with. */
let ear: { lie?: Lie; only?: string } = {};
beforeAll(() => {
  const { fetch: plain, WebSocket: Plain } = globalThis;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const [r, { lie, only }] = [await plain(url, init), ear];
    if (!lie || !String(url).startsWith(server) || !String(url).endsWith(only ?? "")) return r;
    const said = (await r.json()) as Told;
    return new Response(JSON.stringify(said.salt ? { ...said, ...lie(said) } : said), r);
  });
  let hears = ear;
  vi.stubGlobal("WebSocket", class extends Plain {
    private readonly mine = ear;
    set onmessage(f: (e: MessageEvent) => void) {
      super.onmessage = (e: MessageEvent) => ((hears = this.mine), f(e));
    }
  });
  const { read } = SealedLine.prototype;
  vi.spyOn(SealedLine.prototype, "read").mockImplementation(function (this: SealedLine, text) {
    const said = read.call(this, text), state = said?.state as Told | undefined;
    return hears.lie && !hears.only && state ? { ...said!, state: { ...state, ...hears.lie(state) } } : said;
  });
  return () => (vi.unstubAllGlobals(), vi.restoreAllMocks());
});
afterEach(() => void (ear = {}));
/** Whoever opens may have paid Stellar's fee for the server's key; nothing else left the account. */
const paidNothing = async (l: Lathra) => {
  await caughtUp();
  expect(toStroops((await balances(l.address)).xlm) + (await feesPaid(l.address))).toBe(toStroops(10_000));
};

describe("the one who opens", () => {
  const terms = (l: Lathra) => ({ players: [l.address, STRANGER, "free", "bot"], stake: 10, params: { item: "A lantern" }, seconds: 60 });

  it.each<[string, Lie]>([
    ["another app", () => ({ app: "rps" })],
    ["ten times the stake", () => ({ stake: "100" })],
    ["another token", () => ({ token: TESTNET.usdcToken })],
    ["another thing for sale", () => ({ params: { item: "A brick" } })],
    ["a stranger on a friend's seat", (t) => ({ players: t.players.with(1, Keypair.random().publicKey()) })],
    ["a stranger on a bot's seat", (t) => ({ players: t.players.with(3, Keypair.random().publicKey()) })],
    ["a player more", (t) => ({ players: [...t.players, Keypair.random().publicKey()] })],
    ["somebody else as the opener", () => ({ opener: 1 })],
    ["another session", () => ({ id: "00000000000000ff" })],
    ["another salt", () => ({ salt: "ab".repeat(32) })],
    ["a whole day", () => ({ timeoutSecs: 86_400 })],
    ["one whose end nobody proves", () => ({ proven: null })],
    ["another contract to check the proof", () => ({ proven: { contract: TESTNET.sessionHub } })],
  ])("asks for one session and is answered with %s", async (_what, lie) => {
    const ann = await player();
    ear = { lie };
    await expect(ann.open("auction", terms(ann))).rejects.toMatchObject(REFUSED);
  });

  it("is told other terms when it comes to signing them: nothing gets onto Stellar", async () => {
    const ann = await player();
    const lies: Lie[] = [
      () => ({ stake: "100" }), () => ({ token: TESTNET.usdcToken }), (t) => ({ players: t.players.with(1, STRANGER) }), () => ({ timeoutSecs: 86_400 }),
      () => ({ seedCommitment: "ab".repeat(32) }), () => ({ beaconRound: roundAt(Date.now() / 1000) - 10 }), () => ({ beaconRound: roundAt(Date.now() / 1000) + 100_000 }),
    ];
    for (const lie of lies) {
      const s = await ann.open("rps", { players: [ann.address, "bot"], stake: 10 });
      ear = { lie, only: "/terms" };
      await expect(s.deposit(), String(lie)).rejects.toMatchObject(REFUSED);
      ear = {};
      await expect(hub.getSession(s.number)).rejects.toMatchObject({ code: "UnknownSession" });
      s.close();
    }
    await paidNothing(ann);
  });

  it("has its question changed on the way: the server doesn't take it", async () => {
    const ann = await player();
    const hears = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => hears(url, { ...init, ...(init?.body && { body: String(init.body).replace('"stake":"10"', '"stake":"100"') }) }));
    try {
      await expect(ann.open("rps", { players: [ann.address, "bot"], stake: 10 })).rejects.toThrow("signature does not fit");
    } finally {
      vi.stubGlobal("fetch", hears);
    }
  });
});

describe("the one who joins", () => {
  it("is shown a session that is not the one on Stellar, and pays into none", async () => {
    const [ann, bob] = [await player(), await player()];
    // the examiner's attack: 100 XLM on Stellar, 10 on Bob's screen
    const a = await ann.open("rps", { players: [ann.address, "free"], stake: 100, seconds: 30 });
    await expect(bob.open(a.id, { stake: 10 })).rejects.toMatchObject(REFUSED); // his page had said 10
    // it changes after he has seen it
    const late: typeof ear = (ear = {});
    const seen = await bob.open(a.id);
    ear = {};
    late.lie = () => ({ stake: "1000" });
    const [paid, { txHash }] = await Promise.all([seen.deposit().catch((e) => e), a.deposit()]);
    expect(paid).toMatchObject(REFUSED);
    seen.close();
    // it was never the one he sees
    const lies: Lie[] = [
      () => ({ stake: "10" }), () => ({ token: TESTNET.usdcToken }), (t) => ({ players: t.players.with(0, STRANGER) }),
      () => ({ seedCommitment: "ab".repeat(32) }), (t) => ({ beaconRound: t.beaconRound! + 1 }), () => ({ timeoutSecs: 600 }),
    ];
    for (const lie of lies) {
      ear = { lie };
      const b = await bob.open(a.id);
      await expect(b.deposit(), String(lie)).rejects.toMatchObject(REFUSED);
      b.close();
    }
    expect((await hub.getSession(a.number)).deposited).toEqual([true, false]);
    await paidNothing(bob);
    record(`rps ${a.id}: deposit of 100 XLM by the opener. A lying server showed the friend 10, and they paid nothing`, txHash, null);
    a.close();
  });
});

describe("the end of a proven auction", () => {
  type End = { winner: number; price: string; proof: string };
  it("is six different lies: the contract pays nobody by any of them, and every stake goes back", async () => {
    // seat 5 bids most. Each of the six hears something else
    const lies: [string, (e: End) => Partial<Record<keyof End, unknown>>][] = [
      ["ProofRefused", () => ({ winner: 2 })],
      ["BadResult", () => ({ winner: 9 })],
      ["BadResult", () => ({ price: "10.5" })], // above the stake: the contract says so
      ["BadResult", () => ({ price: "a lot" })],
      ["BadProof", (e) => ({ proof: e.proof.slice(0, 20) + (e.proof[20] === "0" ? "1" : "0") + e.proof.slice(21) })], // no point of the curve
      ["BadResult", (e) => ({ proof: e.proof.slice(2) })],
    ];
    const all: Awaited<ReturnType<Lathra["open"]>>[] = [];
    for (const [i, [, lie]] of lies.entries()) {
      ear = { lie: (t) => { const p = t.proven as { end?: End } | null; return p?.end ? { proven: { ...p, end: { ...p.end, ...lie(p.end) } } } : {}; } };
      const l = await player();
      all.push(await (i ? l.open(all[0].id) : l.open("auction", { players: [l.address, ...Array<string>(5).fill("free")], stake: 10, params: { item: "A lantern" }, seconds: 60 })));
    }
    const wrong = all.map((s) => new Promise<Error>((ok) => s.on("error", ok)));
    const proofs = vi.fn();
    for (const s of all) s.on("proof", proofs);
    await Promise.all(all.map((s, i) => s.deposit(i ? { bid: 4 + i } : {})));
    expect((await Promise.all(wrong)).map((e) => (e as Error & { code: string }).code)).toEqual(lies.map(([code]) => code));
    const outs = await Promise.all(all.map((s) => s.settle()));
    for (const out of outs) expect(out).toMatchObject({ refunded: true, payouts: Array(6).fill("10"), proven: null });
    expect(proofs).not.toHaveBeenCalled();
    record(`proven auction ${all[0].id}: refund. The server named six wrong ends, and the contract took none`, outs[0].txHash, outs[0].payouts);
  }, 300_000);
});
