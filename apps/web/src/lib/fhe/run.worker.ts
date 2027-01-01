/// <reference lib="webworker" />
/**
 * Runs the code of /fhe, away from the page: a worker has no document, no localStorage and no wallet. What it could still reach of this
 * address, its databases and its other tabs, is taken away before the first line runs. The code gets `Fhe`, `me` and `console`.
 */
import { Buffer } from "buffer";
import { Keypair } from "@stellar/stellar-sdk";
import { Fhe, Secret, type FheStep } from "@lathra/sdk/fhe";

/** What the page hears. `at`: milliseconds since Run. A ciphertext is named by `#` and its id. */
export type Heard = { at: number } & (
  | { t: "call"; id: number; line: number; method: string; args: (string | number)[] }
  | { t: "step"; call: number | null; s: FheStep }
  | { t: "done"; id: number; secret?: string; key?: number }
  | { t: "failed"; id: number }
  /** the engine calculates a round first: this call goes on after so many seconds */
  | { t: "wait"; id: number; freeIn: number }
  | { t: "log"; line: number; text: string }
  | { t: "error"; line: number | null; message: string; freeIn?: number; status?: number }
  | { t: "end" }
);
type Say = Heard extends infer H ? (H extends { at: number } ? Omit<H, "at"> : never) : never;
export interface Ask { code: string; server: string }

(globalThis as { Buffer?: unknown }).Buffer ??= Buffer;
const self_ = self as unknown as DedicatedWorkerGlobalScope;
const post = self_.postMessage.bind(self_);
const listen = self_.addEventListener.bind(self_);
const TAKEN = ["indexedDB", "caches", "BroadcastChannel", "Worker", "SharedWorker", "importScripts", "postMessage", "close"];
for (let o: object | null = self_; o; o = Object.getPrototypeOf(o) as object | null) for (const k of TAKEN) Reflect.deleteProperty(o, k);
/** Names the code doesn't get, so that a slip says "fetch is not available" and not something odd. */
const HIDDEN = ["self", "globalThis", "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "navigator", "location", ...TAKEN];

const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<unknown>;
/** The code's own lines, in the stack of an error made under it. */
const line = (e: unknown) => Number(/code\.js:(\d+)/.exec((e as Error)?.stack ?? "")?.[1] ?? NaN);
let above = 2; // what the constructor puts above the code: two lines in every engine we know, measured once below
try {
  new (Function as unknown as new (...a: string[]) => () => void)("x", "throw new Error()\n//# sourceURL=code.js")();
} catch (e) {
  above = (line(e) || 3) - 1;
}
const here = () => line(new Error()) - above || 0;
/** How long one call waits for a busy engine, all in all. A round of private perps takes it about a minute and a half. */
const PATIENCE = 5 * 60_000;

const text = (x: unknown): string =>
  typeof x === "string" ? x : x instanceof Secret ? `Secret(${x.bytes.toLocaleString("en-US")} bytes)` : typeof x === "object" && x ? JSON.stringify(x) : String(x);
const named = (x: unknown) => (x instanceof Secret ? `#${x.id}` : typeof x === "number" ? x : text(x));

/** Made here, for this page alone, and gone with it. */
const kp = Keypair.random();
const me = { address: kp.publicKey(), sign: (m: string) => Buffer.from(kp.sign(Buffer.from(m, "utf8"))).toString("hex") };

async function run({ code, server }: Ask) {
  const t0 = performance.now();
  const say = (m: Say) => post({ ...m, at: Math.round(performance.now() - t0) });
  let n = 0, now: number | null = null, last = 0;
  /** One call of the SDK: which line asked for it, and when it is back. What it does before its first wait is its own. */
  const track = async <T,>(method: string, args: unknown[], go: () => Promise<T>): Promise<T> => {
    const id = ++n;
    say({ t: "call", id, line: (last = here() || last), method, args: args.map(named) });
    for (const began = performance.now(); ; )
      try {
        now = id;
        const waiting = go();
        now = null;
        const r = await waiting;
        say({ t: "done", id, ...(r instanceof Secret && { secret: r.id }), ...(r instanceof Fhe && { key: r.key.bytes }) });
        return r;
      } catch (e) {
        now = null;
        const { status, freeIn } = e as { status?: number; freeIn?: number };
        if (status === 503 && freeIn && performance.now() - began + freeIn * 1000 < PATIENCE) {
          say({ t: "wait", id, freeIn });
          await new Promise((on) => setTimeout(on, freeIn * 1000 + 500));
          continue;
        }
        say({ t: "failed", id });
        throw e;
      }
  };
  const watched = (fhe: Fhe) =>
    new Proxy(fhe, {
      get: (on, k) => {
        const v = Reflect.get(on, k) as unknown;
        return typeof v === "function" && k !== "constructor" ? (...a: unknown[]) => track(String(k), a, () => (v as (...a: unknown[]) => Promise<unknown>).apply(on, a)) : v;
      },
    });
  const api = {
    connect: async (who: Parameters<typeof Fhe.connect>[0], o: Parameters<typeof Fhe.connect>[1] = {}) =>
      watched(await track("connect", [], () => Fhe.connect(who, { server, ...o, onStep: (s) => (say({ t: "step", call: now, s }), o.onStep?.(s)) }))),
  };
  const log = (...a: unknown[]) => say({ t: "log", line: here(), text: a.map(text).join(" ") });
  try {
    const go = new AsyncFunction("Fhe", "me", "console", ...HIDDEN, `${code}\n//# sourceURL=code.js`);
    await go(api, me, { log, info: log, warn: log, error: log });
    say({ t: "end" });
  } catch (e) {
    const { message, freeIn, status } = e as Error & { freeIn?: number; status?: number };
    const at = line(e) - above;
    say({ t: "error", line: at > 0 ? at : null, message: message || String(e), freeIn, status });
  }
}

/** Zama's library is 4.5 MB, so it starts loading when the page opens. A run waits for it: loaded twice at once, the second one takes away the memory of the first. */
let warm: Promise<unknown> = Promise.resolve();
listen("message", (e: MessageEvent<Ask | "warm">) => {
  const ask = e.data;
  if (ask === "warm") warm = import("tfhe").then((m) => m.default()).catch(() => undefined); // the SDK loads it again and says what is wrong
  else void warm.then(() => run(ask));
});
