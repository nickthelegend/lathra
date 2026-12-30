/**
 * A bot of a server's gate, with its own testnet account and its name on
 * every page, so one person can finish a round, an auction or a game alone. It
 * has no shortcut into the machine: it puts in the same stake, sends sealed
 * messages over the same socket (quotes.ts, plays.ts), and can lose. It also posts drand rounds to the beacon. It sends
 * nothing until someone opens a round against it. When its opponent walks away,
 * it pays the round out itself, or takes both stakes back after the timeout.
 */
import type { Keypair } from "@stellar/stellar-sdk";
import {
  BeaconContract,
  PriceFeed,
  SequencerClient,
  SessionHub,
  Lathra,
  balances,
  buyTestUsdc,
  connect,
  friendbot,
  keypairSigner,
  priceToMicro,
  roundTime,
  type AccountMsg,
  type LathraNetwork,
  type MarketSocket,
  type MarketState,
  type ServerMsg,
  type Settlement,
} from "../../../packages/sdk/src/index.js";
import { Buffer } from "node:buffer";
import type { AppSession } from "./gate.js";
import { patience, play, thinkMs } from "./plays.js";
import { quotes, sameQuotes } from "./quotes.js";

/** The most the house puts into one market: 200 USDC, in stroops. */
export const MAX_STAKE = 2_000_000_000n;
/** XLM swapped for USDC whenever the house runs low. */
const REFILL_XLM = "1000";
const POLL_MS = 1500;
/** A deposit that failed is tried again: Friendbot, the DEX and the RPC all have bad minutes. */
const TRIES = 4;
/** The opponent's page pays a market out as soon as the result is signed. This long after it, the house does. */
const PAY_AFTER_MS = 45_000;

