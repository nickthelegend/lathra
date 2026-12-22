/**
 * The house trader of the practice venue: a labelled bot with its own testnet
 * account, so one person can finish a round alone. It has no shortcut into the
 * matching engine: it deposits the same USDC, sends sealed orders over the same
 * socket, and can lose. It also posts drand rounds to the beacon. It sends
 * nothing until someone opens a round against it.
 */
import type { Keypair } from "@stellar/stellar-sdk";
import {
  BeaconContract,
  PriceFeed,
  SequencerClient,
  SessionHub,
  TESTNET,
  balances,
  buyTestUsdc,
  friendbot,
  keypairSigner,
  practiceNet,
  priceToMicro,
  roundTime,
  type AccountMsg,
  type MarketSocket,
  type MarketState,
  type ServerMsg,
} from "../../../packages/sdk/src/index.js";
import { Buffer } from "node:buffer";
import { quotes, sameQuotes } from "./quotes.js";

/** The most the house puts into one market: 200 USDC, in stroops. */
export const MAX_STAKE = 2_000_000_000n;
/** XLM swapped for USDC whenever the house runs low. */
const REFILL_XLM = "1000";
const POLL_MS = 1500;

export interface HouseOptions {
  kp: Keypair;
  sequencerUrl: string;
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
  /** one account, one sequence number: transactions go out one at a time */
  private queue: Promise<unknown> = Promise.resolve();
  /** test XLM and the first swap to USDC, started by the first market; deposits wait for it */
  private funded: Promise<void> | null = null;

  private constructor(
    private readonly o: HouseOptions,
    private readonly hub: SessionHub,
    private readonly beacon: BeaconContract,
    private readonly orderKey: string,
  ) {
    this.address = o.kp.publicKey();
    this.seq = new SequencerClient(o.sequencerUrl);
  }

  /** Connects to the venue. Only reads: the house has no account on the ledger until its first market. */
  static async open(o: HouseOptions): Promise<House> {
    const net = practiceNet(TESTNET);
    // a fee the house cannot pay: it gets more test XLM first, at most four times (packages/sdk/src/top-up.ts)
    const signer = keypairSigner(o.kp, net.passphrase, (now) => now && o.log?.("the house is getting more test XLM"));
    const status = await new SequencerClient(o.sequencerUrl).status();
    if (status.venue !== "practice") {
      throw new Error("the house only plays on the unattested practice venue");
    }
    const [hub, beacon] = await Promise.all([SessionHub.connect(net, signer), BeaconContract.connect(net, signer)]);
    return new House(o, hub, beacon, status.orderKey!);
  }

  /** Joins every market that names the house, until aborted. */
  async run(): Promise<void> {
    while (!this.o.signal.aborted) {
      try {
        for (const m of await this.seq.practiceMarkets(this.address)) {
          // the market exists before its session does: buy the USDC while the player opens it
          if (m.phase !== "closed") void this.fund().catch(() => undefined);
          if (m.sessionId && !this.tables.has(m.marketId) && !this.refused.has(m.marketId)) this.join(m);
        }
      } catch (e) {
        if (!this.o.signal.aborted) this.log(`waiting for the sequencer: ${(e as Error).message}`);
      }
      await sleep(POLL_MS);
    }
    for (const t of this.tables.values()) t.close();
  }

  private log(line: string) {
    this.o.log?.(line);
  }

  private send<T extends { txHash: string }>(label: string, call: () => Promise<T>): Promise<T> {
    const next = this.queue.then(call).then((r) => {
      this.o.onTx?.(label, r.txHash);
      return r;
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Gives the house its account and its first test USDC, once. A failure is thrown to the deposit that needs it, and tried again. */
  private fund() {
    return (this.funded ??= friendbot(TESTNET, this.address)
      .then(() => this.refill())
      .catch((e) => {
        this.funded = null;
        throw e;
      }));
  }

  private async refill() {
    await this.send("house: XLM swapped for test USDC on the testnet DEX", () => buyTestUsdc(TESTNET, this.o.kp, REFILL_XLM));
  }

  private join(m: MarketState) {
    if (BigInt(m.stake) > MAX_STAKE || m.phase === "closed") {
      this.refused.add(m.marketId);
      if (m.phase !== "closed") this.log(`market ${m.marketId}: the house stakes at most ${MAX_STAKE / 10_000_000n} USDC, so it sits out`);
      return;
    }
    const sign = (msg: string) => Buffer.from(this.o.kp.sign(Buffer.from(msg))).toString("hex");
    const table = this.seq.connect(m.marketId, this.address, this.orderKey, sign, (msg) => this.on(m, msg));
    this.tables.set(m.marketId, table);
    void this.deposit(m).catch((e: Error) => this.log(`market ${m.marketId}: deposit failed: ${e.message}`));
    void this.postRound(m.beaconRound).catch((e: Error) => this.log(`beacon round ${m.beaconRound}: ${e.message}`));
  }

  private async deposit(m: MarketState) {
    await this.fund();
    const have = Number((await balances(this.address)).usdc ?? 0) * 1e7;
    if (have < Number(m.stake)) await this.refill();
    await this.send(`practice hub: house deposit into session ${m.sessionId}`, () => this.hub.deposit(BigInt(m.sessionId!), this.address));
  }

  /** The session settles against its drand round, so the round has to be on the beacon by then. */
  private async postRound(round: number) {
    while (Date.now() / 1000 < roundTime(round) + 2) await sleep(500);
    if (await this.beacon.getRound(round)) return;
    await this.send(`beacon: submit round ${round}, verified on chain by pairing check`, () => this.beacon.submit(round));
  }

  private on(m: MarketState, msg: ServerMsg) {
    const table = this.tables.get(m.marketId);
    if (!table) return;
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
    if (msg.type === "settlement") table.close();
  }

  private async openingQuotes(table: MarketSocket, m: MarketState) {
    const feed = await PriceFeed.connect(TESTNET);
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
