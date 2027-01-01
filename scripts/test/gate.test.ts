/**
 * `pnpm test:start`: the gate in front of a real sequencer. Needs the network (the sequencer reads its contract as it starts);
 * nothing is sent to Stellar, so a round here stays one that nobody opened on the ledger.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { Buffer } from "node:buffer";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SequencerClient, TESTNET, appAddress, askMessage, connect as player, deploy, type OperatorView, type ServerMsg } from "../../packages/sdk/src/index.js";
import { Gate, LARGEST_APP, LARGEST_INPUT, PUBLIC, cover, type GateOptions, type Limits } from "../../apps/house/src/gate.js";
import { freePort } from "../lib/port.js";
import { sequencerBinary } from "../lib/sequencer.js";

const PAGE = "https://lathra.example";
const STAKE = 1_000_000_000n;
const person = () => {
  const kp = Keypair.random();
  return { address: kp.publicKey(), sign: (m: string) => Buffer.from(kp.sign(Buffer.from(m))).toString("hex") };
};
const bots = [person(), person()].map((p) => ({ address: p.address, trouble: false }));

let sequencer: ChildProcess;
let inside: number;
/** a new one for each gate: Node's fetch keeps its connections to the last */
let port: number;
let gate: Gate;
let url: string;
let venue: SequencerClient;
let program: string;
// compiled here if there is no ready-made one for this source, which takes minutes
beforeAll(async () => void (program = await sequencerBinary()), 900_000);
beforeAll(async () => {
  inside = (await freePort(24_000, 500))!;
  sequencer = spawn(program, ["--unattested-dev"], { env: { ...process.env, PORT: String(inside), LATHRA_BIND: "127.0.0.1", LATHRA_VRF_KEY_FILE: undefined }, stdio: "ignore" });
  const direct = new SequencerClient(`http://127.0.0.1:${inside}`);
  while (!(await direct.status().then((x) => x.ready, () => false))) await new Promise((r) => setTimeout(r, 300));
}, 90_000);
afterAll(() => void sequencer.kill());
afterEach(() => {
  gate.close();
  for (const b of bots) b.trouble = false;
});
async function openGate(limits?: Partial<Limits>, behind = inside, more: Partial<GateOptions> = {}) {
  port = (await freePort((port ?? inside) + 1, 500))!;
  gate = new Gate({ url: `http://127.0.0.1:${behind}`, bots, origin: (o) => o === PAGE, commit: "abc", limits: limits && { ...PUBLIC, ...limits }, ...more });
  await gate.listen(port, "127.0.0.1");
  url = `http://127.0.0.1:${port}`;
  venue = new SequencerClient(url);
}
/** A question somebody signed. */
const post = (path: string, body: object, by: ReturnType<typeof person>, signed = JSON.stringify(body)) => {
  const time = Math.floor(Date.now() / 1000);
  const headers = { "content-type": "application/json", "x-lathra-trader": by.address, "x-lathra-time": String(time), "x-lathra-signature": by.sign(askMessage("POST", path, time, signed)) };
  return get(path, { method: "POST", body: JSON.stringify(body), headers });
};
const get = (path: string, init?: RequestInit) => fetch(url + path, init).then(async (r) => ({ status: r.status, allowed: r.headers.get("access-control-allow-origin"), body: await r.json() }));

