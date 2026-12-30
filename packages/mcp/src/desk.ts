/** Everything the tools share: one throwaway wallet, one line to the server, the rounds this wallet is in. */
import { randomInt } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, friendbot, keypairSigner, checkRandom, connect, contractUrl, roundTime, txUrl, usualServer, type Lathra, type RandomNumber } from "../../sdk/src/index.js";
import { Round, checked, kindOf, open, strangers, testWallets, type Kind } from "./round.js";

/** Clients give a tool about a minute. What takes longer goes on here, and the answer says to call again. */
export const WAIT = 45_000;
/** Between 3 and 12, in halves. */
const anyOffer = () => String(randomInt(6, 25) / 2);

export class Desk {
  private readonly wallet = Keypair.random();
  readonly server = usualServer();
  private line: Promise<Lathra> | null = null;
  private readonly rounds = new Map<string, Round>();
  /** draws that a call didn't wait for */
  private readonly draws = new Map<string, Promise<RandomNumber>>();

  private funded?: Promise<void>;
  async tenderSigner() {
    // The quicknet tender needs no connection to the session server.
    await (this.funded ??= friendbot(TESTNET, this.address).catch((e) => {
      this.funded = undefined;
      throw e;
    }));
    return keypairSigner(this.wallet, TESTNET.passphrase);
  }

  get address() {
    return this.wallet.publicKey();
  }
  connect(): Promise<Lathra> {
    return (this.line ??= connect(this.wallet, { server: this.server }).catch((e: unknown) => {
      this.line = null;
      throw e;
    }));
  }

  async random(min: number, max: number) {
    const key = `${min}-${max}`;
    const draw = this.draws.get(key) ?? (await this.connect()).random({ min, max });
    this.draws.set(key, draw);
    draw.catch(() => undefined).finally(() => this.draws.get(key) === draw && this.draws.delete(key));
    let t: NodeJS.Timeout | undefined;
    const got = await Promise.race([draw, new Promise<null>((ok) => (t = setTimeout(ok, WAIT, null)))]).finally(() => clearTimeout(t));
    if (!got) return null;
    const { number, id, txs } = got;
    return { number, id, transactions: Object.fromEntries(Object.entries(txs).map(([what, tx]) => [what, tx && txUrl(TESTNET, tx)])) };
  }
  /** From Stellar and drand alone: the server isn't asked. */
  async check(id: string, min: number, max: number) {
    const r = await checkRandom(id.toLowerCase(), { min, max });
    return { number: r.number, drawn_by: r.caller, drand_round: r.round, round_came_out: new Date(roundTime(r.round) * 1000).toISOString(), contract: contractUrl(TESTNET, TESTNET.vrf!) };
  }

  /** This wallet sells in an auction, or buys in a tender. */
  async open(o: { kind: Kind; what: string; others: "free" | "test"; seats: number; stake: string; reserve?: string }): Promise<Round> {
    if (o.reserve && o.kind === "tender") throw new Error("only an auction has a reserve");
    if (o.reserve) checked("auction", o.reserve, o.stake);
    const l = await this.connect();
    const bots = o.kind === "auction" && o.others === "test";
    const params = o.kind === "auction" ? { item: o.what, ...(o.reserve && { reserve: o.reserve }) } : { job: o.what };
    const s = await open(l, o.kind, { players: [l.address, ...Array<string>(o.seats).fill(bots ? "bot" : "free")], stake: o.stake, params });
    const ours = o.others === "test" && !bots ? await testWallets(s.id, this.server, Array.from({ length: o.seats }, anyOffer)) : undefined;
    return this.keep(new Round(l, s, o.kind, null, ours));
  }
  /** A bid in an auction or an offer in a tender: in somebody's, by its id, or in a new one against test wallets. */
  async bid(o: { id?: string; kind: Kind; amount: string }): Promise<Round> {
    const stake = "20";
    if (!o.id) checked(o.kind, o.amount, stake);
    const known = o.id && this.rounds.get(o.id);
    if (known) throw new Error(known.mine ? "your amount is in already, and it is final" : "you opened this round, so you don't bid in it");
    const l = await this.connect();
    if (o.id) {
      const { app, stake, token } = await this.terms(o.id);
      const kind = kindOf(app);
      if (!kind) throw new Error("this id is another app's round, and this tool knows auctions and tenders only");
      if (token !== "XLM" && token !== TESTNET.nativeToken) throw new Error("this round isn't played in test XLM");
      checked(kind, o.amount, stake);
      const s = await l.open(o.id, { stake });
      if (s.you === 0) throw new Error(`the seat that ${kind === "auction" ? "sells" : "buys"} is still free in this round, and whoever comes next would get it. Nothing was paid`);
      return this.keep(new Round(l, s, kind, o.amount));
    }
    if (o.kind === "auction") return this.keep(new Round(l, await open(l, "auction", { players: ["bot", l.address, "bot", "bot"], stake, params: { item: "A practice lantern", reserve: "1" } }), "auction", o.amount));
    const s = await open(l, "tender", { players: ["free", l.address, "free", "free"], stake, params: { job: "Practice: 200 chairs for a school" } });
    return this.keep(new Round(l, s, "tender", o.amount, await testWallets(s.id, this.server, [null, anyOffer(), anyOffer()])));
  }
  round(id: string): Round {
    const r = this.rounds.get(id);
    if (r) return r;
    throw new Error("this program isn't in a round with that id. It forgets them when it ends");
  }
  /** What anybody may see of a round before they take a seat in it. */
  private async terms(id: string) {
    const res = await fetch(`${this.server}/sessions/${id}`, { signal: AbortSignal.timeout(15_000) }).catch(() => {
      throw new Error("Lathra's server doesn't answer");
    });
    if (res.status === 404) throw new Error("the server doesn't know a round with that id");
    if (!res.ok) throw new Error(`Lathra's server answers ${res.status}`);
    const { app, stake, token } = (await res.json()) as { app: string; stake: string; token: string };
    return { app, stake: strangers(String(stake))!, token };
  }
  private keep(r: Round) {
    this.rounds.set(r.id, r);
    return r;
  }
}
