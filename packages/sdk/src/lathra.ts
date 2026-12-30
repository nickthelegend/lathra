/**
 * Private sessions for any Stellar app, in five calls: `open`, `deposit`, `send`, `on`, `settle` (docs/SDK.md).
 *
 * Everything here stands on the parts below it: the contract (hub.ts), the beacon, sealing (seal.ts), both signatures (pq.ts).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { Keypair } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { holdAsked, holdAuction, holdOnStellar, holdRound, holdSame, reserveOf, type Told } from "./agreed.js";
import { fromStroops, toStroops } from "./amount.js";
import { appAddress, logRoot, seedCommitment } from "./apps.js";
import { BeaconContract } from "./beacon-chain.js";
import { friendbot, keypairSigner, type Signer } from "./chain.js";
import { settleDigest } from "./digest.js";
import { LathraError } from "./errors.js";
import { SentError } from "./fee-bump.js";
import { SessionHub, newSalt, type Enclave, type PracticeRegistration, type Session as OnStellar, type SettleArgs } from "./hub.js";
import { SealedLine } from "./line.js";
import { checkMachine } from "./machine.js";
import { TESTNET, practiceNet, usualServer, type LathraNetwork } from "./networks.js";
import { verifyHybrid } from "./pq.js";
import { FALSE_END, ProvenAuction, commitBid, payoutsOf, proofSession, secretBid, type AuctionOnStellar, type End, type SecretBid } from "./proven.js";
import { roundTxs, type RoundTx } from "./round-txs.js";
import { seal, sealedHash, type Sealed } from "./seal.js";
import { askMessage, authMessage, type SequencerAttestation, type SequencerStatus } from "./sequencer.js";
import { balances, buyTestUsdc } from "./usdc.js";
import { Vrf, newSeed, numberIn, type Making, type RandomNumber, type RandomOptions } from "./vrf.js";

/** The two functions of Freighter (`@stellar/freighter-api`) or Stellar Wallets Kit as they are (SEP-43), and whose they are. */
export interface Wallet {
  address: string;
  signTransaction(xdr: string, o: { networkPassphrase: string; address: string }): Promise<{ signedTxXdr: string } & Said>;
  /** SEP-53. The signature is hex, base64 or bytes, by itself or as `signedMessage`. */
  signMessage(message: string, o: { networkPassphrase: string; address: string }): Promise<string | Uint8Array | ({ signedMessage: string | Uint8Array | null } & Said)>;
}
/** Freighter says no inside its answer, others throw. */
interface Said {
  signerAddress?: string;
  error?: unknown;
}
export type Phase = "seats" | "opening" | "deposits" | "running" | "drawing" | "signed" | "failed";
export interface Player {
  /** null: a free seat */
  address: string | null;
  you: boolean;
  /** one of the server's own accounts: say so on your page */
  bot: boolean;
  paid: boolean;
  /** has nothing more to send */
  done: boolean;
}
export interface Terms {
  /** 2 to 6 seats: addresses, "bot" or "free". You are one of them. */
  players: string[];
  /** each player's, in whole tokens */
  stake: string | number;
  /** "XLM" (default), "USDC", or a token contract */
  token?: string;
  /** for the app. Public. */
  params?: Record<string, unknown>;
  /** from the opening on Stellar to the last message, 30 to 3600. Default 300 */
  seconds?: number;
  /** for an auction, whose end is proven wherever the network has the contract for it. `false`: a signed result, as for every other app */
  proven?: false;
}
export interface Result {
  /** by seat, in whole tokens; they add up to the pot */
  payouts: string[];
  /** sha256(seed || drand's number) */
  randomness: string;
  /** the machine's secret; its hash was on Stellar before drand's number existed */
  seed: string;
  drand: string;
  drandRound: number;
  /** the hash of every message the app took, in order */
  log: string[];
  /** what goes on Stellar: the log, hashed into one */
  stateRoot: string;
  digest: string;
  signature: string;
  pqSignature: string;
}
/** How an auction ended whose contract asks for a proof, and that contract has said yes to it. Anybody can ask it again: `ProvenAuction.check`. */
export interface Proven {
  contract: string;
  /** a seat, or 0: not sold */
  winner: number;
  /** in whole tokens */
  price: string;
  /** by seat, in whole tokens */
  payouts: string[];
  /** 256 bytes, hex. null: it was paid while the server was away from us, and the transaction could not be read either */
  proof: string | null;
  /** how long the server took to make it, in milliseconds, by its own clock. null: it did not say */
  ms: number | null;
}
/** As it comes from the server. */
interface Signed extends Result {
  sessionId: string;
  nonce: number;
  deadline: number;
  mark: { price: string; timestamp: number };
  enclaveKey: string;
}
export interface State {
  id: string;
  /** `name@code` when somebody handed it in: look at it before you put in a stake */
  app: string;
  params: Record<string, unknown>;
  phase: Phase;
  /** why, when `failed` */
  error: string | null;
  /** the seat that opened it */
  opener: number;
  players: Player[];
  stake: string;
  token: string;
  /** last moment for messages, unix seconds; known once it is open on Stellar */
  endsAt: number | null;
  /** when drand publishes this session's number, unix seconds */
  randomAt: number | null;
  /** the contract that pays only on a proof, when this is such an auction */
  proven: string | null;
}
type Status = SequencerStatus & { apps?: string[] };
interface Raw extends Omit<State, "players" | "proven">, Told {
  proven?: { contract: string; end: { winner: number; price: string; proof: string; ms?: number } | null } | null;
  players: (string | null)[];
  deposited: boolean[];
  done: boolean[];
  result: Signed | null;
}
export interface Tx {
  what: "key" | "opened" | "deposit" | "random" | "settled" | "refunded";
  txHash: string;
}
/** `txHash`: your deposit. `txs`: everything this call sent. */
export interface Paid {
  txHash: string;
  txs: Tx[];
  /** in a proven auction: the bid Stellar has your commitment to. It is an earlier one of yours if that landed first, though it had seemed to fail */
  bid?: string;
}
export interface Receipt {
  /** exactly what left this computer */
  sealed: Sealed;
  /** its name in the session's log */
  hash: string;
}
export interface Settled {
  payouts: string[];
  /** yours */
  you: string;
  txHash: string;
  txs: Tx[];
  /** the stakes went back, because the session failed */
  refunded: boolean;
  /** null: refunded, proven, or somebody else paid it out while the server was away from us */
  result: Result | null;
  /** the end of an auction that was proven, in place of `result` */
  proven: Proven | null;
  /** what the contract could not pay you, because your account couldn't take it: `claim` gets it, once it can */
  owed: string;
}
export interface Events {
  message: (message: Record<string, unknown> & { type: string }, replay: boolean) => void;
  state: (state: State) => void;
  tx: (tx: Tx) => void;
  result: (result: Result) => void;
  /** the contract accepts this end: asked there, before anything is paid */
  proof: (proof: Proven) => void;
  error: (error: Error) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now() / 1000;
const isId = (s: string) => /^[0-9a-f]{16}$/.test(s);

/** A bid that is committed to and not told yet has to live through a reload of the page: without it nobody can prove the auction's end. */
const inHere = new Map<string, SecretBid[]>();
/** The browser's own memory. Where there is none, or it is full or not allowed, a bid lives as long as this page. */
function inBrowser<T>(use: (s: Storage) => T): T | null {
  try {
    return typeof document === "undefined" ? null : use(localStorage);
  } catch {
    return null;
  }
}
/** Every bid this device made for a seat, until the session ends: which of them landed is only known from Stellar. */
function kept(who: string): SecretBid[] {
  const there = inBrowser((b) => (JSON.parse(b.getItem(`lathra-bid-${who}`) ?? "[]") as [string, string][]).map(([bid, blinding]) => ({ bid: BigInt(bid), blinding })));
  const all = [...(inHere.get(who) ?? []), ...(there ?? [])];
  return all.filter((s, i) => all.findIndex((o) => o.blinding === s.blinding) === i);
}
function keep(who: string, s: SecretBid) {
  const all = [s, ...kept(who).filter((o) => o.blinding !== s.blinding)];
  inHere.set(who, all);
  inBrowser((b) => b.setItem(`lathra-bid-${who}`, JSON.stringify(all.map((s) => [String(s.bid), s.blinding]))));
}
function forget(who: string) {
  inHere.delete(who);
  inBrowser((b) => b.removeItem(`lathra-bid-${who}`));
}

/** One player at one server. */
export class Lathra {
  /** the same server without its secure machine: a session that began there goes on there */
  private beside: (() => Promise<Lathra>) | null = null;
  /** this computer's clock, as the server sees it */
  private behind = 0;
  private funded: Promise<void> | null = null;
  private vrf: Promise<Vrf> | null = null;
  private constructor(
    readonly server: string,
    readonly net: LathraNetwork,
    readonly address: string,
    /** a secure machine: its quote, which Stellar checked, covers its keys, and this computer has just checked that too */
    readonly attested: boolean,
    /** that machine, as Stellar has it */
    readonly machine: Enclave | null,
    /** what to tell people when it is not */
    readonly warning: string | null,
    readonly bots: string[],
    readonly apps: string[],
    /** @internal */ readonly key: string,
    /** @internal */ readonly enclave: string,
    /** @internal */ readonly registration: PracticeRegistration | null,
    /** @internal */ readonly hub: SessionHub,
    /** @internal */ readonly beacon: BeaconContract,
    /** @internal */ readonly auction: ProvenAuction | null,
    /** @internal */ readonly wallet: Keypair | Wallet,
    private readonly signer: Signer,
  ) {}