describe("the gate", { timeout: 30_000 }, () => {
  it("names the secure machine beside it only while it is there, and the SDK takes nobody's word for it", async () => {
    // an ordinary server in the machine's place: it has no proof to show
    const machine = new Gate({ url: `http://127.0.0.1:${inside}`, bots: [bots[1]], origin: (o) => o === PAGE });
    await openGate(undefined, inside, { machine });
    expect((await get("/status")).body).toMatchObject({ machine: null, houses: bots.map((b) => b.address) });
    machine.here = true;
    expect((await get("/status")).body.machine).toBe("/machine");
    expect((await get("/machine/status")).body).toMatchObject({ ready: true, machine: null, houses: [bots[1].address] });
    expect((await get("/health")).body).toMatchObject({ ok: true, machine: true });
    expect(await player(Keypair.random(), { server: url })).toMatchObject({ server: url, machine: null, attested: false });
  });

  it("goes on by itself when the secure machine is gone", async () => {
    const machine = new Gate({ url: `https://127.0.0.1:${await freePort(port + 200, 500)}`, bots: [], origin: () => true });
    await openGate(undefined, inside, { machine });
    machine.here = true; // for the seconds until somebody notices (machine.ts)
    expect(await get("/machine/status")).toMatchObject({ status: 503, body: { error: "The secure machine does not answer. Try again in a minute." } });
    expect((await get("/health")).body.ok).toBe(true);
    expect(await player(Keypair.random(), { server: url })).toMatchObject({ server: url, machine: null });
  });

  it("tells a trader's rounds to that trader only", async () => {
    await openGate();
    const [ann, bob] = [person(), person()];
    const m = await venue.createMarket([ann.address, bots[0].address], STAKE, ann);
    // the old way in: anybody, by address
    expect((await get(`/practice/markets?trader=${ann.address}`)).status).toBe(401);
    expect(await venue.myMarkets(bob)).toEqual([]);
    expect((await venue.myMarkets(ann)).map((x) => x.marketId)).toEqual([m.marketId]);
    // somebody else's signature under Ann's address
    await expect(venue.myMarkets({ address: ann.address, sign: bob.sign })).rejects.toMatchObject({ status: 401 });
  });

  it("opens the operator's window for the traders of the round only", async () => {
    await openGate();
    const [ann, bob] = [person(), person()];
    const m = await venue.createMarket([ann.address, bots[0].address], STAKE, ann);
    expect((await get(`/practice/operator/${m.marketId}`)).status).toBe(401);
    await expect(venue.operatorView(m.marketId, bob)).rejects.toMatchObject({ status: 403 });
    expect((await venue.operatorView(m.marketId, ann)).traders).toEqual(m.traders);
  });

  it("covers another person's orders and account, not the bot's", () => {
    const order = (trader: number) => ({ order: trader, trader, at: 0, terms: { side: "long", kind: "market", size: 5, leverage: 1 }, envelope: {} }) as unknown as OperatorView["orders"][number];
    const account = { position: 5, cost: 1, cash: 2 };
    const seen = cover({ warning: "", traders: ["ann", "bob", "bot"], orders: [order(0), order(1), order(2)], accounts: [account, account, account] }, ["ann", "bot"]);
    expect(seen.orders.map((o) => o.terms?.size ?? null)).toEqual([5, null, 5]);
    expect(seen.accounts).toEqual([account, null, account]);
  });

  it("opens rounds only for who signs, and corrects a wrong clock", async () => {
    await openGate();
    const [ann, bob] = [person(), person()];
    await expect(venue.createMarket([ann.address, bots[0].address], STAKE)).rejects.toMatchObject({ status: 401 });
    await expect(venue.createMarket([ann.address, bots[0].address], STAKE, bob)).rejects.toMatchObject({ status: 403 });
    Object.assign(venue, { behind: -3600 }); // as on a computer that is an hour late
    await expect(venue.createMarket([ann.address, bots[0].address], STAKE, ann)).resolves.toMatchObject({ traders: [ann.address, bots[0].address] });
  });

  it("answers the trading page's questions from that page only, and a session's from anywhere", async () => {
    await openGate();
    expect(await get("/status", { headers: { origin: PAGE } })).toMatchObject({ status: 200, allowed: PAGE, body: { ready: true, venue: "practice", commit: "abc", busy: null } });
    const elsewhere = { headers: { origin: "https://elsewhere.example" } };
    for (const path of ["/practice/markets", "/markets/0000000000000000"]) expect(await get(path, elsewhere)).toMatchObject({ status: 403, allowed: null });
    for (const path of ["/status", "/apps"]) expect(await get(path, elsewhere)).toMatchObject({ status: 200, allowed: "https://elsewhere.example" });
    expect(await get("/sessions/0000000000000000", elsewhere)).toMatchObject({ status: 404, allowed: "https://elsewhere.example" });
    expect((await get("/status")).body.warning).toContain("operator could see your orders");
    for (const path of ["/", "/practice/operator", "/markets", "/markets/zz"]) expect((await get(path)).status).toBe(404);
    const long = await get("/markets", { method: "POST", body: "x".repeat(5000), headers: { "x-lathra-trader": "?" } });
    expect(long.status).toBe(413); // it reads 4 KB from anybody, and no more
  });

  it("gives each person the bot with the least to do, and none that is in trouble", async () => {
    await openGate(PUBLIC);
    const open = async () => {
      const p = person();
      return (await venue.createMarket([p.address, bots[0].address], STAKE, p)).traders[1];
    };
    expect(new Set([await open(), await open()])).toEqual(new Set(bots.map((b) => b.address)));
    bots[0].trouble = true;
    expect([await open(), await open()]).toEqual([bots[1].address, bots[1].address]);
    bots[1].trouble = true;
    await expect(open()).rejects.toMatchObject({ status: 503, freeIn: 180, message: expect.stringContaining("Stellar's testnet") });
  });

  it("opens a session for who signs, gives it different bots, and holds it to the limits", async () => {
    await openGate(PUBLIC);
    const [ann, bob] = [person(), person()];
    const terms = { opener: ann.address, salt: "ab".repeat(32), players: [ann.address, "bot", "free"], stake: "10", token: TESTNET.nativeToken, params: { item: "A lighthouse" } };
    expect((await get("/apps/auction/sessions", { method: "POST", body: JSON.stringify(terms) })).status).toBe(401);
    expect((await post("/apps/auction/sessions", terms, bob)).status).toBe(403);
    // the signature covers what is sent: neither another stake nor SDK 0.2's, which covers the address only
    for (const [signed, why] of [[JSON.stringify({ ...terms, stake: "1" }), "does not fit"], ["", "Reload the page"]]) expect(await post("/apps/auction/sessions", terms, ann, signed)).toMatchObject({ status: 401, body: { error: expect.stringContaining(why) } });
    for (const [bad, why] of [
      [{ ...terms, stake: "100.5" }, /at most/],
      [{ ...terms, token: TESTNET.sessionHub }, /XLM and USDC/],
      [{ ...terms, seconds: 901 }, /15 minutes/],
      [{ ...terms, players: [ann.address, "bot", "bot", "bot"] }, /has 2 bots/],
    ] as const) expect(await post("/apps/auction/sessions", bad, ann)).toMatchObject({ status: 400, body: { error: expect.stringMatching(why) } });
    const made = await post("/apps/auction/sessions", terms, ann);
    expect(made).toMatchObject({ status: 200, body: { app: "auction", phase: "seats", players: [ann.address, expect.any(String), null] } });
    expect(bots.map((b) => b.address)).toContain(made.body.players[1]);
    expect(gate.sessions().map((s) => s.id)).toEqual([made.body.id]);
    // the free seat goes to who signs for it, whatever name the body has
    const seat = await post(`/apps/auction/sessions/${made.body.id}/seat`, { player: ann.address }, bob);
    expect(seat.body.players).toEqual([ann.address, made.body.players[1], bob.address]);
    expect((await get(`/sessions/${made.body.id}`)).body.phase).toBe("opening");
    // naming the terms picks the drand number, so nobody but Ann can make the server do it
    expect(await post(`/apps/auction/sessions/${made.body.id}/terms`, {}, bob)).toMatchObject({ status: 403, body: { error: expect.stringContaining("whoever opens") } });
    expect((await get(`/sessions/${made.body.id}`)).body.beaconRound).toBe(null);
    expect((await post(`/apps/auction/sessions/${made.body.id}/terms`, {}, ann)).body.beaconRound).toBeGreaterThan(35_000_000);
  });

  it("takes SDK 0.2's signature for the hour in which the page changes, and only when told to", async () => {
    const ann = person(), path = "/apps/rps/sessions", time = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ opener: ann.address, salt: "ab".repeat(32), players: [ann.address, "free"], stake: "10", token: TESTNET.nativeToken, params: {} });
    const headers = { "content-type": "application/json", "x-lathra-trader": ann.address, "x-lathra-time": String(time), "x-lathra-signature": ann.sign(askMessage("POST", path, time)) };
    await openGate(PUBLIC);
    expect((await get(path, { method: "POST", body, headers })).status).toBe(401);
    gate.close();
    await openGate(PUBLIC, inside, { old: true });
    expect((await get(path, { method: "POST", body, headers })).status).toBe(200);
  });

  it("takes an app from anybody, and opens it by its address", async () => {
    await openGate(PUBLIC);
    const wasm = new Uint8Array(readFileSync(new URL("../../apps/web/public/hands.wasm", import.meta.url)));
    const app = await deploy(wasm, { name: "hands", server: url });
    expect(app).toBe(appAddress("hands", wasm));
    expect(await deploy(wasm, { name: "again", server: url })).toBe(app.replace("hands", "again"));
    await expect(deploy(new Uint8Array(100), { name: "hands", server: url })).rejects.toThrow("not a wasm file");
    await expect(deploy(new Uint8Array(LARGEST_APP + 1), { name: "hands", server: url })).rejects.toThrow("An app has 512 KB at most."); // the gate's word, not the engine's

    const ann = person();
    const terms = { opener: ann.address, salt: "cd".repeat(32), players: [ann.address, "free"], stake: "10", token: TESTNET.nativeToken };
    const made = await post(`/apps/${app}/sessions`, terms, ann);
    expect(made).toMatchObject({ status: 200, body: { app, phase: "seats" } });
    expect((await get(`/apps/${app}/sessions/${made.body.id}`)).body.id).toBe(made.body.id);
    // the bots play what they know. An app of somebody's own could take their stake every time
    for (const bot of ["bot", bots[0].address]) {
      expect(await post(`/apps/${app}/sessions`, { ...terms, players: [ann.address, bot] }, ann)).toMatchObject({ status: 400, body: { error: expect.stringMatching(/bots here don't know/) } });
    }
    // our tender they know, by its code: the name alone opens nothing
    const tender = await deploy(new Uint8Array(readFileSync(new URL("../../apps/web/public/tender.wasm", import.meta.url))), { name: "tender", server: url });
    const posed = await deploy(wasm, { name: "tender", server: url });
    const job = { ...terms, salt: "ce".repeat(32), players: [ann.address, "bot"], stake: "20", params: { job: "Translate a menu" } };
    expect(await post(`/apps/${tender}/sessions`, job, ann)).toMatchObject({ status: 200, body: { players: [ann.address, expect.stringMatching(/^G/)] } });
    expect(await post(`/apps/${posed}/sessions`, job, ann)).toMatchObject({ status: 400, body: { error: expect.stringMatching(/bots here don't know/) } });
    const gone = `hands@${"00".repeat(32)}`;
    expect(await post(`/apps/${gone}/sessions`, terms, ann)).toMatchObject({ status: 404, body: { error: expect.stringMatching(/hand it in once more/) } });
  });

  it("hands the sequencer behind it an app that it lost, as a secure machine does with every start", async () => {
    const apps = mkdtempSync(join(tmpdir(), "lathra-apps-"));
    await openGate(PUBLIC, inside, { apps });
    // the guide's app with an empty section at its end: nobody has handed this one in
    const wasm = new Uint8Array([...readFileSync(new URL("../../apps/web/public/hands.wasm", import.meta.url)), 0, 2, 1, 120]);
    const app = appAddress("hands", wasm), ann = person();
    const open = () => post(`/apps/${app}/sessions`, { opener: ann.address, salt: "ef".repeat(32), players: [ann.address, "free"], stake: "10", token: TESTNET.nativeToken }, ann);
    expect(await open()).toMatchObject({ status: 404, body: { error: expect.stringMatching(/hand it in once more/) } });
    writeFileSync(join(apps, `${app.split("@")[1]}.wasm`), wasm);
    expect(await open()).toMatchObject({ status: 200, body: { app } });
    rmSync(apps, { recursive: true });
  });

  it("takes so many apps from one network, and so many at once", async () => {
    await openGate({ appsPerHour: 2 });
    const hand = () => get("/apps", { method: "POST", body: "hello" }).then((r) => r.status);
    expect([await hand(), await hand(), await hand()]).toEqual([400, 400, 429]);
    gate.close();
    await openGate({ appsAtOnce: 1 });
    // one that never sends the rest
    const slow = connect(port, "127.0.0.1", () => slow.write("POST /apps HTTP/1.1\r\nhost: x\r\ncontent-length: 1000\r\n\r\nhello"));
    await vi.waitFor(async () => expect(await hand()).toBe(503), 5000);
    slow.destroy();
    await vi.waitFor(async () => expect(await hand()).toBe(400), 5000);
  });

  it("asks for random numbers for anybody's page, and for so many new ones from one network", async () => {
    await openGate({ drawsPerHour: 2 });
    const ask = (digit: string, origin = "https://elsewhere.example") => get(`/vrf/${digit.repeat(64)}`, { method: "POST", headers: { origin } });
    // the server behind it has no key here, and says so
    expect(await ask("a")).toMatchObject({ status: 503, allowed: "https://elsewhere.example", body: { setupRequired: true, error: expect.stringContaining("Setup required: LATHRA_VRF_KEY_FILE") } });
    expect((await get("/vrf")).body).toMatchObject({ ready: false, reason: expect.stringContaining("Setup required") });
    expect((await ask("b")).status).toBe(503);
    expect(await ask("c")).toMatchObject({ status: 429, body: { freeIn: 3600, error: expect.stringContaining("No more are proved") } });
    expect((await ask("a")).status).toBe(503); // asking again how far it is costs nothing
    for (const path of ["/vrf/", `/vrf/${"a".repeat(63)}`, `/vrf/${"A".repeat(64)}`, `/vrf/${"a".repeat(64)}/proof`]) expect((await get(path, { method: "POST" })).status).toBe(404);
  });

  it("asks the server that has the key for random numbers, when its own has none", async () => {
    const asked: string[] = [];
    const prover = createServer((q, a) => {
      asked.push(`${q.method} ${q.url}`);
      a.writeHead(q.method === "GET" ? 200 : 409, { "content-type": "application/json" }).end(JSON.stringify(q.method === "GET" ? { ready: true } : { error: "no such draw" }));
    });
    const at = (await freePort(25_000, 500))!;
    await new Promise<void>((r) => prover.listen(at, "127.0.0.1", r));
    try {
      await openGate(undefined, inside, { prover: `http://127.0.0.1:${at}` });
      const id = "a".repeat(64);
      expect(await get("/vrf")).toMatchObject({ status: 200, body: { ready: true } });
      expect(await get(`/vrf/${id}`, { method: "POST" })).toMatchObject({ status: 409, body: { error: "no such draw" } });
      expect((await get("/status")).body).toMatchObject({ ready: true }); // everything else stays here
      expect(asked).toEqual(["GET /vrf", `POST /vrf/${id}`]);
    } finally {
      prover.closeAllConnections();
      await new Promise((r) => prover.close(r));
    }
    // and says who does not answer
    expect(await get("/vrf")).toMatchObject({ status: 503, body: { error: "Lathra's public server, which proves the random numbers, does not answer. Try again in a minute." } });
  });

  it("says when it is full, and for how long", async () => {
    await openGate({ seats: 2 });
    const [ann, bob, eve] = [person(), person(), person()];
    const open = (p: typeof ann) => venue.createMarket([p.address, bots[0].address], STAKE, p);
    await Promise.all([open(ann), open(bob)]);
    const { busy } = await venue.status();
    expect(busy).toMatchObject({ why: "All bots are busy." });
    expect(busy!.freeIn).toBeGreaterThan(100);
    expect(busy!.freeIn).toBeLessThanOrEqual(120);
    await expect(open(eve)).rejects.toMatchObject({ status: 503, message: "All bots are busy. Try again in 2 minutes at the latest." });
    const two = { opener: eve.address, salt: "cd".repeat(32), players: [eve.address, "free"], stake: "10", token: TESTNET.nativeToken };
    expect(await post("/apps/rps/sessions", two, eve)).toMatchObject({ status: 503, body: { error: expect.stringMatching(/^Every place is taken\./) } });
    // a session that waits for a friend keeps its place longer
    gate.close();
    await openGate({ seats: 1 });
    expect((await post("/apps/rps/sessions", two, eve)).status).toBe(200);
    expect(await post("/apps/rps/sessions", { ...two, opener: ann.address, players: [ann.address, "free"] }, ann)).toMatchObject({ status: 503, body: { error: "Every place is taken. Try again in 15 minutes at the latest." } });
    // five at once cannot slip past the count either
    gate.close();
    await openGate({ seats: 2 });
    const all = await Promise.allSettled(Array.from({ length: 5 }, () => open(person())));
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(2);
  });

  it("has one round of private perps at a time on encrypted accounts, and says when the place is free", async () => {
    // this very sequencer, but its status says that a match takes 100 s on encrypted accounts, as the one with `fhe` does
    const slow = createServer(async (q, a) => {
      const parts: Buffer[] = [];
      for await (const b of q) parts.push(b as Buffer);
      const r = await fetch(`http://127.0.0.1:${inside}${q.url}`, { method: q.method, headers: { "content-type": "application/json" }, body: parts.length ? Buffer.concat(parts) : undefined });
      const body = await r.json();
      if (q.url === "/status") body.accounts = { scheme: "TFHE", keygenMs: 1, matchMs: 100_000, window: true };
      a.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    const behind = (await freePort(port + 300, 500))!;
    await new Promise<void>((ok) => slow.listen(behind, "127.0.0.1", ok));
    const dir = mkdtempSync(join(tmpdir(), "lathra-round-")), recording = join(dir, "last.json");
    let late = false;
    await openGate(PUBLIC, behind, { perpsOnly: true, recording, wait: () => (late ? { why: "Later.", freeIn: 300 } : null) });
    const [ann, bob] = [person(), person()];
    const open = (p: typeof ann) => venue.createMarket([p.address, bots[0].address], STAKE, p);
    expect((await venue.status()).accounts!.busy).toBe(null);
    const all = await Promise.allSettled([open(ann), open(bob)]);
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const s = await venue.status();
    // everything else on such a server goes on
    expect(s).toMatchObject({ busy: null, accounts: { busy: { why: "Somebody is playing." } }, recording: null });
    // it is not on Stellar yet, so it may still take its whole time
    expect(s.accounts!.busy!.freeIn).toBeGreaterThan(900);
    await expect(open(person())).rejects.toMatchObject({ status: 503, message: expect.stringMatching(/^Somebody is playing\. Try again in 1[67] minutes at the latest\./) });
    // whoever has the place and starts again keeps it
    await expect(open(all[0].status === "fulfilled" ? ann : bob)).resolves.toBeTruthy();
    // its neighbour comes first, whatever is free
    gate.close();
    await openGate(PUBLIC, behind, { perpsOnly: true, recording, wait: () => (late ? { why: "Later.", freeIn: 300 } : null) });
    late = true;
    expect((await venue.status()).accounts!.busy).toEqual({ why: "Later.", freeIn: 300 });
    expect((await get("/health")).body).toMatchObject({ ok: true, waits: "Later.", matchMs: 100_000 });
    await expect(open(ann)).rejects.toMatchObject({ status: 503, message: "Later. Try again in 5 minutes at the latest." });
    late = false;
    // private perps and nothing else
    for (const path of ["/apps", "/sessions/0000000000000000", "/vrf"]) expect(await get(path)).toMatchObject({ status: 404, body: { error: "This server has private perps only." } });
    expect((await get(`/vrf/${"a".repeat(64)}`, { method: "POST" })).status).toBe(404);
    // the round to be watched, once there is one
    expect((await get("/recording")).status).toBe(404);
    gate.close();
    writeFileSync(recording, JSON.stringify({ sessionId: "7" }));
    await openGate(PUBLIC, inside, { recording, encrypted: "/encrypted" });
    expect((await get("/status")).body).toMatchObject({ encrypted: "/encrypted", recording: "/recording", accounts: { busy: null } });
    expect((await get("/recording")).body).toEqual({ sessionId: "7" });
    // on plain accounts a match is over in a moment: as many rounds as there are seats
    await Promise.all([open(person()), open(person())]);
    slow.close();
    rmSync(dir, { recursive: true });
  });

  it("carries encrypted numbers as they are, for anybody's page, and not too large or too often", async () => {
    expect((await openGate(PUBLIC), await get("/fhe"))).toMatchObject({ status: 404, body: { error: "This server does not calculate on encrypted numbers." } });
    gate.close();
    // in the engine's place: it says what reached it
    const engine = createServer(async (q, a) => {
      let body = "";
      for await (const b of q) body += b;
      a.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(q.url === "/status" ? { ready: true, accounts: { payouts: true } } : { at: `${q.method} ${q.url}`, body }));
    });
    const behind = (await freePort(port + 300, 500))!;
    await new Promise<void>((ok) => engine.listen(behind, "127.0.0.1", ok));
    let late = false;
    await openGate({ stepsPerAddress: 3, readsPerAddress: 2 }, behind, { perpsOnly: true, wait: () => (late ? { why: "Later.", freeIn: 30 } : null) });
    const page = { origin: "https://somebody.example" };
    const say = (path: string, body: string) => get(path, { method: "POST", body, headers: page });
    expect(await get("/fhe", { headers: page })).toMatchObject({ status: 200, allowed: page.origin, body: { at: "GET /fhe", body: "" } });
    expect((await get("/fhe/key")).body.at).toBe("GET /fhe/key");
    const sealed = "ab".repeat(17_000);
    expect((await say("/fhe/inputs", sealed)).body).toEqual({ at: "POST /fhe/inputs", body: sealed });
    expect((await say("/fhe/inputs", "a".repeat(LARGEST_INPUT + 1))).status).toBe(413);
    late = true;
    expect(await say("/fhe/run", "{}")).toMatchObject({ status: 503, body: { error: "Later. Try again within a minute.", freeIn: 30 } });
    expect((await say("/fhe/open", "{}")).status).toBe(200); // that takes no time
    late = false;
    expect(await say("/fhe/run", "{}")).toMatchObject({ status: 429, body: { freeIn: 60 } });
    expect((await say("/fhe/open", "a".repeat(5000))).status).toBe(413);
    expect((await say("/fhe/open", "{}")).status).toBe(429);
    for (const path of ["/fhe/other", "/fhe/key/x"]) expect((await get(path)).status).toBe(404);
    expect((await get("/fhe/run")).status).toBe(404);
    engine.close();
  });

  it("counts a round once while it is being opened", async () => {
    await openGate();
    let [most, open] = [0, true];
    const watch = () => void ((most = Math.max(most, gate.playing)), open && setImmediate(watch));
    watch();
    const p = person();
    await venue.createMarket([p.address, bots[0].address], STAKE, p);
    open = false;
    expect(most).toBe(1);
  });

  it("limits one network, and one wallet that starts again takes no second place", async () => {
    await openGate({ perAddress: 3 });
    const ann = person();
    const open = (p: typeof ann) => venue.createMarket([p.address, bots[0].address], STAKE, p);
    for (let i = 0; i < 5; i++) await open(ann); // five reloads while opening
    expect(gate.playing).toBe(1);
    await open(person());
    await open(person());
    await expect(open(person())).rejects.toMatchObject({ status: 429, message: expect.stringContaining("Your network already has 3 open rounds") });
    const p = person();
    await expect(venue.createMarket([p.address, bots[0].address], STAKE * 2n, p)).rejects.toMatchObject({ status: 400 });
  });

  it("lets nobody make the sequencer read Stellar again and again", async () => {
    await openGate({ readsPerAddress: 2 });
    const ann = person();
    const m = await venue.createMarket([ann.address, bots[0].address], STAKE, ann);
    const sign = () => get(`/markets/${m.marketId}/settlement`, { method: "POST" }).then((r) => r.status);
    expect([await sign(), await sign(), await sign()]).toEqual([409, 409, 429]); // 409: trading has not ended
    expect((await get("/markets/0000000000000000/session", { method: "POST", body: "{}" })).status).toBe(404);
  });

  it("is well when nobody plays, and says what is wrong when it is not", async () => {
    await openGate({});
    const later = Date.now() + 3_600_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => later);
    expect(await get("/health")).toMatchObject({ status: 200, body: { ok: true, why: null } });
    clock.mockRestore();
    for (const b of bots) b.trouble = true;
    expect(await get("/health")).toMatchObject({ status: 200, body: { ok: false, sequencer: true, why: expect.stringContaining("No bot can pay") } });
    gate.close();
    await openGate({}, (await freePort(port + 200, 500))!);
    expect(await get("/health")).toMatchObject({ status: 200, body: { ok: false, sequencer: false, why: "The sequencer does not answer." } });
  });

  it("takes no new rounds before it is replaced", async () => {
    await openGate({});
    gate.draining = true;
    const ann = person();
    await expect(venue.createMarket([ann.address, bots[0].address], STAKE, ann)).rejects.toMatchObject({ status: 503, message: expect.stringContaining("starts again soon") });
    expect((await get("/health")).body).toMatchObject({ ok: true, playing: 0, draining: true });
  });

  it("hands a market's socket through, for its own page, and closes one that floods", async () => {
    await openGate(PUBLIC);
    const ann = person();
    const m = await venue.createMarket([ann.address, bots[0].address], STAKE, ann);
    const heard: ServerMsg[] = [];
    const sealed = venue.connect(m.marketId, ann.address, m.orderKey, ann.sign, (x) => heard.push(x));
    await expect.poll(() => heard.map((x) => x.type), { timeout: 5000 }).toContain("welcome");
    sealed.settle();
    await expect.poll(() => heard, { timeout: 5000 }).toContainEqual({ type: "error", message: "nothing to settle: trading is not on" });
    sealed.close();
    const ws = `${url.replace("http", "ws")}/markets/${m.marketId}/ws`;
    // SDK 0.2 made no key for its line
    const plain = new WebSocket(ws);
    const told = await new Promise<{ message: string }>((ok) => (plain.onmessage = async (e) => {
      const x = JSON.parse(String(e.data));
      if (x.type !== "challenge") return ok(x);
      plain.send(JSON.stringify({ type: "auth", address: ann.address, signature: await ann.sign(`lathra-ws-auth:${m.marketId}:${x.nonce}`) }));
    }));
    expect(told.message).toContain("sealed lines only");
    const flood = new WebSocket(ws);
    const closed = new Promise((r) => (flood.onclose = r));
    await new Promise((r) => (flood.onopen = r));
    for (let i = 0; i < 100; i++) flood.send("x".repeat(8224));
    await closed;
    // Node's fetch and WebSocket send no Origin unless asked to
    const other = await fetch(ws.replace("ws", "http"), { headers: { origin: "https://elsewhere.example" } });
    expect(other.status).toBe(403);
    await expect.poll(async () => (await get("/health")).body.sockets).toBe(0);
  });
});
