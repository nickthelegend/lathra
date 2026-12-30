/**
 * One sealed round from this wallet's seat: an auction, or the tender of examples/tender. It plays by itself from the moment it is opened:
 * the stake, the sealed amount, the wait for the others. Only the payout waits for `settle`, because an agent may want to look at it first.
 */
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { appAddress, connect, deploy, toStroops, txUrl, type Lathra, type LiveSession, type Proven, type Settled, type Terms } from "../../sdk/src/index.js";

export type Kind = "auction" | "tender";
const WASM = new Uint8Array(readFileSync(new URL("../../../apps/web/public/tender.wasm", import.meta.url)));
/** Its address says which program it is: the sha256 of examples/tender, compiled. */
export const TENDER = appAddress("tender", WASM);
export const appOf = (kind: Kind) => (kind === "auction" ? "auction" : TENDER);
export const kindOf = (app: string): Kind | null => (app === "auction" ? "auction" : app === TENDER ? "tender" : null);

/** After its last message a round has two minutes on Stellar. Nobody asked for the payout by then? It pays itself while there is time. */
const PATIENCE = 75;
/** Words of a stranger, shown to an agent: one short line, and no more than that. */
export const strangers = (x: unknown): string | null => (typeof x === "string" ? x.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, 80) : null);

/** What an amount has to be, said before anything is sent. */
export function checked(kind: Kind, amount: string, stake: string): string {
  const n = toStroops(amount);
  if (n > toStroops(stake)) throw new Error(`${amount} is more than the stake: everybody puts in ${stake} test XLM, and the price comes out of it`);
  if (kind === "tender" && n === 0n) throw new Error("an offer in a tender is more than 0");
  return amount;
}

/** Opens a round at the server, and hands it the tender's program if it doesn't have it. */
export async function open(l: Lathra, kind: Kind, terms: Terms): Promise<LiveSession> {
  return l.open(appOf(kind), terms).catch(async (e: Error) => {
    if (kind !== "tender" || !e.message.includes("doesn't have this app")) throw e;
    await deploy(WASM, { name: "tender", server: l.server });
    return l.open(TENDER, terms);
  });
}

/**
 * Seats that are ours, too, and say so: wallets made here for the offers in a tender, or for its buyer. The auction has the server's bots.
 * They are taken one after the other, so that each gets the one we mean; then they all pay in and offer by themselves.
 */
export async function testWallets(id: string, server: string, offers: (string | null)[]): Promise<{ seats: number[]; played: Promise<unknown> }> {
  const all: { s: LiveSession; offer: string | null }[] = [];
  for (const offer of offers) all.push({ s: await (await connect(Keypair.random(), { server })).open(id), offer });
  const played = Promise.all(all.map(async ({ s, offer }) => {
    await s.deposit();
    if (offer) await s.send({ price: offer });
    s.close(); // whoever pays out pays every seat
  }));
  played.catch(() => undefined); // said by the round, once there is one
  return { seats: all.map(({ s }) => s.you), played };
}

export class Round {
  readonly id: string;
  private step = "waiting for the other seats";
  private bad: string | null = null;
  private due = Infinity;
  private end: Settled | null = null;
  private proven: Proven | null = null;
  private given: { seat: number; price: string } | null = null;
  private payouts: string[] | null = null;
  private readonly txs: { what: string; url: string }[] = [];
  private readonly changed = new Set<() => void>();
  /** resolves when nothing more happens */
  private readonly over: Promise<void>;

  /** what a test wallet of ours ran into */
  private trouble: string | null = null;