  /** @internal The secure machine beside this server, while one runs and passes the check here. Otherwise the server itself. */
  static async connect(wallet: Keypair | Wallet, o: { server?: string; net?: LathraNetwork } = {}): Promise<Lathra> {
    const server = (o.server ?? usualServer()).replace(/\/$/, "");
    const s = await ask<Status>(server, "GET", "/status");
    const at = s.machine?.startsWith("/") ? await Lathra.at(wallet, server + s.machine, o.net).catch(() => null) : null;
    if (!at?.machine) return Lathra.at(wallet, server, o.net, s);
    at.beside = () => Lathra.at(wallet, server, o.net);
    return at;
  }
  private static async at(wallet: Keypair | Wallet, server: string, trusted: LathraNetwork = TESTNET, s?: Status): Promise<Lathra> {
    s ??= await ask<Status>(server, "GET", "/status");
    if (!s.ready) throw new Error(s.reason ?? "this server takes no sessions");
    if (!s.apps) throw new Error("this server is older than sessions");
    const net = [trusted, practiceNet(trusted)].find((n) => n.sessionHub === s.hub && n.passphrase === s.network);
    if (!net) throw new Error("this server names a contract that is not Lathra's: pass its network as `net` if you trust it");
    const address = "address" in wallet ? wallet.address : wallet.publicKey();
    const signer: Signer = "address" in wallet
      ? { publicKey: address, signTransaction: async (xdr) => ({ signedTxXdr: (await byWallet(address, () => wallet.signTransaction(xdr, { networkPassphrase: net.passphrase, address }))).signedTxXdr }) }
      : keypairSigner(wallet, net.passphrase, () => undefined);
    const [hub, beacon, auction] = await Promise.all([SessionHub.connect(net, signer), BeaconContract.connect(net, signer), net.provenAuction ? ProvenAuction.connect(net, signer) : null]);
    // a rehearsal of a secure machine passes the same check, on its own contract, and is never called attested
    // the player's account may not exist yet, so the check reads as the network's own reader
    const machine = s.venue === "practice" ? null : await checkMachine(await SessionHub.connect(net), s, await ask<SequencerAttestation>(server, "GET", "/attestation"));
    const attested = s.venue === "attested";
    return new Lathra(server, net, address, attested, machine, attested ? null : (s.warning ?? "Not attested: whoever runs this server can read what you send."), s.houses ?? [], s.apps, s.orderKey!, s.enclaveKey!, s.registration ?? null, hub, beacon, auction, wallet, signer);
  }