export interface HouseOptions {
  kp: Keypair;
  sequencerUrl: string;
  /** testnet, unless you run your own */
  net?: LathraNetwork;
  /** the open markets, to look for its name in */
  markets: () => MarketState[];
  /** the same for the apps' sessions */
  sessions: () => AppSession[];
  /** called for every transaction the house sends */
  onTx?: (label: string, txHash: string) => void;
  log?: (line: string) => void;
  signal: AbortSignal;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class House {
  readonly address: string;
  private readonly seq: SequencerClient;
  /** markets being played, by id */
  private readonly tables = new Map<string, MarketSocket>();
  private readonly refused = new Set<string>();
  /** markets the house has quoted at least once */
  private readonly quoted = new Set<string>();
  /** sessions of the apps it sits in */
  private readonly seats = new Set<string>();
  /** markets that were paid out: nothing to take back there */
  private readonly done = new Set<string>();
  /** deposits, payouts and refunds it still has to see through */
  private jobs = 0;
  /** when a deposit last failed for good */
  private failedAt = 0;
  /** test XLM and the first swap to USDC, started by the first market; deposits wait for it */
  private funded: Promise<void> | null = null;
  private born: Promise<void> | null = null;

  private constructor(
    private readonly o: HouseOptions,
    private readonly hub: SessionHub,
    /** the same contract, read from an account that always exists: the house's own comes with its first market */
    private readonly reader: SessionHub,
    private readonly beacon: BeaconContract,
    /** the five calls every app's player has */
    private readonly lathra: Lathra,
  ) {
    this.address = o.kp.publicKey();
    this.seq = new SequencerClient(o.sequencerUrl);
  }

  /** Connects to the venue, and checks it like any player when it is a secure machine. Only reads: the house has no account on the ledger until its first market. */
  static async open(o: HouseOptions): Promise<House> {
    const lathra = await connect(o.kp, { server: o.sequencerUrl, net: o.net });
    const { net } = lathra;
    // a fee the house cannot pay: it gets more test XLM first, at most four times (packages/sdk/src/top-up.ts)
    const signer = keypairSigner(o.kp, net.passphrase, (now) => now && o.log?.("the house is getting more test XLM"));
    const [hub, reader, beacon] = await Promise.all([SessionHub.connect(net, signer), SessionHub.connect(net), BeaconContract.connect(net, signer)]);
    return new House(o, hub, reader, beacon, lathra);
  }

  /** Joins every market that names the house, until aborted. */
  async run(): Promise<void> {
    while (!this.o.signal.aborted) {
      for (const m of this.o.markets()) {
        if (!m.traders.includes(this.address)) continue;
        // the market exists before its session does: buy the USDC while the player opens it
        if (m.phase !== "closed") void this.fund().catch(() => undefined);
        if (m.sessionId && !this.tables.has(m.marketId) && !this.refused.has(m.marketId)) this.join(m);
      }
      for (const s of this.o.sessions()) {
        if (!s.players.includes(this.address) || this.seats.has(s.id)) continue;
        this.seats.add(s.id);
        this.see(`${s.app} ${s.id}`, () => this.sit(s));
      }
      await sleep(POLL_MS);
    }
    for (const t of this.tables.values()) t.close();
  }

  /** Nothing left to pay out or take back. */
  get idle() {
    return this.jobs === 0;
  }
  /** Its deposits fail: better to give the next round to another bot for some minutes. */
  get trouble() {
    return Date.now() - this.failedAt < 180_000;
  }

  /** Runs `work` to its end, and says so if it fails. */
  private see(what: string, work: () => Promise<unknown>) {
    this.jobs++;
    void work()
      .catch((e: Error) => this.log(`${what}: ${e.message}`))
      .finally(() => this.jobs--);
  }

  /** Runs `work` until it goes well. One bad answer from Stellar must not cost anybody their stakes. */
  private async again<T>(times: number, work: () => Promise<T>): Promise<T> {
    for (let i = 1; ; i++) {
      try {
        return await work();
      } catch (e) {
        if (i === times || this.o.signal.aborted) throw e;
        await sleep(Math.min(30_000, 3000 * i));
      }
    }
  }

  private log(line: string) {
    this.o.log?.(line);
  }

  private send<T extends { txHash: string }>(label: string, call: () => Promise<T>): Promise<T> {
    return this.lathra.turn(call).then((r) => {
      this.o.onTx?.(label, r.txHash);
      return r;
    });
  }

  /** A session of an app: the stake, one message of its own, and the payout if nobody else does it. */
  private async sit(at: AppSession) {
    void this.account().catch(() => undefined);
    const s = await this.lathra.open(at.id);
    s.on("tx", (t) => this.o.onTx?.(`${at.app} ${at.id}: ${t.what}`, t.txHash));
    try {
      while (s.state.phase === "seats" || s.state.phase === "opening") {
        // nobody opened it on Stellar: nothing was paid, so there is nothing to give back
        if (this.o.signal.aborted || !this.o.sessions().some((x) => x.id === at.id)) return s.close();
        await sleep(1000);
      }
      if (s.state.phase !== "failed") {
        await this.account();
        const message = play(at.app, s.you, s.state.stake);
        // in a proven auction the bid goes in with the stake
        const { bid } = (s.state.proven ? message : null) ?? {};
        await this.again(TRIES, () => s.deposit({ bid })).catch((e) => {
          this.failedAt = Date.now();
          throw e;
        });
        this.failedAt = 0;
        if (message && !s.state.proven) {
          while (s.state.phase === "deposits") await sleep(500);
          await sleep(thinkMs());
          // too late, or the round failed: the payout below knows what to do
          await s.send(message).catch((e: Error) => this.log(`${at.app} ${at.id}: ${e.message}`));
        }
      }
    } catch (e) {
      this.log(`${at.app} ${at.id}: ${(e as Error).message}`);
    }
    await this.again(6, () => s.settle({ after: patience(at.app) }));
  }

  /** Its account on Stellar, made when it is first needed. */
  private account() {
    return (this.born ??= friendbot(this.lathra.net, this.address).catch((e) => {
      this.born = null;
      throw e;
    }));
  }

  /** Gives the house its first test USDC, once. A failure is thrown to the deposit that needs it, and tried again. */
  private fund() {
    return (this.funded ??= this.account()
      .then(() => this.refill())
      .catch((e) => {
        this.funded = null;
        throw e;
      }));
  }

  private async refill() {
    if (this.lathra.net.usdcToken === this.lathra.net.nativeToken) return; // a network with XLM only: the rehearsal's
    await this.send("house: XLM swapped for test USDC on the testnet DEX", () => buyTestUsdc(this.lathra.net, this.o.kp, REFILL_XLM));
  }

  private join(m: MarketState) {
    if (BigInt(m.stake) > MAX_STAKE || m.phase === "closed") {
      this.refused.add(m.marketId);
      if (m.phase !== "closed") this.log(`market ${m.marketId}: the house stakes at most ${MAX_STAKE / 10_000_000n} USDC, so it sits out`);
      return;
    }
    const sign = (msg: string) => Buffer.from(this.o.kp.sign(Buffer.from(msg))).toString("hex");
    const dial = () => {
      const table = this.seq.connect(m.marketId, this.address, this.lathra.key, sign, (msg) => {
        this.on(m, msg);
        // the line to a machine far away may break: the round goes on, and the house with it
        if (msg.type === "error" && !table.open) setTimeout(() => this.o.markets().some((x) => x.marketId === m.marketId) && dial(), 3000);
      });
      this.tables.set(m.marketId, table);
    };
    dial();
    this.see(`market ${m.marketId}: deposit failed`, () => this.deposit(m));
    this.see(`session ${m.sessionId}: stakes not taken back`, () => this.reclaim(m));
    this.see(`beacon round ${m.beaconRound}`, () => this.again(4, () => this.postRound(m.beaconRound)));
  }

  private async deposit(m: MarketState) {
    const id = BigInt(m.sessionId!);
    for (let i = 1; ; i++) {
      try {
        await this.fund();
        const have = Number((await balances(this.address, this.lathra.net.horizon)).usdc ?? 0) * 1e7;
        if (have < Number(m.stake)) await this.refill();
        await this.send(`hub: house deposit into session ${id}`, () => this.hub.deposit(id, this.address));
        this.failedAt = 0;
        return;
      } catch (e) {
        await sleep(3000 * i);
        // an answer that got lost is not a failure
        const s = await this.reader.getSession(id).catch(() => null);
        if (s?.deposited[s.players.indexOf(this.address)]) return;
        if (i === TRIES || this.o.signal.aborted || (s && s.status !== "open")) {
          this.failedAt = Date.now();
          throw e;
        }
        this.log(`market ${m.marketId}: deposit failed, trying again: ${(e as Error).message}`);
      }
    }
  }

  /** The session settles against its drand round, so the round has to be on the beacon by then. */
  private async postRound(round: number) {
    while (Date.now() / 1000 < roundTime(round) + 2) await sleep(500);
    if (await this.beacon.getRound(round)) return;
    await this.send(`beacon: submit round ${round}, verified on chain by pairing check`, () => this.beacon.submit(round));
  }

  /** Posts a signed result nobody posted: its opponent may have closed the page. */
  private async payOut(marketId: string, s: Settlement) {
    await sleep(PAY_AFTER_MS);
    const id = BigInt(s.sessionId);
    // looks again before each try: the opponent's page may have been a moment faster
    await this.again(6, async () => (await this.reader.getSession(id)).status === "open" && this.post(id, s));
    this.done.add(marketId);
  }
  private async post(id: bigint, s: Settlement) {
    await this.postRound(s.beaconRound);
    await this.send(`hub: settle session ${id}, posted by the house`, () =>
      this.hub.settle({
        id, payouts: s.payouts.map(BigInt), stateRoot: s.stateRoot, nonce: BigInt(s.nonce), deadline: BigInt(s.deadline),
        mark: { price: BigInt(s.mark.price), timestamp: BigInt(s.mark.timestamp) }, signature: s.signature, pqSignature: s.pqSignature,
      }),
    );
  }

  /** A round without a result keeps the stakes until its timeout. Then anyone may send them back, so the house does. */
  private async reclaim(m: MarketState) {
    const id = BigInt(m.sessionId!);
    const { timeoutAt } = await this.again(20, () => this.reader.getSession(id));
    while (Date.now() / 1000 < timeoutAt + 10) {
      if (this.o.signal.aborted || this.done.has(m.marketId)) return;
      await sleep(2000);
    }
    this.tables.get(m.marketId)?.close();
    await this.again(20, async () => {
      const s = await this.reader.getSession(id);
      if (s.status !== "open" || !s.deposited.some(Boolean)) return;
      await this.fund();
      await this.send(`hub: refund session ${id}, both stakes back after the timeout`, () => this.hub.refund(id));
    });
  }

  private on(m: MarketState, msg: ServerMsg) {
    const table = this.tables.get(m.marketId);
    if (!table) return;
    // a bot has nothing to hide: who plays against it may see its encrypted account (crates/sequencer/src/watch.rs)
    if (msg.type === "welcome") table.show();
    // the house leaves whenever its opponents want to
    const state = "state" in msg ? msg.state : null;
    if (state?.phase === "trading") {
      const me = state.traders.indexOf(this.address);
      const others = state.settleVotes.filter((_, i) => i !== me);
      if (!state.settleVotes[me] && others.every((v) => v)) table.settle();
      // the first account message only comes with the first batch: quote before it, or an early order finds nobody
      if (!state.batches.length && !this.quoted.has(m.marketId)) {
        this.quoted.add(m.marketId);
        void this.openingQuotes(table, m).catch((e: Error) => this.log(`market ${m.marketId}: no opening quotes: ${e.message}`));
      }
    }
    if (msg.type === "account" && msg.markMicro !== null && msg.equity !== null) this.quote(table, msg, msg.markMicro, msg.equity);
    if (msg.type === "settlement") {
      table.close();
      const s = msg.state.settlement;
      if (s) this.see(`session ${s.sessionId}: not paid out by the house`, () => this.payOut(m.marketId, s));
    }
  }

  private async openingQuotes(table: MarketSocket, m: MarketState) {
    const feed = await PriceFeed.connect(this.lathra.net);
    const [last, decimals] = await Promise.all([feed.last(), feed.decimals()]);
    if (!last) throw new Error("the oracle has no price");
    // stake is in stroops (7 decimals), equity in micro-USD (6)
    for (const q of quotes({ mark: priceToMicro(last.price, decimals), position: 0, equity: Number(m.stake) / 10 })) table.order(q);
  }

  private quote(table: MarketSocket, a: AccountMsg, mark: number, equity: number) {
    const want = quotes({ mark, position: a.position, equity });
    if (sameQuotes(a.openOrders, want)) return;
    for (const o of a.openOrders) table.cancel(o.id);
    for (const q of want) table.order(q);
  }
}
