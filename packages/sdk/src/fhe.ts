/**
 * Calculate on numbers that stay encrypted:
 *
 *   const fhe = await Fhe.connect(me);           // fetches the engine's public key
 *   const a = await fhe.encrypt(4200);           // here, with Zama's tfhe
 *   const sum = await fhe.add(a, await fhe.encrypt(900));
 *   await fhe.decrypt(sum);                      // you sign, the answer comes sealed to you: 5100
 *
 * You encrypt. The relayer, the gate in front of the engine (apps/house/src/gate.ts), carries sealed bytes and has no key. The engine
 * (crates/sequencer/src/fhe_code.rs) calculates on the ciphertexts and opens one only for the address it belongs to. The engine holds the
 * decryption key. On our public server that is us; a secure machine is built to keep it from us too.
 *
 * `tfhe` is loaded on first use: `npm i tfhe` for a page, `npm i node-tfhe` for Node, both 1.8.2, the version of the engine.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type * as Tfhe from "tfhe";
import { SealedLine } from "./line.js";
import { usualServer } from "./networks.js";
import { seal, sealBytes, type Sealed } from "./seal.js";
import { SequencerClient, SequencerError, type Asker } from "./sequencer.js";

/** What happened to a number, as it happens. `piece`: 96 bytes out of the middle, in hex. */
export type FheStep =
  | { at: number; by: "you"; what: "encrypt"; value: string; sha256: string; bytes: number; piece: string; ms: number }
  /** sealed bytes, which the relayer passes on */
  | { at: number; by: "relayer"; what: "carry"; to: "engine" | "you"; bytes: number; piece: string }
  | { at: number; by: "engine"; what: "input" | FheOperation; id: string; sha256: string; bytes: number; piece: string; ms: number }
  | { at: number; by: "you"; what: "sign"; message: string }
  /** the sealed answer */
  | { at: number; by: "engine"; what: "open"; id: string; bytes: number; piece: string }
  | { at: number; by: "you"; what: "decrypt"; value: string };
export type FheOperation = "add" | "sub" | "mul" | "gt" | "ge" | "lt" | "min" | "max" | "select";

/** `GET /fhe`: what the engine offers, and its limits. */
export interface FheEngine {
  scheme: string;
  /** of Zama's tfhe-rs */
  version: string;
  key: { bytes: number; sha256: string };
  /** the engine's X25519 key: what you send is sealed to it. It comes through the relayer, and nothing here proves it. A secure machine's quote covers it: compare it yourself (`checkMachine`). */
  sealTo: string;
  operations: FheOperation[];
  /** `bits`: of a number, with its sign. Ciphertexts are kept `minutes` long, `each` for one address and `atOnce` in all. */
  limits: { bits: number; each: number; atOnce: number; minutes: number };
  /** how long each step took the last time, in milliseconds. null: not since the engine started */
  ms: Record<"input" | FheOperation, number | null>;
  /** it calculates something else first, for about so many seconds */
  busy: { why: string; freeIn: number } | null;
}

/** As the engine describes a ciphertext. */
interface Kept { id: string; kind: "number" | "yes-no"; sha256: string; bytes: number; piece: string; ms: number }

/** One encrypted number, or an encrypted yes or no, at the engine. This is its name, its hash and its size. */
export class Secret {
  readonly id: string;
  readonly kind: "number" | "yes-no";
  readonly sha256: string;
  readonly bytes: number;
  readonly piece: string;
  /** @internal */
  constructor(k: Kept) {
    [this.id, this.kind, this.sha256, this.bytes, this.piece] = [k.id, k.kind, k.sha256, k.bytes, k.piece];
  }
}
/** How each was made, as a hash over what went into it. The engine says the same under its seal when it opens one: if somebody on the way had another sum calculated, it shows. That holds when `sealTo` is the engine's own. */
const made = new WeakMap<Secret, string>();