  /**
   * A new session of `app`, or, with an id, a seat in one that exists. Sends nothing to Stellar. A new one has your terms, or this throws.
   * In somebody else's, `state` has the terms: show them before you call `deposit`, which pays into no other. If your page has
   * shown a stake or anything else already, name it here (`open(id, { stake: 20 })`): a session with another one is refused.
   */
  async open(app: string, terms: Terms): Promise<Session>;
  async open(id: string, shown?: Pick<Partial<Terms>, "stake" | "token" | "params">): Promise<Session>;
  async open(app: string, terms?: Partial<Terms>): Promise<Session> {
    const name = terms?.token ?? "XLM";
    const token = name === "XLM" ? this.net.nativeToken : name === "USDC" ? this.net.usdcToken : name;
    if (terms?.players) {
      const asked = { opener: this.address, salt: newSalt(), players: terms.players, stake: fromStroops(toStroops(terms.stake!)), token, params: terms.params ?? {}, seconds: terms.seconds ?? 300 };
      // a server that would only sign the end of an auction gets no session, unless the caller wants just that
      const proven = app === "auction" && terms.proven !== false ? this.net.provenAuction : undefined;
      const raw = await this.ask<Raw>("POST", `/apps/${app}/sessions`, { ...asked, ...(proven && { proven: true }) });
      holdAsked(raw, { app, ...asked, proven }, this.bots);
      return Session.start(this, raw);
    }
    if (!isId(app)) throw new Error("open needs an app's name and its terms, or the id of a session: 16 hex characters");
    let raw: Raw;
    try {
      raw = await this.ask<Raw>("GET", `/sessions/${app}`);
    } catch (e) {
      if (!this.beside || (e as ServerError).status !== 404) throw e;
      return (await this.beside()).open(app, terms);
    }
    holdSame(raw, { ...raw, id: app, ...(terms?.stake !== undefined && { stake: fromStroops(toStroops(terms.stake)), token }), ...(terms?.params && { params: terms.params }) });
    if (raw.proven && raw.proven.contract !== this.net.provenAuction) throw new LathraError("NotAgreed", "this auction names another contract than Lathra's: nothing was paid");
    if (!raw.players.includes(this.address)) {
      const seated = await this.ask<Raw>("POST", `/apps/${raw.app}/sessions/${app}/seat`, { player: this.address });
      holdSame(seated, raw);
      raw = seated;
    }
    return Session.start(this, raw);
  }

  /** Gets what an auction's contract could not pay you when it ended (`Settled.owed`). */
  async claim(id: string): Promise<{ amount: string; txHash: string }> {
    if (!this.auction || !isId(id)) throw new Error("claim needs the id of a proven auction");
    const { result, txHash } = await this.turn(() => this.auction!.claim(BigInt(`0x${id}`), this.address));
    return { amount: fromStroops(result), txHash };
  }

  private queue: Promise<unknown> = Promise.resolve();
  /** One account has one sequence number, so its transactions go out one at a time, whatever number of sessions it is in. */
  turn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** @internal signs a message like a throwaway key, or like a wallet (SEP-53) */
  async sign(message: string): Promise<string> {
    const { wallet, address, net } = this;
    if (!("address" in wallet)) return bytesToHex(new Uint8Array(wallet.sign(Buffer.from(message))));
    const said = await byWallet(address, () => wallet.signMessage(message, { networkPassphrase: net.passphrase, address }));
    const s = typeof said === "object" && "signedMessage" in said ? said.signedMessage : said;
    const bytes = typeof s !== "string" ? Buffer.from((s ?? []) as Uint8Array) : Buffer.from(s, /^[0-9a-f]{128}$/i.test(s) ? "hex" : "base64");
    if (bytes.length !== 64) throw new LathraError("WalletRefused", "the wallet's answer is not a signature");
    return bytes.toString("hex");
  }

  /** @internal a question to the server; a body that changes something is signed */
  async ask<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
    if (!body) return ask<T>(this.server, method, path);
    const text = JSON.stringify(body);
    for (let again = true; ; again = false) {
      const time = Math.floor(now()) + this.behind;
      const signed = { "x-lathra-trader": this.address, "x-lathra-time": String(time), "x-lathra-signature": await this.sign(askMessage(method, path, time, text)) };
      try {
        return await ask<T>(this.server, method, path, text, signed);
      } catch (e) {
        const theirs = (e as ServerError).now;
        if (!again || !theirs) throw e;
        this.behind += theirs - time; // this computer's clock is off: once more with the server's
      }
    }
  }

  /**
   * A random number with its proof, from `min` to `max`, both included. This account sends `draw`, which fixes the seed; the server sends
   * the other two transactions. It is checked on this computer before you get it (vrf.ts).
   */
  async random({ min, max, seed, id }: RandomOptions): Promise<RandomNumber> {
    numberIn("0", min, max); // a range that can't be is refused before anything is paid
    // the key is with the server, not with a secure machine beside it
    const server = this.server.replace(/\/machine$/, "");
    const vrf = await (this.vrf ??= Vrf.connect(this.net, this.signer).catch((e: unknown) => {
      this.vrf = null;
      throw e;
    }));
    const drawn = { id, txHash: null as string | null, seed: null as string | null };
    if (!id) {
      const can = await ask<{ ready: boolean; contract: string | null; reason?: string; freeIn?: number }>(server, "GET", "/vrf");
      if (!can.ready) throw new ServerError(can.reason ?? "this server makes no random numbers", 503, undefined, can.freeIn);
      if (can.contract !== vrf.contract) throw new Error("this server proves for another contract: pass its network as `net` if you trust it");
      await this.fund(this.net.nativeToken, 0n);
      drawn.seed = seed === undefined ? newSeed() : typeof seed === "string" ? seed.toLowerCase() : bytesToHex(seed);
      const sent = await vrf.draw(this.address, drawn.seed);
      [drawn.id, drawn.txHash] = [sent.result, sent.txHash];
    }
    const made = await vrf.made(drawn.id!, () => ask<Making>(server, "POST", `/vrf/${drawn.id}`)).catch((e: Error) => {
      e.message += ` The draw stays on Stellar: random({ min, max, id: "${drawn.id}" }) asks for its number again.`;
      throw e;
    });
    const d = await vrf.checked(drawn.id!);
    if (drawn.seed && (d.caller !== this.address || d.seed !== drawn.seed)) throw new LathraError("FalseNumber", "Stellar has another draw under this id");
    return { number: numberIn(d.value, min, max), id: d.id, value: d.value, txs: { draw: drawn.txHash, prove: made.prove, finish: made.finish } };
  }

