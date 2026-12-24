/**
 * Apps from outside, on Stellar testnet: the guide's app is handed in, opened by its address and paid out; one that breaks gives every
 * stake back; and a server that swaps the app, for whoever opens or for whoever joins, gets no stake.
 *
 * Needs a running server: `pnpm start` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { LiveSession, SessionHub, appAddress, connect, deploy, logRoot, practiceNet, seedCommitment, TESTNET } from "../../src/index.js";
import { SealedLine } from "../../src/line.js";
import { record } from "./helpers.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
const HANDS = new Uint8Array(readFileSync(new URL("../../../../apps/web/public/hands.wasm", import.meta.url)));
const chain = async (id: bigint) => (await SessionHub.connect(practiceNet(TESTNET))).getSession(id);

async function two(app: string, seconds?: number): Promise<[LiveSession, LiveSession]> {
  const [ann, bob] = await Promise.all([1, 2].map(() => connect(Keypair.random(), { server })));
  const a = await ann.open(app, { players: [ann.address, "free"], stake: 10, seconds });
  return [a, await bob.open(a.id)];
}
const keep = (what: string, s: LiveSession) => s.on("tx", (t) => (record(`${what} ${s.id}: ${t.what}`, t.txHash, null), console.log(`${what}: ${t.what} ${t.txHash}`)));
afterEach(() => void (vi.unstubAllGlobals(), vi.restoreAllMocks()));

it("the guide's app: handed in, played and paid", async () => {
  const app = await deploy(HANDS, { name: "hands", server });
  expect(app).toBe(appAddress("hands", HANDS));
  const [a, b] = await two(app);
  [a, b].forEach((s) => keep("hands", s));
  expect(b.state.app).toBe(app);
  const heard: unknown[] = [];
  b.on("message", (m) => heard.push(m));
  await Promise.all([a.deposit(), b.deposit()]);
  await a.send({ hand: "rock" });
  await expect(a.send({ hand: "paper" })).rejects.toThrow("one hand each");
  await b.send({ hand: "paper" });
  const [end] = await Promise.all([a.settle(), b.settle()]);
  expect(end.payouts).toEqual(["0", "20"]);
  expect(heard).toEqual([{ type: "played", seat: 0 }, { type: "played", seat: 1 }, { type: "shown", hands: ["rock", "paper"] }]);
  // the code is in both hashes on Stellar
  const s = await chain(a.number);
  expect(s.seedCommitment).toBe(seedCommitment(app, createHash("sha256").update(end.result!.seed, "hex").digest("hex")));
  expect(s.stateRoot).toBe(logRoot(a.number, end.result!.log, app));
  expect(s.stateRoot).not.toBe(logRoot(a.number, end.result!.log));
});

/** An app that takes every question and dies of the first message: `unreachable`, which is what a panic is. By hand, byte for byte. */
const word = (s: string) => [s.length, ...new TextEncoder().encode(s)];
const sized = (...bytes: number[]) => [bytes.length, ...bytes];
const part = (id: number, ...body: number[]) => [id, ...sized(...body)];
const DIES = new Uint8Array([
  0, ...new TextEncoder().encode("asm"), 1, 0, 0, 0,
  ...part(1, 2, 0x60, 1, 0x7f, 1, 0x7f, 0x60, 0, 1, 0x7e), // (i32) -> i32, () -> i64
  ...part(3, 2, 0, 1),
  ...part(5, 1, 0, 1), // one page
  ...part(7, 3, ...word("memory"), 2, 0, ...word("lathra_room"), 0, 0, ...word("lathra_v1"), 0, 1),
  // questions go to 4096; {"m… is a message: unreachable; else the two bytes at 1024
  ...part(10, 2, ...sized(0, 0x41, 0x80, 0x20, 0x0b),
    ...sized(0, 0x41, 0x82, 0x20, 0x2d, 0, 0, 0x41, 0xed, 0, 0x46, 0x04, 0x40, 0, 0x0b, 0x42, 0x82, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01, 0x0b)),
  ...part(11, 1, 0, 0x41, 0x80, 0x08, 0x0b, ...word("{}")),
]);

