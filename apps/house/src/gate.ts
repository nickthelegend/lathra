/**
 * The door of the practice venue. The sequencer listens on this computer only; every page and every bot-less trader comes
 * through here, on `pnpm start` as well as on a public server:
 *
 *   - only the routes there are; the trading page's (`/markets`) only for that page, a session's (`/apps`) for anybody's page;
 *   - an app somebody made (`POST /apps`) from anybody, because its address is its code: nobody can change another's;
 *   - what belongs to one player (opening a round, taking a seat, the operator's window) needs that player's signature;
 *   - in the operator's window another person's orders stay covered. The operator can read them. Nobody else can;
 *   - whoever asks for "the bot" gets the least busy one;
 *   - on a public server also limits, per address and in total. A full server says so, and when a place will be free;
 *   - there, on encrypted accounts, one round of private perps at a time: a match takes minutes, and two at once take twice as long.
 *
 * A second gate may stand beside it, for a secure machine somewhere else: the same rules, reached under /machine on the same server.
 * There the gate cannot read anything: a player's line is sealed to the machine (packages/sdk/src/line.ts).
 *
 * A public server also starts anew now and then (scripts/online.ts).
 */
import { readFile } from "node:fs/promises";
import { createServer, request, type IncomingMessage, type ServerResponse } from "node:http";
import { request as requestTls } from "node:https";
import { connect, isIPv6, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import { Buffer } from "node:buffer";
import { Keypair, hash } from "@stellar/stellar-sdk";
import { plays } from "./plays.js";
import { TESTNET, askMessage, type LathraNetwork, type MarketState, type NewMarket, type OperatorView, type Phase, type SequencerStatus } from "../../../packages/sdk/src/index.js";

export interface Limits {
  /** rounds at the same time */
  seats: number;
  perTrader: number;
  perAddress: number;
  /** new rounds from one address in an hour */
  opensPerHour: number;
  /** questions a minute, from one address and in total */
  asksPerAddress: number;
  asks: number;
  /** of those from one address, the ones for which the sequencer reads Stellar */
  readsPerAddress: number;
  socketsPerAddress: number;
  sockets: number;
  /** most each trader may put in, in stroops */
  stake: bigint;
  /** apps handed in from one address in an hour, and handed in by everybody at this moment */
  appsPerHour: number;
  appsAtOnce: number;
  /** random numbers for one address in an hour: this server pays for them */
  drawsPerHour: number;
  /** steps on encrypted numbers from one address in a minute: the engine does one at a time */
  stepsPerAddress: number;
}
export const PUBLIC: Limits = {
  seats: 12, perTrader: 2, perAddress: 5, opensPerHour: 20, asksPerAddress: 600, asks: 6000, readsPerAddress: 20, socketsPerAddress: 12, sockets: 80, stake: 1_000_000_000n, appsPerHour: 20, appsAtOnce: 4, drawsPerHour: 30, stepsPerAddress: 20,
};

export interface Bot {
  readonly address: string;
  /** its deposits are failing */
  readonly trouble: boolean;
}
export interface GateOptions {
  remember?: (session: AppSession) => void;
  /** the sequencer: http://127.0.0.1:…, or the https address of a secure machine */
  url: string;
  /** the gate of the secure machine beside this server */
  machine?: Gate;
  net?: LathraNetwork;
  bots: Bot[];
  /** may a page of this origin use the venue? */
  origin: (origin: string) => boolean;
  /** none on your own computer */
  limits?: Limits;
  /** SDK 0.2 as well, which signs where it asks and not what (LATHRA_OLD_SDK, which the sequencer reads too: its lines are not sealed) */
  old?: boolean;
  /** the folder where the sequencer beside this gate keeps the apps people handed in: a secure machine gets them from there */
  apps?: string;
  /** private perps and nothing else: the server with encrypted accounts beside the practice server (deploy/practice) */
  perpsOnly?: boolean;
  /** the path on this address where that server answers */
  encrypted?: string;
  /** why no round of private perps may start now, whatever is free: something else on this computer comes first (neighbour.ts) */
  wait?: () => Busy | null;
  /** the file with the last encrypted round that we played ourselves (record.ts), for everybody to watch */
  recording?: string;
  /** who proves random numbers when the server behind this gate has no key for it: a contract takes the proofs of one key only */
  prover?: string;
  /** more for /health and /status */
  commit?: string;
}
/** Why no new round can start, and in how many seconds one can, at the latest. */
export type Busy = NonNullable<SequencerStatus["busy"]>;

interface Round {
  /** who opened it, proved by signature */
  by: string;
  address: string;
  bots: string[];
  madeAt: number;
  /** where the sequencer has it: /markets/… or /apps/…/sessions/… */
  path: string;
  /** so long after it was opened the contract gives the stakes back, in seconds */
  timeoutSecs: number;
  /** one of the two */
  state: MarketState | null;
  session: AppSession | null;
}
/** A session of an app, as the sequencer describes it (docs/SDK.md). */
export interface AppSession {
  id: string;
  app: string;
  phase: Phase;
  players: (string | null)[];
  stake: string;
  token: string;
  endsAt: number | null;
}
/** Where a server's gate answers for its secure machine. */
export const MACHINE = "/machine";
/** And where it has the round we recorded. */
export const RECORDING = "/recording";
/** Bytes of an app: LARGEST in crates/sequencer/src/hosted.rs. */
export const LARGEST_APP = 512 * 1024;
/** Bytes of an encrypted number in a request: LARGEST in crates/sequencer/src/fhe_code.rs. */
export const LARGEST_INPUT = 40_000;
/** A step may wait for others, for 30 seconds there. */
const STEP_MS = 60_000;

/** A market whose session is not on Stellar after this long never comes: its drand round has passed. */
const OPEN_MS = 120_000;
/** So long a session waits for a friend to take a free seat. */
const SEAT_MS = 15 * 60_000;
/** Rounds older than this are over, whatever happened: from the end of trading, or from their making if trading never came. */
const OVER_MS = 25 * 60_000;
const PAID_MS = 16 * 60_000;
const CLOCK_SECS = 300;
/** Bytes one socket may send: 60 pieces of a sealed line at once and then two a second (8,224 bytes each, packages/sdk/src/line.ts). */
const BURST = 500_000;
const PER_SEC = 16_500;
/** The operator's window shows the last orders only. */
const SHOWN = 200;

class Refusal extends Error {
  constructor(readonly status: number, message: string, readonly more: Record<string, unknown> = {}) {
    super(message);
  }
}
const now = () => Math.floor(Date.now() / 1000);
/** What an app on somebody else's page may use. There are no cookies here: whoever changes anything signs it. */
const forEverybody = (path: string) => /^\/(apps(\/|$)|sessions\/|vrf(\/|$)|fhe(\/|$)|status$|attestation$)/.test(path.split("?")[0]);
/** "in about 4 minutes" */
export const inWords = (secs: number) => (secs <= 60 ? "within a minute" : `in ${Math.ceil(secs / 60)} minutes at the latest`);

/** Counts per key, forgotten all at once every `ms`. */
class Counter {
  private n = new Map<string, number>();
  constructor(ms: number) {
    setInterval(() => this.n.clear(), ms).unref();
  }
  add(key: string) {
    const v = (this.n.get(key) ?? 0) + 1;
    this.n.set(key, v);
    return v;
  }
}

export class Gate {
  private readonly rounds = new Map<string, Round>();
  /** rounds being made right now: they already take their place */
  private readonly making = new Map<symbol, { address: string; by: string; bots: string[]; perps: boolean }>();
  private readonly minute = new Counter(60_000);
  private readonly hour = new Counter(3_600_000);
  private readonly sockets = new Map<string, number>();
  private open = 0;
  /** apps on their way in */
  private arriving = 0;
  /** draws already counted for the address that asked first */
  private readonly draws = new Set<string>();
  private status: { at: number; body: Promise<SequencerStatus> } | null = null;
  private tape: { at: number; body: Promise<object | null> } | null = null;
  /** rounds since the start */
  made = 0;
  readonly since = Date.now();
  /** no new rounds: the server is about to start anew */
  draining = false;
  /** a secure machine only: it answers, Stellar knows its key and its bots are there (machine.ts). New players are sent to it. */
  here = false;
  private readonly server = createServer((q, a) => void this.at(q).answer(q, a));
  private readonly to: URL;
  private readonly name: string;

  constructor(private readonly o: GateOptions) {
    this.to = new URL(o.url);
    this.name = this.to.protocol === "https:" ? "The secure machine" : "The practice server";
    setInterval(() => void this.refresh(), 1500).unref();
    this.server.on("upgrade", (q: IncomingMessage, s: Socket, head: Buffer) => this.at(q).upgrade(q, s, head));
    this.server.headersTimeout = 10_000;
    this.server.requestTimeout = 15_000;
    // longer than the proxy in front keeps its connections, so that it never picks one we are closing
    this.server.keepAliveTimeout = 120_000;
    this.server.maxConnections = 600;
  }

  /** Which of the two gates a question is for. */
  private at(q: IncomingMessage): Gate {
    if (!this.o.machine || !q.url?.startsWith(`${MACHINE}/`)) return this;
    q.url = q.url.slice(MACHINE.length);
    return this.o.machine;
  }

  listen(port: number, host: string) {
    return new Promise<void>((ok, no) => this.server.once("error", no).listen(port, host, ok));
  }
  close() {
    this.server.close();
    this.server.closeAllConnections();
  }

  /** What the bots look through for their name. */
  markets = (): MarketState[] => [...this.rounds.values()].flatMap((r) => (r.state && this.live(r) ? [r.state] : []));
  /** The apps' sessions that are on, for the bots to find their name in. */
  sessions = (): AppSession[] => [...this.rounds.values()].flatMap((r) => (r.session && this.live(r) ? [r.session] : []));
  get playing() {
    return [...this.rounds.values()].filter((r) => this.live(r)).length + this.making.size;
  }

  private live(r: Round) {
    if (r.path.startsWith("/apps")) {
      if (!r.session || ["seats", "opening"].includes(r.session.phase)) return Date.now() - r.madeAt < SEAT_MS;
      return !["signed", "failed"].includes(r.session.phase);
    }
    if (!r.state?.sessionId) return Date.now() - r.madeAt < OPEN_MS;
    return !["settlement-signed", "closed", "halted"].includes(r.state.phase) && Date.now() < this.over(r);
  }
  /** A market is forgotten then. On encrypted accounts its trading may go on for longer than a whole round does elsewhere. */
  private over(r: Round) {
    return r.state?.tradingEndsAt ? r.state.tradingEndsAt * 1000 + PAID_MS : r.madeAt + OVER_MS;
  }
  /** Seconds until the first of these rounds is over, at the latest. */
  private freeIn(rounds: Round[]) {
    const ends = rounds.map((r) => (r.state?.tradingEndsAt ? r.state.tradingEndsAt + 10 : r.session?.endsAt ? r.session.endsAt + 45 : (r.madeAt + (r.path.startsWith("/apps") ? SEAT_MS : OPEN_MS)) / 1000));
    const t = Date.now() / 1000;
    return Math.max(5, Math.ceil(Math.min(...ends, t + 60 * 15) - t));
  }

  /** Why no round of private perps can start now. `me`: a round of theirs that never got onto Stellar takes no place from them. */
  private busyPerps(s: SequencerStatus, me?: string): Busy | null {
    const busy = this.busy() ?? this.o.wait?.();
    if (busy || !this.o.limits || !s.accounts?.scheme.startsWith("TFHE")) return busy ?? null;
    const on = [...this.rounds.values()].filter((r) => r.path.startsWith("/markets") && this.live(r) && (r.by !== me || r.state?.sessionId));
    if (!on.length && ![...this.making.values()].some((m) => m.perps)) return null;
    // the match that runs when trading ends is finished first, and may have begun a moment before
    const last = 30 + (1.5 * (s.accounts.matchMs ?? 0)) / 1000;
    const ends = on.map((r) => (r.state?.tradingEndsAt ? r.state.tradingEndsAt + last : (r.madeAt + OPEN_MS) / 1000 + r.timeoutSecs));
    return { why: "Somebody is playing.", freeIn: on.length ? Math.max(5, Math.ceil(Math.min(...ends) - Date.now() / 1000)) : 60 };
  }

  private async refresh() {
    for (const [id, r] of this.rounds) {
      if (Date.now() > (r.session?.endsAt ? r.session.endsAt * 1000 + 300_000 : this.over(r))) this.rounds.delete(id);
      else if (this.live(r)) await this.look(r).catch(() => undefined);
    }
  }
  private async look(r: Round) {
    const { status, body } = await this.ask("GET", r.path);
    if (status === 404) this.rounds.delete(r.path.split("/").at(-1)!); // it was started anew, and has forgotten this one
    if (status !== 200) return;
    if (r.path.startsWith("/apps")) {
      const session = body as AppSession;
      if (session.phase === "signed") this.o.remember?.(session);
      r.session = session;
    } else r.state = body as MarketState;
  }

  /** Asks the sequencer. */
  private ask(method: string, path: string, body?: string | Buffer, to = this.to, name = this.name, timeout = 15_000): Promise<{ status: number; body: unknown }> {
    return new Promise((ok, no) => {
      const q = (to.protocol === "https:" ? requestTls : request)(new URL(path, to), { method, timeout, headers: body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {} }, (a) => {
        const parts: Buffer[] = [];
        a.on("data", (b: Buffer) => parts.push(b));
        a.on("error", no);
        a.on("end", () => {
          try {
            ok({ status: a.statusCode!, body: JSON.parse(Buffer.concat(parts).toString() || "{}") });
          } catch {
            // axum answers a body it cannot read in plain text
            ok({ status: a.statusCode!, body: { error: Buffer.concat(parts).toString().slice(0, 200) } });
          }
        });
      });
      q.on("timeout", () => q.destroy(new Error("timeout")));
      q.on("error", () => no(new Refusal(503, `${name} does not answer. Try again in a minute.`)));
      q.end(body);
    });
  }

  private readStatus(): Promise<SequencerStatus> {
    if (this.status && Date.now() - this.status.at < 5000) return this.status.body;
    const body = this.ask("GET", "/status").then((r) => r.body as SequencerStatus);
    this.status = { at: Date.now(), body };
    body.catch(() => (this.status = null));
    return body;
  }

  /** Why no new round can start now. */
  private busy(bots = true): Busy | null {
    if (this.draining) return { why: `${this.name} starts again soon.`, freeIn: this.playing ? this.freeIn([...this.rounds.values()].filter((r) => this.live(r))) + 30 : 30 };
    if (this.o.limits && this.playing >= this.o.limits.seats) return { why: bots ? "All bots are busy." : "Every place is taken.", freeIn: this.freeIn([...this.rounds.values()].filter((r) => this.live(r))) };
    return null;
  }

  // ------------------------------------------------------------ who asks

  /** The address as our proxy saw it (the last hop it added), or the connection's own. An IPv6 home has a /64. */
  private from(q: IncomingMessage): string {
    const seen = this.o.limits ? String(q.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim() : "";
    const ip = (seen || q.socket.remoteAddress || "?").replace(/^::ffff:/, "");
    return isIPv6(ip) ? ip.split(":").slice(0, 4).join(":") : ip;
  }
  /** The trader who signed this very question, and what it sends, within the last minutes. */
  private who(q: IncomingMessage, path: string, said?: string): string {
    const h = (name: string) => String(q.headers[`x-lathra-${name}`] ?? "");
    const [trader, time, signature] = [h("trader"), Number(h("time")), h("signature")];
    const no = (why: string) => new Refusal(401, why, { now: now() });
    if (!trader) throw no("Only for the trader it belongs to: sign with your key.");
    if (!(Math.abs(time - now()) <= CLOCK_SECS)) throw no("This signature is too old. Check your computer's clock.");
    const fits = (asked: string) => {
      try {
        const [key, sig] = [Keypair.fromPublicKey(trader), Buffer.from(signature, "hex")];
        // a throwaway key signs the words, a wallet their SEP-53 hash
        return key.verify(Buffer.from(asked), sig) || key.verify(hash(Buffer.from(`Stellar Signed Message:\n${asked}`)), sig);
      } catch {
        return false; // not a key, or not a signature
      }
    };
    if (fits(askMessage(q.method!, path, time, said))) return trader;
    if (!fits(askMessage(q.method!, path, time))) throw no("This signature does not fit the address and what was sent.");
    if (this.o.old) return trader;
    throw no("Reload the page, or take @lathra/sdk 0.3: your signature has to cover what you send.");
  }

  // ------------------------------------------------------------ answers

  private async answer(q: IncomingMessage, a: ServerResponse) {
    const origin = q.headers.origin;
    const known = origin === undefined || forEverybody(q.url ?? "/") || this.o.origin(origin);
    const send = (status: number, body: unknown) => {
      if (a.headersSent) return;
      a.writeHead(status, {
        "content-type": "application/json", "cache-control": "no-store", vary: "Origin", "x-content-type-options": "nosniff",
        ...(origin && known ? { "access-control-allow-origin": origin } : {}),
      });
      a.end(JSON.stringify(body));
    };
    try {
      if (!known) throw new Refusal(403, "This server only answers Lathra's own page.");
      if (q.method === "OPTIONS") {
        a.writeHead(204, {
          vary: "Origin", "access-control-allow-origin": origin ?? "null", "access-control-allow-methods": "GET, POST", "access-control-max-age": "7200",
          "access-control-allow-headers": "content-type, x-lathra-trader, x-lathra-time, x-lathra-signature",
        });
        return void a.end();
      }
      const path = (q.url ?? "/").split("?")[0];
      if (path === "/health") return send(200, await this.health());
      const ip = this.from(q);
      const { limits } = this.o;
      if (limits && this.minute.add("") > limits.asks) throw new Refusal(503, `${this.name} is busy. Try again in a minute.`);
      if (limits && this.minute.add(ip) > limits.asksPerAddress) throw new Refusal(429, "Too many questions from your network. Try again in a minute.");
      const { status, body } = await this.route(q, path, ip);
      send(status, body);
    } catch (e) {
      if (e instanceof Refusal) return send(e.status, { error: e.message, ...e.more });
      console.error(`gate: ${(e as Error).message}`);
      send(500, { error: `${this.name} made a mistake. Try again.` });
    }
  }

  /**
   * Says what is wrong, and always answers: a proxy takes a server with a failing health check off the net, and then nobody
   * could read what is wrong. Asks the sequencer every time, because while nobody plays, nothing else does.
   */
  async health() {
    const s = await Promise.race([this.readStatus(), new Promise<null>((r) => setTimeout(r, 3000, null).unref())]).catch(() => null);
    const { bots } = this.o;
    const why = !s ? "The sequencer does not answer."
      : !s.ready ? `The sequencer takes no rounds: ${s.reason}`
      : bots.length && bots.every((b) => b.trouble) ? "No bot can pay into a round: Stellar's testnet refuses their deposits."
      : null;
    const wait = this.o.wait?.();
    return { ok: !why, why, ...(this.o.wait && { waits: wait?.why ?? null }), matchMs: s?.accounts?.matchMs ?? undefined, sequencer: !!s?.ready, commit: this.o.commit, since: new Date(this.since).toISOString(), playing: this.playing + (this.o.machine?.playing ?? 0), machine: this.o.machine?.here, seats: this.o.limits?.seats, rounds: this.made, sockets: this.open, bots: bots.length, draining: this.draining };
  }

  private async route(q: IncomingMessage, path: string, ip: string): Promise<{ status: number; body: unknown }> {
    const what = `${q.method} ${path}`;
    if (what === "GET /status") {
      const s = await this.readStatus();
      const houses = this.o.bots.map((b) => b.address);
      const accounts = s.accounts && { ...s.accounts, busy: this.busyPerps(s) };
      return { status: 200, body: { ...s, accounts, house: houses[0] ?? null, houses, busy: this.busy(), commit: this.o.commit, machine: this.o.machine?.here ? MACHINE : null, encrypted: this.o.encrypted ?? null, recording: (await this.recorded()) ? RECORDING : null } };
    }
    if (what === `GET ${RECORDING}`) {
      const r = await this.recorded();
      if (!r) throw new Refusal(404, "No round is recorded yet.");
      return { status: 200, body: r };
    }
    if (/^(GET \/accounts\/G[A-Z2-7]{55}|POST \/accounts\/G[A-Z2-7]{55}(\/pay)?)$/.test(what)) {
      // each asks Stellar, or takes the processor for a moment
      if (this.o.limits && this.minute.add(`${ip} reads`) > this.o.limits.readsPerAddress) throw new Refusal(429, "Too many questions from your network. Try again in a minute.");
      if (!(await this.readStatus()).accounts?.payouts) throw new Refusal(404, "This server keeps no encrypted accounts.");
      return this.ask(q.method!, path, q.method === "POST" ? await text(q) : undefined);
    }
    const fhe = /^(?:GET \/fhe(?:\/key)?|POST \/fhe\/(inputs|run|open))$/.exec(what);
    if (fhe) return this.step(q, path, ip, fhe[1]);
    if (this.o.perpsOnly && /^\/(apps|sessions|vrf)(\/|$)/.test(path)) throw new Refusal(404, "This server has private perps only.");
    if (what === "GET /attestation" || what === "GET /apps") return this.ask("GET", path);
    if (what === "POST /apps") return this.takeApp(q, ip);
    if (what === "GET /vrf") return this.prove("GET", path);
    const draw = /^POST \/vrf\/([0-9a-f]{64})$/.exec(what)?.[1];
    if (draw) return this.number(path, ip, draw);
    if (what === "POST /markets") {
      const said = await text(q);
      return this.make(this.who(q, path, said), ip, said);
    }
    if (what === "GET /practice/markets") {
      const me = this.who(q, path);
      return { status: 200, body: { markets: [...this.rounds.values()].filter((r) => r.by === me && r.state).map((r) => r.state) } };
    }
    if (/^GET (\/apps\/[a-z0-9-]{1,40}(@[0-9a-f]{64})?)?\/sessions\/[0-9a-f]{16}$/.test(what)) return this.ask("GET", path);
    const app = /^POST \/apps\/([a-z0-9-]{1,40}(?:@[0-9a-f]{64})?)\/sessions(?:\/([0-9a-f]{16})\/(seat|terms|settlement))?$/.exec(what);
    if (app) return this.session(q, path, ip, app[1], app[2], app[3]);
    let m = /^GET \/practice\/operator\/([0-9a-f]{16})$/.exec(what);
    if (m) return this.window(m[1], this.who(q, path));
    if (/^GET \/markets\/[0-9a-f]{16}$/.test(what)) return this.ask("GET", path);
    m = /^POST \/markets\/([0-9a-f]{16})\/(session|settlement)$/.exec(what);
    if (m) {
      const r = this.rounds.get(m[1]);
      if (!r) throw new Refusal(404, "unknown market");
      if (this.o.limits && this.minute.add(`${ip} reads`) > this.o.limits.readsPerAddress) throw new Refusal(429, "Too many questions from your network. Try again in a minute.");
      if (m[2] === "session" && !this.live(r)) throw new Refusal(410, "Opening took too long. Start a new round.");
      const done = await this.ask("POST", path, m[2] === "session" ? await text(q) : undefined);
      await this.look(r).catch(() => undefined);
      return done;
    }
    throw new Refusal(404, "There is nothing here.");
  }

  /**
   * Numbers that somebody encrypted (packages/sdk/src/fhe.ts, docs/FHE.md), on their way to the engine and back. What comes by here is
   * sealed to the engine, or to whoever asked. This gate has no key: it looks at how long it is and how often somebody asks.
   */
  private async step(q: IncomingMessage, path: string, ip: string, what?: string) {
    const { limits } = this.o;
    if (!(await this.readStatus()).accounts?.payouts) throw new Refusal(404, "This server does not calculate on encrypted numbers.");
    if (!what) return this.ask("GET", path);
    const [kind, most] = what === "open" ? ["reads", limits?.readsPerAddress] : ["steps", limits?.stepsPerAddress];
    if (most && this.minute.add(`${ip} ${kind}`) > most) throw new Refusal(429, `That was a lot from your network: more than ${most} ${what === "open" ? "answers" : "steps"} in a minute. Try again in a minute.`, { freeIn: 60 });
    const busy = what === "open" ? null : this.draining ? { why: `${this.name} starts again soon.`, freeIn: 60 } : this.o.wait?.();
    if (busy) throw new Refusal(503, `${busy.why} Try again ${inWords(busy.freeIn)}.`, { freeIn: busy.freeIn });
    return this.ask("POST", path, await bytes(q, what === "inputs" ? LARGEST_INPUT : 4096, "That is too long."), this.to, this.name, STEP_MS);
  }

  /** The number of a draw (docs/VRF.md). Whoever asks says who they are on Stellar, in the draw. Asking again for the same one is free. */
  private async number(path: string, ip: string, id: string) {
    const { limits } = this.o;
    if (limits && !this.draws.has(id)) {
      if (this.hour.add(`${ip} draws`) > limits.drawsPerHour) throw new Refusal(429, `Your network has asked for ${limits.drawsPerHour} random numbers in an hour. No more are proved for it until the hour is over.`, { freeIn: 3600 });
      if (this.draws.size >= 10_000) this.draws.clear();
      this.draws.add(id);
    }
    return this.prove("POST", path);
  }

  /** A question about random numbers, to the server that has the key for them. */
  private prove(method: string, path: string) {
    const { prover } = this.o;
    return prover ? this.ask(method, path, undefined, new URL(prover), "Lathra's public server, which proves the random numbers,") : this.ask(method, path);
  }

  /** The round we recorded, read again now and then: another container may have written it. */
  private recorded(): Promise<object | null> {
    if (!this.o.recording) return Promise.resolve(null);
    if (this.tape && Date.now() - this.tape.at < 10_000) return this.tape.body;
    const body = readFile(this.o.recording, "utf8").then((t) => JSON.parse(t) as object).catch(() => null);
    this.tape = { at: Date.now(), body };
    return body;
  }

  /** Hands the sequencer an app somebody made. */
  private async takeApp(q: IncomingMessage, ip: string) {
    const { limits } = this.o;
    if (limits && this.hour.add(`${ip} apps`) > limits.appsPerHour) throw new Refusal(429, "That was a lot of apps from your network. Try again in an hour.", { freeIn: 3600 });
    if (limits && this.arriving >= limits.appsAtOnce) throw new Refusal(503, "Others are handing in apps right now. Try again in a few seconds.", { freeIn: 5 });
    this.arriving++;
    try {
      return await this.ask("POST", "/apps", await bytes(q, LARGEST_APP, `An app has ${LARGEST_APP / 1024} KB at most.`));
    } finally {
      this.arriving--;
    }
  }

  private async make(me: string, ip: string, text: string) {
    let traders: string[], stake: bigint;
    try {
      const b = JSON.parse(text) as { traders: string[]; stake: string };
      [traders, stake] = [b.traders.map(String), BigInt(b.stake)];
    } catch {
      throw new Refusal(400, "a market needs `traders` and `stake`");
    }
    if (traders[0] !== me) throw new Refusal(403, "Only the first trader can open a round.");
    const { limits, bots } = this.o;
    if (limits && traders.length !== 2) throw new Refusal(400, "A round here has two traders.");
    if (limits && stake > limits.stake) throw new Refusal(400, `A round here takes ${limits.stake / 10_000_000n} USDC from each trader at most.`);
    this.room(me, ip, true, this.busyPerps(await this.readStatus(), me));
    // "the bot" means whichever has the least to do
    const bot = traders.some((t) => bots.some((b) => b.address === t)) ? this.free(1) : [];
    traders = traders.map((t) => (bots.some((b) => b.address === t) ? bot[0] : t));
    return this.start(me, ip, bot, "/markets", { traders, stake: String(stake) }, (r) => `/markets/${(r as NewMarket).marketId}`);
  }

  /** The least busy bots, all different. */
  private free(n: number): string[] {
    const { bots } = this.o;
    if (!n) return [];
    const has = (b: Bot) => [...this.making.values(), ...[...this.rounds.values()].filter((r) => this.live(r))].filter((r) => r.bots.includes(b.address)).length;
    const well = bots.filter((b) => !b.trouble);
    if (bots.length < n) throw new Refusal(400, bots.length ? `This server has ${bots.length} ${bots.length === 1 ? "bot" : "bots"}.` : "This server has no bots.");
    if (well.length < n) throw new Refusal(503, "The bots have trouble with Stellar's testnet. Try again in 3 minutes.", { freeIn: 180 });
    return well.map((b) => ({ b, has: has(b) })).sort((x, y) => x.has - y.has).slice(0, n).map((x) => x.b.address);
  }

  /** Is there room for one more round of this player, from this address? */
  private room(me: string, ip: string, bots = true, busy = this.busy(bots)) {
    const { limits } = this.o;
    if (busy) throw new Refusal(503, `${busy.why} Try again ${inWords(busy.freeIn)}.`, { freeIn: busy.freeIn });
    if (!limits) return;
    const opened = (r: Round) => !!r.state?.sessionId || (!!r.session && !["seats", "opening"].includes(r.session.phase));
    const taken = [...this.rounds.values()].filter((r) => this.live(r) && opened(r));
    const full = (mine: Round[], making: number, most: number, whose: string) => {
      if (mine.length + making < most) return;
      const freeIn = mine.length ? this.freeIn(mine) : 60;
      throw new Refusal(429, `${whose} already has ${most} open rounds. Try again ${inWords(freeIn)}.`, { freeIn });
    };
    // a round this trader never opened on Stellar does not count, and gives its place back below
    const making = [...this.making.values()];
    full(taken.filter((r) => r.by === me), making.filter((r) => r.by === me).length, limits.perTrader, "Your wallet");
    full([...this.rounds.values()].filter((r) => this.live(r) && r.address === ip && (r.by !== me || opened(r))), making.filter((r) => r.address === ip).length, limits.perAddress, "Your network");
    if (this.hour.add(ip) > limits.opensPerHour) throw new Refusal(429, "That was a lot of rounds from your network. Try again in an hour.", { freeIn: 3600 });
  }

  /** Has the sequencer make a round, and remembers it. */
  private async start(me: string, ip: string, bots: string[], path: string, body: object, where: (answer: unknown) => string) {
    const place = Symbol();
    this.making.set(place, { address: ip, by: me, bots, perps: path === "/markets" });
    try {
      let r = await this.ask("POST", path, JSON.stringify(body));
      if (r.status === 404 && (await this.bring(path))) r = await this.ask("POST", path, JSON.stringify(body));
      if (r.status === 200) {
        for (const [id, x] of this.rounds) if (x.by === me && (x.session ? ["seats", "opening"].includes(x.session.phase) : !x.state?.sessionId)) this.rounds.delete(id);
        const round: Round = { by: me, address: ip, bots, madeAt: Date.now(), path: where(r.body), timeoutSecs: (r.body as { timeoutSecs?: number }).timeoutSecs ?? 0, state: null, session: null };
        this.making.delete(place); // from here on it counts as a round, not twice
        this.rounds.set(round.path.split("/").at(-1)!, round);
        this.made++;
        await this.look(round).catch(() => undefined);
      }
      return r;
    } finally {
      this.making.delete(place);
    }
  }

  /** A secure machine forgets the apps it was handed whenever it starts. The server beside it has them, so it hands this one over. */
  private async bring(path: string) {
    const code = /@([0-9a-f]{64})\//.exec(path)?.[1];
    const wasm = code && this.o.apps && (await readFile(`${this.o.apps}/${code}.wasm`).catch(() => null));
    return !!wasm && (await this.ask("POST", "/apps", wasm)).status === 200;
  }

  /** What an app's players ask for (docs/SDK.md). Whoever asks has signed. */
  private async session(q: IncomingMessage, path: string, ip: string, app: string, id?: string, what?: string) {
    const said = await text(q);
    const me = this.who(q, path, said);
    if (id) {
      const r = this.rounds.get(id);
      if (!r) throw new Refusal(404, "unknown session");
      // asking picks the drand number, and starts the clock of who opens it
      if (what === "terms" && r.by !== me) throw new Refusal(403, "Only whoever opens this session asks for its terms.");
      if (this.o.limits && this.minute.add(`${ip} reads`) > this.o.limits.readsPerAddress) throw new Refusal(429, "Too many questions from your network. Try again in a minute.");
      const done = await this.ask("POST", path, JSON.stringify(what === "seat" ? { player: me } : {}));
      await this.look(r).catch(() => undefined);
      return done;
    }
    let ask: { opener: string; players: string[]; stake: string; token: string; seconds?: number };
    try {
      ask = JSON.parse(said);
      if (!Array.isArray(ask.players) || ask.players.length > 6) throw 0;
    } catch {
      throw new Refusal(400, "a session needs `players`, 2 to 6 of them");
    }
    if (ask.opener !== me) throw new Refusal(403, "Only you can open a session in your name.");
    const wanted = ask.players.filter((p) => p === "bot").length;
    // by its address neither: an app of somebody's own could take its stake every time
    if ((wanted || ask.players.some((p) => this.o.bots.some((b) => b.address === p))) && !plays(app)) throw new Refusal(400, `The bots here don't know how to play ${app}.`);
    const { limits } = this.o;
    if (limits) {
      const { nativeToken, usdcToken } = this.o.net ?? TESTNET;
      if (![nativeToken, usdcToken].includes(ask.token)) throw new Refusal(400, "This server takes XLM and USDC only.");
      if (!(Number(ask.stake) <= Number(limits.stake / 10_000_000n))) throw new Refusal(400, `This server takes ${limits.stake / 10_000_000n} from each player at most.`);
      if ((ask.seconds ?? 300) > 900) throw new Refusal(400, "A session here lasts 15 minutes at most.");
    }
    this.room(me, ip, wanted > 0);
    const bots = this.free(wanted);
    const left = [...bots];
    const players = ask.players.map((p) => (p === "bot" ? left.shift()! : p));
    return this.start(me, ip, bots, path, { ...ask, players }, (r) => `/apps/${app}/sessions/${(r as AppSession).id}`);
  }

  private async window(id: string, me: string) {
    const r = await this.ask("GET", `/practice/operator/${id}`);
    if (r.status !== 200) return r;
    const v = r.body as OperatorView;
    if (!v.traders.includes(me)) throw new Refusal(403, "Only for the traders of this round.");
    return { status: 200, body: cover(v, [me, ...this.o.bots.map((b) => b.address)]) };
  }

  // ------------------------------------------------------------ a market's socket

  /** Hands the socket through as it is: the sequencer checks who it belongs to, and the orders in it are sealed. */
  private upgrade(q: IncomingMessage, client: Socket, head: Buffer) {
    client.on("error", () => client.destroy());
    const refuse = (status: string) => void client.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    const ip = this.from(q);
    const { limits, origin } = this.o;
    const mine = this.sockets.get(ip) ?? 0;
    const url = q.url ?? "";
    if (!/^\/(markets|apps\/[a-z0-9-]{1,40}(@[0-9a-f]{64})?\/sessions)\/[0-9a-f]{16}\/ws$/.test(url)) return refuse("404 Not Found");
    if (q.headers.origin !== undefined && !forEverybody(url) && !origin(q.headers.origin)) return refuse("403 Forbidden");
    if (limits && (mine >= limits.socketsPerAddress || this.open >= limits.sockets)) return refuse("429 Too Many Requests");
    this.open++;
    this.sockets.set(ip, mine + 1);
    client.once("close", () => {
      this.open--;
      const left = this.sockets.get(ip)! - 1;
      if (left) this.sockets.set(ip, left);
      else this.sockets.delete(ip);
    });
    const { protocol, hostname, host, port } = this.to;
    const ready = () => {
      const lines = [`${q.method} ${q.url} HTTP/1.1`, `host: ${host}`];
      // who the player is stays here: the machine needs a signature, not an address
      for (let i = 0; i < q.rawHeaders.length; i += 2) if (!/^(host|cookie|x-(forwarded|real)-.*)$/i.test(q.rawHeaders[i])) lines.push(`${q.rawHeaders[i]}: ${q.rawHeaders[i + 1]}`);
      up.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length) up.write(head);
      up.pipe(client);
      client.pipe(up);
    };
    const up = protocol === "https:" ? connectTls({ host: hostname, port: Number(port) || 443, servername: hostname, ALPNProtocols: ["http/1.1"] }, ready) : connect(Number(port), hostname, ready);
    const end = () => (up.destroy(), client.destroy());
    if (limits) {
      let left = BURST, at = Date.now();
      client.on("data", (b: Buffer) => {
        left = Math.min(BURST, left + ((Date.now() - at) / 1000) * PER_SEC) - b.length;
        at = Date.now();
        if (left < 0) end();
      });
    }
    for (const s of [up, client]) {
      s.setTimeout(300_000, end);
      s.once("close", end);
    }
    up.on("error", end);
  }
}

/** What the operator can read, for somebody who may read these traders only: everybody else's orders and account stay covered. */
export const cover = (v: OperatorView, mayRead: string[]): OperatorView => {
  const open = v.traders.map((t) => mayRead.includes(t));
  return {
    ...v,
    orders: v.orders.slice(-SHOWN).map((o) => (open[o.trader] ? o : { ...o, terms: null })),
    accounts: v.accounts.map((x, i) => (open[i] ? x : null)),
  };
};

/** A request's body. */
async function bytes(q: IncomingMessage, most: number, tooLong: string): Promise<Buffer> {
  // said before it is sent, so that the answer still arrives
  if (Number(q.headers["content-length"]) > most) throw new Refusal(413, tooLong);
  const parts: Buffer[] = [];
  let n = 0;
  for await (const b of q as AsyncIterable<Buffer>) {
    if ((n += b.length) > most) throw new Refusal(413, tooLong);
    parts.push(b);
  }
  return Buffer.concat(parts);
}
const text = async (q: IncomingMessage) => (await bytes(q, 4096, "That is too long.")).toString();