  /** @internal an account on testnet, and the token when it is USDC */
  fund(token: string, stake: bigint): Promise<void> {
    return (this.funded ??= this.bring(token, stake).finally(() => (this.funded = null)));
  }
  private async bring(token: string, stake: bigint) {
    let have = await balances(this.address, this.net.horizon).catch(() => null);
    if (!have) {
      if (!this.net.friendbot) throw new Error(`${this.address} has no account on ${this.net.name}`);
      await friendbot(this.net, this.address);
      for (let i = 0; i < 20 && !have; i++) have = await balances(this.address, this.net.horizon).catch(() => sleep(1500).then(() => null));
    }
    if (token === this.net.usdcToken && token !== this.net.nativeToken && toStroops(have?.usdc ?? "0") < stake) {
      if ("address" in this.wallet) throw new Error("not enough test USDC in this wallet");
      // about 9 XLM for 1 USDC on testnet, with room
      const { received } = await buyTestUsdc(this.net, this.wallet, String(Math.min(9000, Math.ceil((Number(stake) / 1e7) * 25) + 50)));
      if (toStroops(received) < stake) throw new Error("the testnet DEX gave too little USDC for this stake");
    }
  }
}

/** Connects a player to a server: Lathra's public one unless you name yours, here or as LATHRA_SERVER. */
export const connect = (wallet: Keypair | Wallet, options?: { server?: string; net?: LathraNetwork }): Promise<Lathra> => Lathra.connect(wallet, options);

/** Hands a server an app you made, and answers with its address for `open`. The same file has the same address on every server. */
export async function deploy(wasm: Uint8Array, o: { name: string; server?: string }): Promise<string> {
  const [address, server] = [appAddress(o.name, wasm), (o.server ?? usualServer()).replace(/\/$/, "")];
  const { code } = await ask<{ code: string }>(server, "POST", "/apps", wasm as Uint8Array<ArrayBuffer>, { "content-type": "application/wasm" });
  if (!address.endsWith(`@${code}`)) throw new Error("this server took another app than you gave it");
  return address;
}

/** What a wallet answers, or a LathraError `WalletRefused` with its reason. */
async function byWallet<T>(address: string, asked: () => Promise<T>): Promise<T> {
  const no = (e: unknown) => new LathraError("WalletRefused", typeof e === "string" ? e : ((e as Error)?.message ?? "the wallet said no"));
  const said = await asked().catch((e) => Promise.reject(no(e)));
  const { error, signerAddress: by } = (said ?? {}) as Said;
  if (error) throw no(error);
  if (by && by !== address) throw no(`the wallet signed as ${by}, not as ${address}`);
  return said;
}

class ServerError extends Error {
  constructor(message: string, readonly status: number, readonly now?: number, readonly freeIn?: number) {
    super(message);
    this.name = "ServerError";
  }
}
async function ask<T>(server: string, method: string, path: string, body?: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(server + path, { method, body, signal: AbortSignal.timeout(20_000), headers: { ...(body && { "content-type": "application/json" }), ...headers } });
  } catch (e) {
    throw new ServerError(`${server} does not answer: ${(e as Error).message}`, 0);
  }
  const answer = (await res.json().catch(() => ({}))) as { error?: string; now?: number; freeIn?: number };
  if (!res.ok) throw new ServerError(answer.error ?? `HTTP ${res.status}`, res.status, answer.now, answer.freeIn);
  return answer as T;
}

/** One session, from one player's seat. */
export class Session {
  readonly id: string;
  /** the same id as Stellar has it */
  readonly number: bigint;
  readonly you: number;
  private raw: Raw;
  private ws: WebSocket | null = null;
  /** seals everything that is said, both ways */
  private line = new SealedLine();
  private up = false;
  private over = false;
  private readonly handlers: { [E in keyof Events]: Set<Events[E]> } = { message: new Set(), state: new Set(), tx: new Set(), result: new Set(), proof: new Set(), error: new Set() };
  /** said before anybody listened */
  private early: Parameters<Events["message"]>[] = [];
  /** sent, not answered yet */
  private readonly pending = new Map<string, { sealed: Sealed; ok: (r: Receipt) => void; no: (e: Error) => void }>();
  /** the hashes of what the app took from us */
  private readonly mine: string[] = [];
  private paying: Promise<Paid> | null = null;
  private settling: Promise<Settled> | null = null;
  private waiters: (() => void)[] = [];
  private asked = false;
  /** whose bid it is, for `kept` */
  private readonly who: string;
  /** the end, once the contract has said yes to it */
  private accepted: Proven | null = null;
  private asking: Promise<void> | null = null;
  /** the bid that Stellar has our commitment to */
  private bid: SecretBid | null = null;
  /** opens our commitment for the machine, once every commitment is on Stellar */
  private telling: Promise<void> | null = null;
  /** the server changed the terms before this player had paid */
  private lied: Error | null = null;

  private constructor(private readonly l: Lathra, raw: Raw) {
    this.raw = raw;
    this.id = raw.id;
    this.number = BigInt(`0x${raw.id}`);
    this.you = raw.players.indexOf(l.address);
    this.who = `${raw.id}-${l.address}`;
  }
  /** @internal */
  static async start(l: Lathra, raw: Raw): Promise<Session> {
    const s = new Session(l, raw);
    await s.dial();
    // this page was loaded anew after it had paid, maybe before it had told the machine its bid
    if (raw.proven && kept(s.who).length) s.tellBid();
    return s;
  }

  /** Does this session run in a secure machine, as checked when this computer connected? */
  get attested() {
    return this.l.attested;
  }
  get state(): State {
    const { result: _r, proven, players, deposited, done, timeoutSecs: _t, salt: _n, seedHash: _h, seedCommitment: _s, beaconRound: _b, ...rest } = this.raw;
    const { nativeToken, usdcToken } = this.l.net;
    return {
      ...rest,
      proven: proven?.contract ?? null,
      token: rest.token === nativeToken ? "XLM" : rest.token === usdcToken ? "USDC" : rest.token,
      players: players.map((address, i) => ({ address, you: i === this.you, bot: !!address && this.l.bots.includes(address), paid: deposited[i], done: done[i] })),
    };
  }