const [LEAST, MOST] = [-(2 ** 31), 2 ** 31 - 1];
const PIECE = 96;
/** An addition takes seconds there, and others may be in front. */
const WAIT_MS = 90_000;
const hash = (b: Uint8Array | string) => bytesToHex(sha256(typeof b === "string" ? new TextEncoder().encode(b) : b));
const middle = (b: Uint8Array) => bytesToHex(b.subarray(b.length >> 1, (b.length >> 1) + PIECE));
const middleOf = (hex: string) => hex.slice((hex.length >> 2) * 2, (hex.length >> 2) * 2 + 2 * PIECE);

const whole = (n: number | bigint): number => {
  const v = Number(n);
  if ((typeof n !== "number" && typeof n !== "bigint") || !Number.isInteger(v) || v < LEAST || v > MOST) throw new RangeError(`a whole number from ${LEAST} to ${MOST}, not ${String(n)}`);
  return v || 0; // not -0
};

/** Zama's library, once. Its build for browsers can't run in Node, and the other way round. */
let loaded: Promise<typeof Tfhe> | undefined;
const library = () =>
  (loaded ??= (async () => {
    const inNode = typeof process !== "undefined" && !!process.versions?.node && typeof window === "undefined";
    const name = "node-tfhe"; // in a variable, so that a page's bundler doesn't look for it
    try {
      if (inNode) return ((await import(/* @vite-ignore */ name)) as { default: typeof Tfhe }).default;
      const web = await import("tfhe");
      await web.default();
      return web;
    } catch (e) {
      loaded = undefined;
      throw new Error(`Zama's library did not load. Is ${inNode ? name : "tfhe"}@1.8.2 installed? ${(e as Error).message}`);
    }
  })());

export class Fhe {
  /** the engine's public key: whoever has it can encrypt, and nothing else */
  readonly key: { bytes: number; sha256: string };
  private constructor(
    private readonly me: Asker,
    private readonly server: SequencerClient,
    /** what the engine said about itself when you connected */
    readonly engine: FheEngine,
    private readonly lib: typeof Tfhe,
    private readonly publicKey: Tfhe.TfheCompactPublicKey,
    private readonly onStep: (s: FheStep) => void,
  ) {
    this.key = engine.key;
  }

  /** `me`: your address, and how you sign (hex, as everywhere in this SDK). You sign only when you open something. */
  static async connect(me: Asker, o: { server?: string; onStep?: (s: FheStep) => void } = {}): Promise<Fhe> {
    const at = (o.server ?? usualServer()).replace(/\/$/, "");
    // our public server has the engine in a second program, beside the first one
    const { encrypted } = await new SequencerClient(at).status();
    const server = new SequencerClient(at + (encrypted ?? ""));
    const [engine, { key }, lib] = await Promise.all([server.call<FheEngine>("/fhe"), server.call<{ key: string }>("/fhe/key"), library()]);
    const bytes = Uint8Array.from(atob(key), (c) => c.charCodeAt(0));
    if (hash(bytes) !== engine.key.sha256) throw new Error("the public key is not the one the engine names");
    return new Fhe(me, server, engine, lib, lib.TfheCompactPublicKey.safe_deserialize(bytes, 1n << 20n), o.onStep ?? (() => {}));
  }

  /** Encrypts a whole number of 32 bits, with its sign, on this computer, and hands the ciphertext to the engine. */
  async encrypt(n: number | bigint): Promise<Secret> {
    const value = whole(n), began = performance.now();
    const list = this.lib.CompactCiphertextList.builder(this.publicKey);
    let bytes: Uint8Array;
    try {
      list.push_i32(value);
      const packed = list.build_packed();
      bytes = packed.safe_serialize(1n << 20n);
      packed.free();
    } finally {
      list.free();
    }
    const sha = hash(bytes);
    this.onStep({ at: Date.now(), by: "you", what: "encrypt", value: String(value), sha256: sha, bytes: bytes.length, piece: middle(bytes), ms: Math.round(performance.now() - began) });
    return this.send("/fhe/inputs", sealBytes(this.engine.sealTo, bytes, "fhe-input", this.me.address), "input", sha);
  }