it("an app that breaks: its session ends, both stakes come back", async () => {
  const [a, b] = await two(await deploy(DIES, { name: "dies", server }), 30);
  [a, b].forEach((s) => keep("an app that breaks", s));
  await Promise.all([a.deposit(), b.deposit()]);
  await expect(a.send({ anything: 1 })).rejects.toThrow("the app broke: it panicked");
  expect(a.state).toMatchObject({ phase: "failed", error: "the app broke: it panicked" });
  const [end, other] = await Promise.all([a.settle(), b.settle()]);
  expect([end.refunded, other.refunded, end.payouts]).toEqual([true, true, ["10", "10"]]);
  expect((await chain(a.number)).status).toBe("refunded");
});

/**
 * From here on the players' computers hear something else than the server said, on the sealed line, too. A line they ask for under the
 * false name goes to the real one, so nothing but the SDK's own check is in the way of the lie.
 */
function lies(change: (heard: string) => string, name = "", real = "") {
  const [plain, Plain, { read }] = [globalThis.fetch, globalThis.WebSocket, SealedLine.prototype];
  vi.stubGlobal("fetch", async (u: string, init?: RequestInit) => {
    const r = await plain(u, init);
    return String(u).startsWith(server) ? new Response(change(await r.text()), r) : r;
  });
  vi.stubGlobal("WebSocket", class extends Plain { constructor(u: string) { super(u.replace(name, real)); } });
  vi.spyOn(SealedLine.prototype, "read").mockImplementation(function (this: SealedLine, text) {
    return JSON.parse(change(JSON.stringify(read.call(this, text))));
  });
}
/** The hash that goes on Stellar, made for the code of `other` instead of `app`. */
const rebound = (app: string, other: string) => (heard: string) => {
  const seedHash = /"seedHash":"([0-9a-f]{64})"/.exec(heard)?.[1];
  return seedHash ? heard.replaceAll(seedCommitment(app, seedHash), seedCommitment(other, seedHash)) : heard;
};
const REFUSED = { code: "NotAgreed", message: expect.stringContaining("nothing was paid") };

it("a server that opens another app than it was asked for", async () => {
  const [asked, other] = [await deploy(HANDS, { name: "hands", server }), await deploy(DIES, { name: "hands", server })];
  const ann = await connect(Keypair.random(), { server });
  lies((heard) => rebound(asked, other)(heard).replaceAll(asked, other), other, asked); // its hash, too: only the name is not what Ann asked for
  await expect(ann.open(asked, { players: [ann.address, "free"], stake: 10 })).rejects.toMatchObject(REFUSED);
});

it("a server that has the opener write another app's code on Stellar: nothing is opened", async () => {
  const [asked, other] = [await deploy(HANDS, { name: "hands", server }), await deploy(DIES, { name: "hands", server })];
  const [a, b] = await two(asked);
  lies(rebound(asked, other));
  await expect(a.deposit()).rejects.toMatchObject(REFUSED); // it says so only now
  await expect(chain(a.number)).rejects.toMatchObject({ code: "UnknownSession" });
  [a, b].forEach((s) => s.close());
  const ann = await connect(Keypair.random(), { server });
  await expect(ann.open(asked, { players: [ann.address, "free"], stake: 10 })).rejects.toMatchObject(REFUSED); // or from the start
});

it("a server that tells who joins of another app than the one that runs", async () => {
  const [real, said] = [await deploy(DIES, { name: "hands", server }), appAddress("hands", HANDS)];
  const ann = await connect(Keypair.random(), { server });
  const a = await ann.open(real, { players: [ann.address, "free"], stake: 10, seconds: 60 });
  keep("a server that lies", a);
  const bob = await connect(Keypair.random(), { server });
  (await bob.open(a.id)).close(); // Bob's seat
  await a.deposit();
  a.close();
  // the hash it names is the one on Stellar, so it doesn't fit the app
  lies((heard) => heard.replaceAll(real, said), said, real);
  await expect(bob.open(a.id)).rejects.toMatchObject(REFUSED);
  // it fits the app, so it isn't the one on Stellar
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  lies((heard) => rebound(real, said)(heard).replaceAll(real, said), said, real);
  const b = await bob.open(a.id);
  expect(b.state.app).toBe(said);
  await expect(b.deposit()).rejects.toMatchObject(REFUSED);
  expect((await chain(a.number)).deposited).toEqual([true, false]);
  b.close();
});