  /** Calls `handler` for each event, until the function this returns is called. */
  on<E extends keyof Events>(event: E, handler: Events[E]): () => void {
    const set = this.handlers[event] as Set<Events[E]>;
    set.add(handler);
    if (event === "message") for (const m of this.early.splice(0)) this.tell("message", ...m);
    if (event === "result" && this.raw.result) (handler as Events["result"])(this.raw.result);
    if (event === "proof" && this.accepted) (handler as Events["proof"])(this.accepted);
    return () => void set.delete(handler);
  }
  private tell<E extends keyof Events>(event: E, ...args: Parameters<Events[E]>) {
    if (event === "message" && !this.handlers.message.size) this.early.push(args as Parameters<Events["message"]>);
    for (const h of this.handlers[event]) (h as (...a: Parameters<Events[E]>) => void)(...args);
  }

  // ------------------------------------------------------------ the line

  private dial(): Promise<void> {
    return new Promise((ok, no) => {
      const ws = (this.ws = new WebSocket(`${this.l.server.replace(/^http/, "ws")}/apps/${this.raw.app}/sessions/${this.id}/ws`));
      const line = (this.line = new SealedLine());
      ws.onmessage = async (ev) => {
        let m: ({ type: string } & Record<string, unknown>) | null;
        try {
          m = line.read(String(ev.data));
        } catch {
          return ws.close(); // and once more, on a new line
        }
        if (!m) return; // it goes on
        if (m.type === "challenge") {
          try {
            line.start(this.l.key, this.id, String(m.nonce));
            ws.send(JSON.stringify({ type: "auth", address: this.l.address, signature: await this.l.sign(authMessage(this.id, String(m.nonce), line.key)), key: line.key }));
          } catch (e) {
            no(e as Error); // the wallet said no
            this.close();
          }
        } else if (m.type === "welcome") {
          this.up = true;
          this.update(m.state as Raw);
          for (const [ref, p] of this.pending) this.put({ type: "send", ref, envelope: p.sealed });
          if (this.asked) this.put({ type: "done" });
          ok();
        } else if (m.type === "state") this.update(m.state as Raw);
        else if (m.type === "said") this.tell("message", m.message as Parameters<Events["message"]>[0], m.replay === true);
        else if (m.type === "taken" || m.type === "refused") {
          const p = this.pending.get(String(m.ref));
          this.pending.delete(String(m.ref));
          if (m.type === "refused") return p?.no(new Error(String(m.error)));
          this.mine.push(String(m.hash));
          p?.ok({ sealed: p.sealed, hash: String(m.hash) });
        } else if (m.type === "error") {
          if (!this.up) no(new Error(String(m.message)));
          else this.tell("error", new Error(String(m.message)));
        }
      };
      ws.onclose = () => {
        const was = this.up;
        this.up = false;
        if (this.over) return;
        if (!was) return no(new Error(`${this.l.server} closed the line`));
        this.tell("error", new Error("the line was lost; it comes back by itself"));
        void this.redial();
      };
    });
  }
  private async redial() {
    // past this moment nobody can sign a result that still counts
    const last = (this.raw.endsAt ?? now() + this.raw.timeoutSecs) + 110;
    for (let i = 1; !this.over; i++) {
      await sleep(Math.min(15_000, 1000 * i));
      try {
        await this.l.ask<Raw>("GET", `/sessions/${this.id}`);
        return await this.dial();
      } catch (e) {
        if (this.raw.result) return; // it is all said
        if ((e as ServerError).status !== 404 && now() > last) return this.update({ ...this.raw, phase: "failed", error: "the server did not come back: the stakes go back now" });
        if ((e as ServerError).status !== 404) continue; // again, a little later
        return this.update({ ...this.raw, phase: "failed", error: "the server was started anew and has forgotten this session: the stakes go back when the time is over" });
      }
    }
  }
  private put(m: object) {
    if (!this.up || this.ws?.readyState !== WebSocket.OPEN) return;
    for (const piece of this.line.seal(m)) this.ws.send(piece);
  }
  private update(raw: Raw) {
    const before = this.raw;
    try {
      holdSame(raw, before);
    } catch (e) {
      if (before.deposited[this.you]) return this.tell("error", e as Error); // the money is in what was agreed, and the end is checked against that
      raw = { ...before, phase: "failed", error: (e as Error).message };
      this.lied = e as Error;
    }
    this.raw = raw;
    this.tell("state", this.state);
    if (raw.result && !before.result) this.tell("result", raw.result);
    if (raw.proven?.end) this.asking ??= this.askContract();
    if (raw.phase === "failed" && before.phase !== "failed") this.tell("error", new Error(raw.error ?? "the session failed"));
    for (const w of this.waiters.splice(0)) w();
  }
  /** Waits for a state of the session. */
  private async until(ok: (raw: Raw) => boolean): Promise<Raw> {
    while (!ok(this.raw)) {
      if (this.over) throw new Error("this session was closed here");
      await new Promise<void>((r) => this.waiters.push(r));
    }
    return this.raw;
  }

  /** Leaves the line. Your stake stays in the session. */
  close() {
    this.over = true;
    this.ws?.close();
    for (const p of this.pending.values()) p.no(new Error("this session was closed here"));
    this.pending.clear();
    for (const w of this.waiters.splice(0)) w();
  }

  // ------------------------------------------------------------ the money

  private async sent(txs: Tx[], what: Tx["what"], call: () => Promise<{ txHash: string }>) {
    const tx = { what, txHash: (await this.l.turn(call)).txHash };
    txs.push(tx);
    this.tell("tx", tx);
    return tx.txHash;
  }
  /** The transaction by which somebody (or we, before a reload) did this already. */
  private async found(what: RoundTx["what"], player?: string): Promise<string> {
    const contract = this.contract;
    for (let i = 0; i < 6; i++) {
      const { txs } = await roundTxs(this.l.net, contract.h.contractId, await contract.getSession(this.number));
      const tx = txs.find((t) => t.what === what && (!player || t.player === player));
      if (tx) return tx.txHash;
      await sleep(2000);
    }
    throw new Error("done, but Stellar's RPC does not name the transaction");
  }

  /** The contract that holds this session's stakes. */
  private get contract(): SessionHub | ProvenAuction {
    return this.raw.proven ? this.l.auction! : this.l.hub;
  }