  add = (a: Secret, b: Secret | number) => this.run("add", a, b);
  sub = (a: Secret, b: Secret | number) => this.run("sub", a, b);
  /** times a number that the engine may know */
  mul = (a: Secret, by: number) => this.run("mul", a, by);
  /** Is a more than b? An encrypted yes or no. */
  gt = (a: Secret, b: Secret | number) => this.run("gt", a, b);
  ge = (a: Secret, b: Secret | number) => this.run("ge", a, b);
  lt = (a: Secret, b: Secret | number) => this.run("lt", a, b);
  min = (a: Secret, b: Secret) => this.run("min", a, b);
  max = (a: Secret, b: Secret) => this.run("max", a, b);
  /** `yes` or `no`, whichever the encrypted answer says. Nobody learns which. */
  select = (when: Secret, yes: Secret, no: Secret) => this.run("select", when, yes, no);

  /** Opens a result for you. You sign, and the answer comes sealed to a key made for this one question. */
  async decrypt(s: Secret): Promise<number | boolean> {
    return this.open(s, Math.floor(Date.now() / 1000), true);
  }

  private async run(what: FheOperation, ...with_: (Secret | number)[]): Promise<Secret> {
    const how = [what, ...with_.map((x) => (x instanceof Secret ? this.from(x) : whole(x)))].join(":");
    const message = { op: what, with: with_.map((x) => (x instanceof Secret ? x.id : whole(x))) };
    return this.send("/fhe/run", seal(this.engine.sealTo, message, "fhe-run", this.me.address), what, hash(how));
  }
  private from(s: Secret): string {
    const how = made.get(s);
    if (!how) throw new TypeError("that is not a ciphertext of this page");
    return how;
  }

  /** Something sealed to the engine, by way of the relayer, and the ciphertext that came of it. */
  private async send(path: string, sealed: Sealed, what: "input" | FheOperation, how: string): Promise<Secret> {
    this.onStep({ at: Date.now(), by: "relayer", what: "carry", to: "engine", bytes: sealed.ct.length / 2, piece: middleOf(sealed.ct) });
    const kept = await this.server.call<Kept>(path, { method: "POST", body: JSON.stringify({ owner: this.me.address, ...sealed }), signal: AbortSignal.timeout(WAIT_MS) });
    const { id, sha256, bytes, piece, ms } = kept;
    this.onStep({ at: Date.now(), by: "engine", what, id, sha256, bytes, piece, ms });
    const s = new Secret(kept);
    made.set(s, how);
    return s;
  }

  private async open(s: Secret, time: number, again: boolean): Promise<number | boolean> {
    const how = this.from(s), line = new SealedLine(), owner = this.me.address;
    const message = `lathra-fhe-open:${owner}:${s.id}:${time}:${line.key}`;
    this.onStep({ at: Date.now(), by: "you", what: "sign", message });
    const body = JSON.stringify({ owner, id: s.id, time, key: line.key, signature: await this.me.sign(message) });
    let sealed: string[];
    try {
      ({ sealed } = await this.server.call<{ sealed: string[] }>("/fhe/open", { method: "POST", body, signal: AbortSignal.timeout(WAIT_MS) }));
    } catch (e) {
      // this computer's clock is off: once more with the server's
      if (e instanceof SequencerError && e.now && again) return this.open(s, e.now, false);
      throw e;
    }
    const all = sealed.join(""), bytes = all.length / 2, piece = middleOf(all);
    this.onStep({ at: Date.now(), by: "engine", what: "open", id: s.id, bytes, piece });
    this.onStep({ at: Date.now(), by: "relayer", what: "carry", to: "you", bytes, piece });
    line.start(this.engine.sealTo, `fhe:${s.id}`, String(time));
    const said = sealed.map((p) => line.read(p)).at(-1);
    const value = said?.value;
    if (typeof value !== "number" && typeof value !== "boolean") throw new Error("the engine's answer ends in the middle");
    if (said!.made !== how) throw new Error("somebody on the way had the engine calculate something else than you asked for");
    this.onStep({ at: Date.now(), by: "you", what: "decrypt", value: typeof value === "boolean" ? (value ? "yes" : "no") : String(value) });
    return value;
  }
}