  /** `mine`: null for whoever sells or buys. `ours`: seats that are this program's own test wallets. */
  constructor(readonly l: Lathra, readonly s: LiveSession, readonly kind: Kind, readonly mine: string | null, private readonly ours?: Awaited<ReturnType<typeof testWallets>>) {
    this.id = s.id;
    ours?.played.catch((e: Error) => ((this.trouble = e.message), this.tell()));
    s.on("state", () => this.tell());
    s.on("tx", (t) => (this.txs.push({ what: t.what, url: txUrl(l.net, t.txHash) }), this.tell()));
    s.on("message", (m) => { if (m.type === "given") this.given = { seat: Number(m.seat), price: String(m.price) }; });
    s.on("proof", (p) => (this.proven = p, this.signed(p.payouts)));
    s.on("result", (r) => this.signed(r.payouts));
    this.over = this.play().catch((e: Error) => void ((this.bad = e.message), this.tell()));
  }
  private tell() {
    for (const f of this.changed) f();
  }
  private at(step: string) {
    this.step = step;
    this.tell();
  }
  private signed(payouts: string[]) {
    this.payouts = payouts;
    this.due = Math.min(this.due, Date.now() + PATIENCE * 1000);
    this.at("finished, not paid out yet");
  }
  private async play() {
    const sealed = this.s.state.proven;
    await this.s.deposit(sealed && this.mine ? { bid: this.mine } : {});
    if (!sealed && this.mine) await this.s.send(this.kind === "auction" ? { bid: this.mine } : { price: this.mine });
    if (!this.payouts) this.at("your part is in, waiting for the others and for the end");
    this.end = await this.s.settle({ after: () => (Date.now() < this.due ? Infinity : 0) });
    this.at(this.end.refunded ? "sent back: every stake is with its owner again" : "paid out");
  }

  get finished() {
    return this.end !== null || this.bad !== null;
  }
  get failed() {
    return this.bad;
  }
  /** Pay out as soon as there is something to pay. */
  pay() {
    this.due = 0;
  }
  /** Waits until something is different, or for so long. */
  change(ms: number): Promise<void> {
    if (this.finished) return Promise.resolve();
    return new Promise((ok) => {
      const done = () => (clearTimeout(t), this.changed.delete(done), ok());
      const t = setTimeout(done, ms);
      this.changed.add(done);
    });
  }
  async ended(ms: number): Promise<void> {
    let t: NodeJS.Timeout | undefined;
    await Promise.race([this.over, new Promise((ok) => (t = setTimeout(ok, ms)))]);
    clearTimeout(t);
  }

  /** The result as everybody may know it. An auction names its winner in the proof, a tender in the app's last words. */
  private get outcome() {
    if (this.end?.refunded) return null;
    if (this.proven) return this.proven.winner ? { winner: this.proven.winner, price: this.proven.price } : null;
    return this.given && { winner: this.given.seat, price: this.given.price };
  }
  /** What is known here, for an agent to read. */
  look() {
    const { state: st, you } = this.s;
    const seat = (i: number) => {
      const p = st.players[i]!;
      return p.you ? "you" : p.bot ? "a bot of the server" : this.ours?.seats.includes(i) ? "a test wallet of this program" : p.address ? "somebody with the id" : "free";
    };
    const won = this.outcome;
    return {
      id: this.id,
      kind: this.kind,
      what_as_its_opener_wrote_it: strangers(st.params[this.kind === "auction" ? "item" : "job"]),
      status: this.bad ? `stopped: ${this.bad}` : st.phase === "seats" ? "waiting for the other seats" : this.step,
      ...(this.trouble && !this.finished && { trouble: `a test wallet: ${this.trouble}. If the round can't go on, every stake comes back when its time is over` }),
      your_seat: you,
      your_amount: this.mine,
      stake: `${st.stake} test XLM from each seat`,
      seats: st.players.map((p, i) => ({ seat: i, who: seat(i), role: i ? (this.kind === "auction" ? "bids" : "offers") : this.kind === "auction" ? "sells" : "buys", paid_in: p.paid })),
      winner: won ? { seat: won.winner, who: seat(won.winner), price: `${won.price} test XLM` } : null,
      payouts: this.end?.payouts ?? this.payouts,
      paid_out: this.end && this.end.txHash ? txUrl(this.l.net, this.end.txHash) : null,
      settled_by: this.payouts || this.end ? (this.end?.refunded ? "a refund" : st.proven ? "a zero-knowledge proof that the contract checked" : "the server's signature: nothing proves that the amounts were compared right") : null,
      transactions: this.txs,
    };
  }
}
export type Look = ReturnType<Round["look"]>;
