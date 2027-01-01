/**
 * Numbers that are encrypted outside, on the public server's second container as it stands on a server (compose.yaml): every step once,
 * then as many ciphertexts as it keeps, and a round of private perps beside them, paid out on testnet: what both take of its memory, and
 * that a match goes first.
 *
 *   API=https://lathra.test DIR=/opt/hk/lathra OUT=shots pnpm tsx deploy/practice/fhe.ts
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { record } from "../../apps/house/src/record.js";
import { Fhe, type FheStep } from "../../packages/sdk/src/fhe.js";
import { SequencerError } from "../../packages/sdk/src/index.js";

const need = (k: string) => process.env[k] ?? (() => { throw new Error(`Setup required: ${k}`); })();
const [API, DIR, OUT] = ["API", "DIR", "OUT"].map(need);
mkdirSync(OUT, { recursive: true });
const began = Date.now();
const say = (what: string) => console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s  ${what}`);
const must = (what: string, ok: unknown) => { if (!ok) throw new Error(`not so: ${what}`); say(`ok  ${what}`); };
const compose = (...a: string[]) => execFileSync("docker", ["compose", "--profile", "encrypted", ...a], { encoding: "utf8", cwd: DIR }).trim();
const memory = (what: "current" | "peak") => Math.round(Number(compose("exec", "-T", "encrypted", "cat", `/sys/fs/cgroup/memory.${what}`)) / 1e5) / 10;

const ms: Record<string, number[]> = {};
const waits: Record<string, number> = {};
const join = () => {
  const kp = Keypair.random();
  const onStep = (s: FheStep) => void (s.by === "engine" && "ms" in s && (ms[s.what] ??= []).push(s.ms));
  return Fhe.connect({ address: kp.publicKey(), sign: (m) => Buffer.from(kp.sign(Buffer.from(m))).toString("hex") }, { server: API, onStep });
};
/** As a page does it: when the server says later, later. */
async function patient<T>(ask: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await ask();
    } catch (e) {
      if (!(e instanceof SequencerError) || !e.freeIn) throw e;
      if (Date.now() - began > 25 * 60_000) throw new Error(`still not after 25 minutes: ${e.message}`);
      waits[e.message.split(".")[0]!] = (waits[e.message.split(".")[0]!] ?? 0) + e.freeIn;
      await new Promise((r) => setTimeout(r, Math.min(e.freeIn!, 60) * 1000));
    }
  }
}

const before = memory("current");
say(`the container has ${before} MB`);
const ann = await patient(join);
const a = await patient(() => ann.encrypt(4200)), b = await patient(() => ann.encrypt(-900));
say("two numbers are in");
const open = async (s: Parameters<Fhe["decrypt"]>[0]) => patient(() => ann.decrypt(s));
must("4200 + -900 = 3300", (await open(await patient(() => ann.add(a, b)))) === 3300);
must("4200 - -900 = 5100", (await open(await patient(() => ann.sub(a, b)))) === 5100);
must("4200 × -3 = -12600", (await open(await patient(() => ann.mul(a, -3)))) === -12600);
const more = await patient(() => ann.gt(a, b));
must("4200 > -900", (await open(more)) === true);
must("-900 ≥ -900", (await open(await patient(() => ann.ge(b, -900)))) === true);
must("not 4200 < -900", (await open(await patient(() => ann.lt(a, b)))) === false);
must("the smaller one is -900", (await open(await patient(() => ann.min(a, b)))) === -900);
must("the larger one is 4200", (await open(await patient(() => ann.max(a, b)))) === 4200);
must("yes chooses the first", (await open(await patient(() => ann.select(more, a, b)))) === 4200);
const calm = memory("current");
say(`every step once: ${JSON.stringify(ms)} ms`);

const { atOnce, each } = ann.engine.limits;
const owners = await Promise.all(Array.from({ length: atOnce / each }, () => patient(join)));
/** when each one that is still kept went in: the thirteenth of an owner takes the place of its oldest */
const kept: number[] = [];
const matching = (e: unknown) => e instanceof SequencerError && /is calculating a round/.test(e.message);
let full = 0, match: { kept: number; secs: number; mostMB: number } | null = null;
/** A round through the gate, as any player has it: a new wallet against the server's bot. A testnet node that is too busy gets three tries. */
async function round(tries = 3): ReturnType<typeof record> {
  try {
    return await record({ url: `${API}/encrypted`, say, signal: AbortSignal.timeout(15 * 60_000) });
  } catch (e) {
    if (tries < 2) throw e;
    say(`the round: ${(e as Error).message}. Once more`);
    await new Promise((r) => setTimeout(r, 30_000));
    return round(tries - 1);
  }
}
let played: ReturnType<typeof record> | undefined;
for (let n = 0; !match; n++) {
  if (Date.now() - began > 40 * 60_000) throw new Error("no match was calculated beside them in 40 minutes");
  try {
    await owners[n % owners.length]!.encrypt(n);
    kept.push(Date.now());
    if (kept.length > atOnce) kept.shift();
    if (kept.length === atOnce && !full) {
      say(`${atOnce} are in, ${(full = memory("current"))} MB`);
      played = round();
      played.catch((e: Error) => { say(`the round: ${e.message}`); process.exit(1); });
    }
    await new Promise((r) => setTimeout(r, 3100)); // the gate lets 20 a minute through
  } catch (e) {
    if (!(e instanceof SequencerError) || !e.freeIn) throw e;
    if (!matching(e)) { await new Promise((r) => setTimeout(r, Math.min(e.freeIn!, 10) * 1000)); continue; }
    const since = Date.now(), here = kept.filter((t) => since - t < 9 * 60_000).length;
    let mostMB = 0, goesOn = true;
    while (goesOn) {
      mostMB = Math.max(mostMB, memory("current"));
      await new Promise((r) => setTimeout(r, 3100));
      goesOn = await owners[0]!.encrypt(0).then(() => false, (x) => { if (x instanceof SequencerError && x.freeIn) return matching(x); throw x; });
    }
    const secs = Math.round((Date.now() - since) / 1000);
    say(`a match beside ${here} of them: steps had to wait ${secs} s, ${mostMB} MB at most`);
    if (here === atOnce) match = { kept: here, secs, mostMB };
  }
}
const paid = await played!;
must("the round beside them is paid, and nothing is lost", paid.payouts.reduce((a, p) => a + Number(p), 0) === 2 * Number(paid.stake));
const numbers = { ms, waited: waits, memoryMB: { before, afterEveryStep: calm, full, duringAMatch: match, peak: memory("peak") }, ciphertexts: atOnce };
say(JSON.stringify(numbers));
writeFileSync(`${OUT}/fhe.json`, JSON.stringify(numbers, null, 2));
must("the container was never started anew", execFileSync("docker", ["inspect", "-f", "{{.RestartCount}}", compose("ps", "-q", "encrypted")], { encoding: "utf8" }).trim() === "0");