  /**
   * Puts in your stake. The opener's call opens the session on Stellar first. In a proven auction a bidder's `bid` belongs to it, in whole
   * tokens; 0 passes. A commitment to the bid goes on Stellar with the stake, and the machine gets the bid itself, sealed, only when
   * everybody's commitment is there.
   */
  deposit(o: { bid?: string | number } = {}): Promise<Paid> {
    return (this.paying ??= this.pay(o.bid).catch((e) => {
      this.paying = null;
      throw e;
    }));
  }
  private async pay(bid?: string | number): Promise<Paid> {
    const txs: Tx[] = [];
    const { hub, address } = this.l;
    const secret = this.bidFor(bid);
    const opens = this.raw.opener === this.you;
    const bring = (token: string) => this.l.fund(token, toStroops(this.raw.stake));
    // whoever joins buys nothing before the session on Stellar is seen to be the one they were shown
    const ready = bring(opens ? this.raw.token : this.l.net.nativeToken);
    ready.catch(() => undefined);
    await this.until((s) => s.phase !== "seats");
    await ready;
    if (this.raw.phase === "opening" && opens) await (this.raw.proven ? this.openAuction(txs) : this.openOnStellar(txs));
    const s = await this.until((s) => s.phase !== "opening" || (txs.some((t) => t.what === "opened") && s.opener === this.you));
    if (s.phase === "failed") throw this.lied ?? new Error(s.error ?? "the session failed");
    if (s.proven) {
      const txHash = await this.join(txs, s, secret, () => (opens ? Promise.resolve() : bring(this.raw.token)));
      return { txHash, txs, ...(this.bid && { bid: fromStroops(this.bid.bid) }) };
    }
    if (!s.deposited[this.you]) {
      holdOnStellar(await hub.newSession(this.number), this.raw, this.l.enclave, this.oracle);
      if (!opens) await bring(this.raw.token);
      try {
        return { txHash: await this.sent(txs, "deposit", () => hub.deposit(this.number, address)), txs };
      } catch (e) {
        if ((e as LathraError).code !== "AlreadyDeposited") throw e;
      }
    }
    return { txHash: await this.found("deposit", address), txs };
  }
  /** The bid a deposit has to bring, or why it can't. Nothing was sent yet. */
  private bidFor(bid?: string | number): SecretBid | null {
    if (!this.raw.proven) {
      if (bid !== undefined) throw new Error("only a proven auction takes a bid with the stake: here you send() it");
      return null;
    }
    if (this.you === 0) {
      if (bid !== undefined) throw new Error("you sell here, the others bid");
      return null;
    }
    if (bid === undefined && this.raw.deposited[this.you]) return null; // it came with the stake
    if (bid === undefined) throw new Error("a bidder's stake goes in together with their bid: deposit({ bid })");
    const amount = toStroops(bid);
    if (amount < 0n || amount > toStroops(this.raw.stake)) throw new Error(`a bid is at most the stake, ${this.raw.stake}`);
    // a deposit that seemed to fail may have landed: the same bid keeps its secret
    return kept(this.who).find((s) => s.bid === amount) ?? secretBid(amount);
  }
  private async openAuction(txs: Tx[]) {
    const { address, auction } = this.l;
    const t = await this.l.ask<Raw>("POST", `/apps/${this.raw.app}/sessions/${this.id}/terms`, {}); // from now the server looks for it on Stellar
    holdSame(t, this.raw);
    this.update(t);
    try {
      await this.sent(txs, "opened", () => auction!.open(address, {
        salt: t.salt, item: String(t.params.item), token: t.token, players: t.players as string[], stake: toStroops(t.stake), reserve: reserveOf(t.params), timeoutSecs: t.timeoutSecs,
      }));
    } catch (e) {
      if ((e as LathraError).code !== "SessionExists") throw e;
    }
  }
  /** What Stellar has of our bid in a proven auction, hex, as long as this device has the bid. */
  get commitment(): string | null {
    return this.bid && this.commit(this.bid);
  }
  /** Which of the bids made here is the one on Stellar? */
  private findBid(on: AuctionOnStellar): SecretBid | null {
    if (!this.bid && on.deposited[this.you]) {
      this.bid = kept(this.who).find((s) => this.commit(s) === on.commitments[this.you]) ?? null;
      if (this.bid) this.tell("state", this.state);
    }
    return this.bid;
  }
  private commit(s: SecretBid) {
    return commitBid(proofSession(this.l.net, this.l.net.provenAuction!, this.number), this.you, s);
  }
  /** Stake and commitment, in one transaction. */
  private async join(txs: Tx[], s: Raw, secret: SecretBid | null, bring: () => Promise<void>): Promise<string> {
    const { address } = this.l;
    const auction = this.l.auction!;
    let on = await auction.newSession(this.number);
    let hash: string | null = null;
    if (!on.deposited[this.you]) {
      holdAuction(on, s);
      await bring();
      if (secret) keep(this.who, secret); // before it is on Stellar: without it the commitment is worth nothing
      try {
        hash = await this.sent(txs, "deposit", () => auction.join(this.number, address, secret && this.commit(secret)));
      } catch (e) {
        if ((e as LathraError).code !== "AlreadyDeposited") throw e;
      }
      // with which bid? It is ours if the call just landed, else an earlier one's. The node we ask may be a moment behind
      for (let i = 0; !(on = await auction.getSession(this.number)).deposited[this.you]; i++) {
        if (i === 20) throw new Error("your stake is in, but Stellar's RPC does not show it yet. Ask again in a moment");
        await sleep(1000);
      }
    }
    if (this.you) {
      if (this.findBid(on)) this.tellBid();
      else if (!this.bidsAreIn) throw new Error("your stake is in, and the bid it came with is not on this device: only the page that sent it can open it");
    }
    return hash ?? this.found("deposit", address);
  }
  /**
   * Opens our commitment for the machine. Before every commitment is on Stellar whoever runs the server could tell a late bidder what the
   * others bid; from then on nobody can change a bid. This computer looks there itself.
   */
  private tellBid() {
    this.telling ??= this.opened().catch((e) => {
      this.telling = null;
      if (!this.over) this.tell("error", e as Error);
    });
  }
  private async opened() {
    for (;;) {
      const on = await this.l.auction!.getSession(this.number).catch((e) => (e instanceof LathraError ? null : Promise.reject(e)));
      if (this.over || this.bidsAreIn || (on && (on.status !== "open" || now() > on.timeoutAt))) return;
      const mine = on && this.findBid(on);
      if (on?.deposited[this.you] && !mine) throw new Error("Stellar has another commitment than this device: your bid was not sent");
      if (mine && on!.deposited.every(Boolean)) {
        // after a reload it may have been there already, and the last bid ends the bidding while this one is on its way
        await this.send({ bid: fromStroops(mine.bid), blinding: mine.blinding }).catch((e) => (this.bidsAreIn ? undefined : Promise.reject(e)));
        return;
      }
      await Promise.race([sleep(4000), new Promise<void>((r) => this.waiters.push(r))]);
    }
  }
  /** The machine has every bid, or needs none any more. */
  private get bidsAreIn() {
    return ["drawing", "signed", "failed"].includes(this.raw.phase);
  }
  /** The private perps are the one app with a price. */
  private get oracle() {
    return this.raw.app === "perps" ? { contract: this.l.net.oracle, asset: "XLM" } : null;
  }
  private async openOnStellar(txs: Tx[]) {
    const { hub, enclave, registration, address } = this.l;
    if (registration && !(await hub.practiceKeyReady(enclave))) await this.sent(txs, "key", () => hub.registerPracticeKey(registration));
    for (let i = 1; ; i++) {
      // the drand number is fixed now and has to be in the future when the transaction lands
      const t = await this.l.ask<Raw>("POST", `/apps/${this.raw.app}/sessions/${this.id}/terms`, {});
      holdSame(t, this.raw);
      holdRound(t, now());
      this.update(t);
      try {
        await this.sent(txs, "opened", () => hub.openSession(address, {
          enclave, token: t.token, players: t.players as string[], stake: toStroops(t.stake), beaconRound: BigInt(t.beaconRound!),
          seedCommitment: t.seedCommitment, timeoutSecs: t.timeoutSecs, salt: t.salt,
          oracle: this.oracle,
        }));
        return;
      } catch (e) {
        if ((e as LathraError).code === "SessionExists") return;
        if ((e as LathraError).code !== "BeaconRoundNotInFuture" || i === 3) throw e;
        await this.until((s) => s.phase !== "opening" || s.beaconRound === null); // too slow: the server names a new number
      }
    }
  }

