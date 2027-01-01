/**
 * Calculating on encrypted numbers with the real engine (crates/sequencer/src/fhe_code.rs), and a relayer in between that writes down
 * everything it carries, and then cheats.
 *
 * Needs a server with encrypted accounts: `pnpm start:encrypted` in another terminal, or LATHRA_SEQUENCER_URL. Nothing is sent to Stellar.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Fhe, type FheStep } from "../../src/fhe.js";

const server = (process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790").replace(/\/$/, "");
const person = () => {
  const kp = Keypair.random();
  return { address: kp.publicKey(), sign: (m: string) => Buffer.from(kp.sign(Buffer.from(m))).toString("hex") };
};

/** both ways */
const carried: string[] = [];
/** what the relayer does with a question instead of passing it on */
let cheat: ((path: string, body: string) => { path: string; body: string } | string) | null = null;
const relayer = createServer(async (q, a) => {
  let body = "";
  for await (const b of q) body += b;
  const does = cheat?.(q.url!, body) ?? { path: q.url!, body };
  if (typeof does === "string") return void a.writeHead(200, { "content-type": "application/json" }).end(does);
  const r = await fetch(server + does.path, { method: q.method, headers: { "content-type": "application/json" }, body: does.body || undefined });
  const text = await r.text();
  carried.push(body, text);
  a.writeHead(r.status, { "content-type": "application/json" }).end(text);
});
let url: string;
beforeAll(async () => {
  await new Promise<void>((ok) => relayer.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(relayer.address() as AddressInfo).port}`;
});
afterAll(() => void relayer.close());

it("adds, compares, averages and chooses without opening, and the relayer never has a number", async () => {
  const me = person(), steps: FheStep[] = [];
  const fhe = await Fhe.connect(me, { server: url, onStep: (s) => steps.push(s) });
  const [ours, theirs] = [1_234_567_890, -987_654_321];
  const a = await fhe.encrypt(ours), b = await fhe.encrypt(theirs);
  const sum = await fhe.add(a, b);
  expect(await fhe.decrypt(sum)).toBe(ours + theirs);
  const more = await fhe.gt(a, b);
  expect(more.kind).toBe("yes-no");
  expect(await fhe.decrypt(more)).toBe(true);
  expect(await fhe.decrypt(await fhe.select(more, b, a))).toBe(theirs);
  expect(await fhe.decrypt(await fhe.lt(await fhe.mul(await fhe.sub(sum, 246_913_000), 3), 1_708))).toBe(true); // 569 × 3 = 1707
  // neither number, nor what came out, as text or as four bytes
  const all = carried.join("\n");
  expect(all.length).toBeGreaterThan(60_000);
  for (const n of [ours, theirs, ours + theirs, 246_913_000]) {
    const four = Buffer.alloc(4);
    four.writeInt32LE(n);
    for (const way of [String(Math.abs(n)), four.toString("hex"), Buffer.from(four).reverse().toString("hex")]) expect(all).not.toContain(way);
  }
  // and the bytes that came out are the engine's own: another hash and size than what went in
  const [sent, kept] = [steps.find((s) => s.what === "encrypt")!, steps.find((s) => s.what === "input")!];
  expect(sent).toMatchObject({ bytes: expect.any(Number), value: String(ours) });
  expect(kept).toMatchObject({ sha256: a.sha256, bytes: a.bytes });
  expect(a.bytes).toBeGreaterThan(200_000);
  console.log("ms:", Object.fromEntries(steps.flatMap((s) => (s.by === "engine" && "ms" in s ? [[s.what, s.ms]] : []))));
}, 300_000);

it("opens nothing for somebody else, and a relayer that cheats is found out", async () => {
  const [me, other] = [person(), person()];
  const fhe = await Fhe.connect(me, { server: url });
  let taken = "";
  cheat = (path, body) => (path.endsWith("/inputs") && (taken = body), { path, body });
  const a = await fhe.encrypt(77);
  // the sealed number once more, under another name
  cheat = null;
  const as = { ...(JSON.parse(taken) as object), owner: other.address };
  expect((await fetch(`${url}${await at()}/fhe/inputs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(as) })).status).toBe(409);
  // somebody else signs for my ciphertext
  const sign = me.sign;
  me.sign = other.sign;
  await expect(fhe.decrypt(a)).rejects.toMatchObject({ status: 401 });
  me.sign = sign;
  // another calculation than the one I asked for, which the engine really did
  const more = await fhe.add(a, 1);
  const { id, kind, sha256, bytes, piece } = more;
  cheat = (path, body) => (path.endsWith("/run") ? JSON.stringify({ id, kind, sha256, bytes, piece, ms: 1 }) : { path, body });
  const less = await fhe.sub(a, 1);
  await expect(fhe.decrypt(less)).rejects.toThrow("something else than you asked for");
  cheat = null;
  expect(await fhe.decrypt(more)).toBe(78);
}, 120_000);

/** Where the engine is on this server: in our public one beside the first program. */
const at = async () => ((await (await fetch(`${url}/status`)).json()) as { encrypted?: string | null }).encrypted ?? "";
