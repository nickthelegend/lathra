/**
 * What `@lathra/sdk/fhe` sends and refuses. The encryption is Zama's own. The engine here is a stand-in that opens the outer seal and
 * calculates nothing: fhe.testnet.test.ts has the real one.
 */
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { Keypair } from "@stellar/stellar-sdk";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import type * as Tfhe from "tfhe";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Fhe, type FheStep } from "../../src/fhe.js";
import { envelopeKey } from "../../src/orders.js";
import { openBytes, openSealed, sealingKeys, type Sealed } from "../../src/seal.js";

const lib = createRequire(import.meta.url)("node-tfhe") as typeof Tfhe;
const sha = (b: Uint8Array | string) => bytesToHex(sha256(typeof b === "string" ? new TextEncoder().encode(b) : b));
const publicKey = lib.TfheCompactPublicKey.new(lib.TfheClientKey.generate(lib.TfheConfigBuilder.default().build())).safe_serialize(1n << 20n);

const kp = Keypair.random();
const signed: string[] = [];
const me = { address: kp.publicKey(), sign: (m: string) => (signed.push(m), Buffer.from(kp.sign(Buffer.from(m))).toString("hex")) };
const seal = sealingKeys();
let server: Server, url: string;
/** what arrived, and what the stand-in says of a number it can't know */
let heard: { path: string; body: string }[], value: number | boolean, made: string, clock: number;

/** One sealed piece for whoever asked, as crates/sequencer/src/keys.rs makes it. */
function answer(key: string, id: string, time: number, said: object) {
  const k = envelopeKey(x25519.getSharedSecret(hexToBytes(seal.secret), hexToBytes(key)), hexToBytes(key), hexToBytes(seal.key), `lathra/line/v1/machine:fhe:${id}:${time}`);
  const piece = new Uint8Array(4096).fill(32);
  piece.set(new TextEncoder().encode(`.${JSON.stringify(said)}`));
  return bytesToHex(chacha20poly1305(k, new Uint8Array(12)).encrypt(piece));
}

beforeEach(async () => {
  [heard, value, made, clock] = [[], 0, "", 0];
  signed.length = 0;
  server = createServer(async (q, a) => {
    let body = "";
    for await (const b of q) body += b;
    heard.push({ path: q.url!, body });
    const say = (o: object, status = 200) => void a.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(o));
    const kept = { id: String(heard.length).padStart(32, "0"), kind: "number", sha256: "00", bytes: 3, piece: "00", ms: 1 };
    if (q.url === "/status") return say({ encrypted: "/encrypted" });
    if (q.url === "/encrypted/fhe") return say({ key: { bytes: publicKey.length, sha256: sha(publicKey) }, sealTo: seal.key });
    if (q.url === "/encrypted/fhe/key") return say({ key: Buffer.from(publicKey).toString("base64") });
    if (q.url === "/encrypted/fhe/open") {
      const o = JSON.parse(body) as { id: string; time: number; key: string };
      if (clock && o.time !== clock) return say({ error: "too old", now: clock }, 401);
      return say({ sealed: [answer(o.key, o.id, o.time, { value, made })] });
    }
    say(kept);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => void server.close());

it("seals an encrypted number to the engine and its owner, and tells every step", async () => {
  const steps: FheStep[] = [];
  const fhe = await Fhe.connect(me, { server: url, onStep: (s) => steps.push(s) });
  expect(fhe.key).toEqual({ bytes: publicKey.length, sha256: sha(publicKey) });
  const a = await fhe.encrypt(1234567890);
  const { owner, ...sealed } = JSON.parse(heard.at(-1)!.body) as Sealed & { owner: string };
  expect(owner).toBe(me.address);
  const list = openBytes(seal.secret, sealed, "fhe-input", me.address);
  expect(() => openBytes(seal.secret, sealed, "fhe-input", Keypair.random().publicKey())).toThrow("does not open");
  const inside = lib.CompactCiphertextList.safe_deserialize(list, 1n << 20n);
  expect([inside.len(), inside.get_kind_of(0)]).toEqual([1, lib.FheTypes.Int32]);

  const sum = await fhe.add(a, 900);
  expect(openSealed(seal.secret, JSON.parse(heard.at(-1)!.body) as Sealed, "fhe-run", me.address)).toEqual({ op: "add", with: [a.id, 900] });
  [value, made] = [1234568790, sha(`add:${sha(list)}:900`)];
  expect(signed).toEqual([]); // nothing was signed until something is opened
  expect(await fhe.decrypt(sum)).toBe(1234568790);
  expect(signed[0]).toMatch(new RegExp(`^lathra-fhe-open:${me.address}:${sum.id}:\\d{10}:[0-9a-f]{64}$`));
  expect(steps.map((s) => `${s.by} ${s.what}`)).toEqual(["you encrypt", "relayer carry", "engine input", "relayer carry", "engine add", "you sign", "engine open", "relayer carry", "you decrypt"]);
  expect(steps[0]).toMatchObject({ value: "1234567890", bytes: list.length, sha256: sha(list) });
  expect(steps[1]).toMatchObject({ to: "engine", bytes: list.length + 16 });
  expect(steps.every((s) => !("piece" in s) || /^([0-9a-f]{2})*$/.test(s.piece))).toBe(true);
  // what was carried: neither number, as text or as bytes
  const carried = heard.map((h) => h.body).join();
  for (const n of ["1234567890", "1234568790", "499602d2", "d2029649"]) expect(carried).not.toContain(n);
});

it("notices when the engine was asked for something else on the way", async () => {
  const fhe = await Fhe.connect(me, { server: url });
  const a = await fhe.encrypt(5), less = await fhe.sub(a, 3);
  [value, made] = [8, sha(`add:${"00".repeat(32)}:3`)];
  await expect(fhe.decrypt(less)).rejects.toThrow("something else than you asked for");
});

it("asks once more with the server's clock", async () => {
  const fhe = await Fhe.connect(me, { server: url });
  const a = await fhe.encrypt(5);
  const { owner: _, ...sealed } = JSON.parse(heard.at(-1)!.body) as Sealed & { owner: string };
  [clock, value, made] = [1_700_000_000, 5, sha(openBytes(seal.secret, sealed, "fhe-input", me.address))];
  expect(await fhe.decrypt(a)).toBe(5);
  expect(signed.map((m) => m.split(":")[3])).toEqual([expect.any(String), "1700000000"]);
});

it("takes whole numbers of 32 bits and nothing else", async () => {
  const fhe = await Fhe.connect(me, { server: url });
  const before = heard.length;
  for (const n of [2 ** 31, -(2 ** 31) - 1, 1.5, NaN, Infinity, "5" as never, null as never, 2n ** 40n]) await expect(fhe.encrypt(n)).rejects.toThrow("a whole number from -2147483648 to 2147483647");
  expect(heard.length).toBe(before);
  for (const n of [2 ** 31 - 1, -(2 ** 31), 7n, -0]) await fhe.encrypt(n);
  const a = await fhe.encrypt(1);
  await expect(fhe.add(a, 2 ** 31)).rejects.toThrow("a whole number");
  await expect(fhe.add({ ...a } as never, 1)).rejects.toThrow("a whole number");
});

it("keeps Zama's library out of the main package", () => {
  const index = readFileSync(new URL("../../src/index.ts", import.meta.url), "utf8");
  expect(index).not.toContain("fhe.js");
});