  // ------------------------------------------------------------ the messages

  /** Seals a message to the machine, here, and resolves when the app has taken it. */
  async send(message: object): Promise<Receipt> {
    const s = await this.until((s) => !["seats", "opening", "deposits"].includes(s.phase));
    if (s.phase !== "running") throw new Error(s.error ?? "it is over");
    const sealed = seal(this.l.key, message, this.id, this.l.address);
    const ref = sealedHash(sealed);
    return new Promise((ok, no) => {
      this.pending.set(ref, { sealed, ok, no });
      this.put({ type: "send", ref, envelope: sealed });
    });
  }

  // ------------------------------------------------------------ the end

  /**
   * Nothing more to send: waits for the signed result, checks it and pays it out. It ends without the server, too: somebody else may have
   * paid, and once the session's time is over the contract gives the stakes back to whoever asks.
   */
  settle(o: { /** @internal seconds to let somebody else pay it out first. A function is asked again and again */ after?: number | (() => number) } = {}): Promise<Settled> {
    return (this.settling ??= this.end(o.after).catch((e) => {
      this.settling = null;
      throw e;
    }));
  }
  private async end(after?: number | (() => number)): Promise<Settled> {
    const txs: Tx[] = [];
    const hub = this.contract;
    const ended = async (payouts: string[], refunded: boolean, txHash: string): Promise<Settled> => {
      const { result } = this.raw;
      const on = this.raw.proven ? await this.closed() : null;
      const proven = on && !refunded ? this.proofOf(on) : null;
      if (proven && !proven.proof) proven.proof = await this.l.auction!.endIn(txHash).then((e) => e.proof, () => null);
      forget(this.who);
      this.close();
      return { payouts, you: payouts[this.you], txHash, txs, refunded, result: refunded ? null : result, proven, owed: fromStroops(on?.owed[this.you] ?? 0n) };
    };
    this.asked = true;
    this.put({ type: "done" });
    // everybody's page wants to end it; one is enough, so they try one after the other
    const mine = after ?? 6 * this.state.players.slice(0, this.you).filter((p) => !p.bot).length;
    const turn = typeof mine === "function" ? mine : () => mine;
    let signedAt = 0;
    let refused = false;
    for (let failed = 0, unread = 0; ; ) {
      if (this.over) throw new Error("this session was closed here");
      const { phase, error, stake } = this.raw;
      let wait = 5000;
      let on: OnStellar | AuctionOnStellar | null = null;
      try {
        const s = (on = await hub.getSession(this.number));
        const back = () => s.deposited.map((d) => (d ? stake : "0"));
        if (on.status !== "open") return ended(on.status === "refunded" ? back() : on.payouts.map(fromStroops), on.status === "refunded", await this.found(on.status));
        if (phase === "failed" && !on.deposited.some(Boolean)) throw new Error(error ?? "the session failed");
        if (now() > on.timeoutAt + 6 + Math.min(turn(), 60)) return ended(back(), true, await this.sent(txs, "refunded", () => hub.refund(this.number)));
        if (phase === "signed" && !refused && now() < on.timeoutAt) {
          signedAt ||= now();
          if (now() >= signedAt + turn()) {
            const txHash = await (this.raw.proven ? this.payByProof(txs) : this.payOut(txs));
            return ended(this.raw.result?.payouts ?? this.proofOf(await this.closed()).payouts, false, txHash);
          }
          wait = 1500;
        } else if (phase === "running" && this.up) wait = 15_000;
      } catch (e) {
        const { code } = e as LathraError;
        if (code === "WalletRefused") throw e; // asked again only when settle() is called again
        if (phase === "failed" && code === "UnknownSession") throw new Error(error ?? "the session failed");
        // the server named an end that is not true. Nobody can be paid by it, and when the time is over the stakes go back
        if (this.raw.proven && FALSE_END.includes(code)) refused = true;
        // that somebody else was first is on Stellar in a moment; not there yet, not over yet, or a server that is away: none is a reason to give up
        else if (!["UnknownSession", "TimeoutNotReached"].includes(code) && !(e instanceof ServerError)) {
          if (!(e instanceof LathraError || e instanceof SentError) || (on ? ++failed === 5 : ++unread === 25)) throw e;
        }
        wait = 2500;
      }
      await Promise.race([sleep(wait), new Promise<void>((r) => this.waiters.push(r))]);
    }
  }

  /** The end of a proven auction as the server tells it. null: it told none, or something else. */
  private get told(): End | null {
    const { winner, price, proof } = this.raw.proven?.end ?? {};
    if (!Number.isInteger(winner) || winner! < 0 || winner! >= this.raw.players.length || !/^[0-9a-f]{512}$/.test(String(proof))) return null;
    try {
      return { winner: winner!, price: toStroops(price!), proof: proof! };
    } catch {
      return null;
    }
  }
  private get mustTell(): End {
    if (this.told) return this.told;
    throw new LathraError("BadResult", "the server named an end that is none: no such seat, no amount or no proof");
  }
  /** An end the contract has or accepts. Who gets what is worked out here, as it does. */
  private proofOf(on: Pick<End, "winner" | "price">): Proven {
    const { told } = this;
    const payouts = payoutsOf(this.raw.players.length, toStroops(this.raw.stake), on).map(fromStroops);
    const same = told?.winner === on.winner && told.price === on.price;
    return { contract: this.l.net.provenAuction!, winner: on.winner, price: fromStroops(on.price), payouts, proof: same ? told.proof : null, ms: (same && this.raw.proven?.end?.ms) || null };
  }
  private async askContract() {
    await sleep(0); // on a page that was loaded after the end: whoever opens the session is listening then
    for (let i = 1; !this.over; i++) {
      try {
        const end = this.mustTell;
        await this.l.auction!.check(this.number, end);
        this.accepted = this.proofOf(end);
        break;
      } catch (e) {
        // a node that is behind, or none that answers: that says nothing about the proof
        if (FALSE_END.includes((e as LathraError).code)) return this.tell("error", e as Error);
        if (i === 5) {
          this.asking = null; // once more when the server speaks again
          return this.tell("error", e as Error);
        }
      }
      await sleep(1500 * i);
    }
    if (this.accepted) this.tell("proof", this.accepted);
  }
  /** Nothing to check first: the contract does, and a wrong end is refused before anything is sent. */
  private async payByProof(txs: Tx[]): Promise<string> {
    const end = this.mustTell;
    return this.sent(txs, "settled", () => this.l.auction!.settle(this.number, end));
  }
  /** The auction on Stellar after its end. The node we ask may be a moment behind. */
  private async closed(): Promise<AuctionOnStellar> {
    for (let i = 1; ; i++) {
      const on = await this.l.auction!.getSession(this.number).catch((e) => (i === 10 ? Promise.reject(e) : null));
      if (on && on.status !== "open") return on;
      if (i === 10) throw new Error("this auction has ended, but Stellar still shows it as open. Ask again in a moment");
      await sleep(1500);
    }
  }

  private async payOut(txs: Tx[]): Promise<string> {
    const { hub, beacon } = this.l;
    const signed = this.raw.result!;
    await this.check(signed);
    if (!(await beacon.getRound(signed.drandRound))) await this.sent(txs, "random", () => beacon.submit(signed.drandRound));
    try {
      return await this.sent(txs, "settled", () => hub.settle(settleArgs(signed)));
    } catch (e) {
      // this signature came too late: the server makes another
      if (["BadNonce", "DeadlinePassed"].includes((e as LathraError).code)) this.update(await this.l.ask<Raw>("POST", `/apps/${this.raw.app}/sessions/${this.id}/settlement`, {}));
      throw e;
    }
  }

  /** Would the contract pay this, and is it what we took part in? */
  private async check(r: Signed) {
    const no = (why: string) => new Error(`this result is wrong, so it was not sent: ${why}`);
    const { hub, net, enclave } = this.l;
    const pot = toStroops(this.raw.stake) * BigInt(this.raw.players.length);
    if (r.payouts.length !== this.raw.players.length || r.payouts.reduce((n, p) => n + toStroops(p), 0n) !== pot) throw no("the payouts do not add up to the pot");
    if (BigInt(r.sessionId) !== this.number) throw no("it belongs to another session");
    const chain = await hub.getSession(this.number);
    const seed = hexToBytes(r.seed);
    if (seed.length !== 32) throw no("its secret is none"); // a longer one could hide another app's code in the hash
    if (seedCommitment(this.raw.app, bytesToHex(sha256(seed))) !== chain.seedCommitment) throw no("the secret or the app does not fit the hash on Stellar");
    if (bytesToHex(sha256(new Uint8Array([...seed, ...hexToBytes(r.drand)]))) !== r.randomness) throw no("the randomness was not made from the secret and drand's number");
    if (this.raw.app !== "perps") {
      if (logRoot(this.number, r.log, this.raw.app) !== r.stateRoot) throw no("the log is not the one that was signed");
      if (this.mine.some((h) => !r.log.includes(h))) throw no("a message of yours is missing");
    }
    const a = settleArgs(r);
    const digest = settleDigest({ passphrase: net.passphrase, hub: net.sessionHub }, { ...a, stateRoot: hexToBytes(r.stateRoot), randomness: hexToBytes(r.drand) });
    const pq = await hub.getPqKey(enclave);
    if (!pq || !verifyHybrid(digest, { edPublic: hexToBytes(enclave), pqPublic: hexToBytes(pq) }, { ed: hexToBytes(r.signature), pq: hexToBytes(r.pqSignature) })) throw no("one of the two signatures is not good");
  }
}

/** A signed result as the contract takes it. */
export function settleArgs(r: { payouts: string[]; stateRoot: string; signature: string; pqSignature: string } & object): SettleArgs {
  const s = r as Signed;
  return {
    id: BigInt(s.sessionId), payouts: s.payouts.map(toStroops), stateRoot: s.stateRoot, nonce: BigInt(s.nonce), deadline: BigInt(s.deadline),
    mark: { price: BigInt(s.mark.price), timestamp: BigInt(s.mark.timestamp) }, signature: s.signature, pqSignature: s.pqSignature,
  };
}
