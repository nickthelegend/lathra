/**
 * The proven auction on Stellar testnet, played with the SDK by wallets made here: the bids stay sealed, the contract pays by the proof,
 * and it refuses every other end. Then the two ways it can go wrong: a bidder who never opens their commitment, and an account that is
 * closed before the payout.
 *
 * Needs a running server: `pnpm start` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { Account, Keypair, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import { Lathra, LiveSession, ProvenAuction, TESTNET, balances, commitBid, connect, friendbot, keypairSigner, proofSession, toStroops, type AuctionOnStellar, type End, type Proven, type Settled } from "../../src/index.js";
import { caughtUp, record, sleep } from "./helpers.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
type Said = Record<string, unknown> & { type: string };
interface Seat { kp: Keypair; l: Lathra; s: LiveSession; said: Said[]; proof: Promise<Proven> }

/** One seller and `n - 1` bidders, all of them new. */
async function table(n: number, terms: { stake: number; reserve?: string; seconds?: number }): Promise<Seat[]> {
  const { reserve, ...rest } = terms;
  const seats: Seat[] = [];
  for (let i = 0; i < n; i++) {
    const kp = Keypair.random();
    const l = await connect(kp, { server });
    const s: LiveSession = i ? await l.open(seats[0].s.id) : await l.open("auction", { ...rest, players: [l.address, ...Array<string>(n - 1).fill("free")], params: { item: "One night in the lighthouse", ...(reserve && { reserve }) } });
    expect(s.state.proven).toBe(TESTNET.provenAuction);
    const said: Said[] = [];
    s.on("message", (m) => said.push(m));
    seats.push({ kp, l, s, said, proof: new Promise((ok) => s.on("proof", ok)) });
  }
  return seats;
}
const endOf = (p: Proven): End => ({ winner: p.winner, price: toStroops(p.price), proof: p.proof! });
const adds = (s: AuctionOnStellar) => expect(s.payouts.reduce((a, b) => a + b)).toBe(s.stake * BigInt(s.players.length));

let auction: ProvenAuction;
beforeAll(async () => {
  auction = await ProvenAuction.connect(TESTNET);
});

describe("an auction with a seller and three bidders", () => {
  const BIDS = ["7.1234567", "11.7654321", "3.1415926"];
  let seats: Seat[];
  let done: Settled[];
  let end: End;

  it("takes stakes with commitments, then the bids, and proves the end", async () => {
    seats = await table(4, { stake: 20, reserve: "2" });
    const [seller, ...bidders] = seats;
    await expect(bidders[0].s.deposit()).rejects.toThrow("together with their bid");
    await expect(bidders[0].s.deposit({ bid: "20.5" })).rejects.toThrow("at most the stake");
    await expect(seller.s.deposit({ bid: "1" })).rejects.toThrow("you sell here");
    const paid = await Promise.all(seats.map((x, i) => x.s.deposit(i ? { bid: BIDS[i - 1] } : {})));
    for (const t of paid[0].txs) record(`proven auction ${seller.s.id}: ${t.what}, by the seller`, t.txHash, null);
    paid.slice(1).forEach((p, i) => record(`proven auction ${seller.s.id}: stake and commitment, bidder ${i + 1}`, p.txHash, null));
    const proof = await seller.proof;
    expect(proof).toMatchObject({ winner: 2, price: "7.1234567", payouts: ["27.1234567", "20", "12.8765433", "20"], contract: TESTNET.provenAuction });
    end = endOf(proof);
    // the contract's name for this session, and ours
    expect(await auction.proofSession(seller.s.number)).toBe(proofSession(TESTNET, TESTNET.provenAuction!, seller.s.number));
  }, 240_000);

  it("tells nobody a bid that is not theirs, and Stellar only commitments", async () => {
    for (const [i, bid] of BIDS.entries()) {
      const told = seats.filter((x) => JSON.stringify(x.said).includes(bid));
      expect(told).toHaveLength(i === 0 ? 4 : 1); // 7.1234567 is the price
    }
    const on = await auction.getSession(seats[0].s.number);
    expect(new Set(on.commitments).size).toBe(4);
    const told = await (await fetch(`${server}/apps/auction/sessions/${seats[0].s.id}`)).text();
    expect(BIDS.slice(1).filter((b) => told.includes(b))).toEqual([]);
  });

  it("the contract refuses every other end, asked without a transaction", async () => {
    const { number } = seats[0].s;
    await auction.check(number, end);
    for (const wrong of [{ winner: 1 }, { winner: 3 }, { price: end.price + 1n }, { price: end.price - 1n }, { winner: 0, price: 0n }]) {
      await expect(auction.check(number, { ...end, ...wrong })).rejects.toMatchObject({ code: "ProofRefused" });
    }
  }, 60_000);

  it("pays everybody in one transaction, and once", async () => {
    done = await Promise.all(seats.map((x) => x.s.settle()));
    expect(new Set(done.map((d) => d.txHash)).size).toBe(1);
    expect(done.map((d) => [d.you, d.owed])).toEqual([["27.1234567", "0"], ["20", "0"], ["12.8765433", "0"], ["20", "0"]]);
    record(`proven auction ${seats[0].s.id}: settle by the proof, 4 payouts`, done[0].txHash, done[0].payouts);
    await caughtUp();
    expect(Number((await balances(seats[2].l.address)).xlm)).toBeLessThan(9_993);
    await expect(seats[1].l.auction!.settle(seats[0].s.number, end)).rejects.toMatchObject({ code: "SessionNotOpen" });
    // still there to be asked
    await auction.check(seats[0].s.number, end);
    await expect(auction.check(seats[0].s.number, { ...end, winner: 3 })).rejects.toMatchObject({ code: "ProofRefused" });
  }, 120_000);
});

describe("when something goes wrong", () => {
  // Stellar opens a closed account again when 1 XLM or more is paid to it. Less than that can't be paid
  it("a closed account that can't be paid holds up nobody, and gets its money when it is back", async () => {
    const seats = await table(3, { stake: 10 });
    await Promise.all(seats.map((x, i) => x.s.deposit(i ? { bid: 10.5 - i / 2 } : {})));
    const [seller, winner, loser] = seats;
    await seller.proof;
    // the winner's account goes: everything that is left in it goes to the seller
    const node = new rpc.Server(TESTNET.rpcUrl);
    const from = await node.getAccount(winner.l.address);
    const tx = new TransactionBuilder(new Account(from.accountId(), from.sequenceNumber()), { fee: "1000", networkPassphrase: TESTNET.passphrase })
      .addOperation(Operation.accountMerge({ destination: seller.l.address })).setTimeout(60).build();
    tx.sign(winner.kp);
    const { hash } = await node.sendTransaction(tx);
    expect((await node.pollTransaction(hash, { attempts: 30 })).status).toBe("SUCCESS");
    record(`proven auction ${seller.s.id}: a bidder closes their account`, hash, null);
    const out = await seller.s.settle();
    expect(out).toMatchObject({ payouts: ["19.5", "0.5", "10"], refunded: false, owed: "0" });
    record(`proven auction ${seller.s.id}: settle, one account is closed`, out.txHash, out.payouts);
    const on = await auction.getSession(seller.s.number);
    expect([on.status, on.owed]).toEqual(["settled", [0n, 5_000_000n, 0n]]);
    adds(on);
    // back again
    await friendbot(TESTNET, winner.l.address);
    await sleep(3000);
    const { amount, txHash } = await winner.l.claim(seller.s.id);
    expect(amount).toBe("0.5");
    record(`proven auction ${seller.s.id}: claim, by the one who was closed`, txHash, amount);
    await expect(winner.l.claim(seller.s.id)).rejects.toMatchObject({ code: "NothingToClaim" });
    for (const x of [winner, loser]) x.s.close();
  }, 300_000);

  it("a bidder who never opens their commitment: everybody has the stake back", async () => {
    const seats = await table(3, { stake: 5, seconds: 60 });
    const [seller, good, bad] = seats;
    const { number, id } = seller.s;
    // `bad` puts in a commitment by itself, without this SDK's session telling the machine what is in it
    const own = await ProvenAuction.connect(TESTNET, keypairSigner(bad.kp, TESTNET.passphrase));
    await friendbot(TESTNET, bad.l.address);
    await Promise.all([seller.s.deposit(), good.s.deposit({ bid: 3 }), own.newSession(number).catch(() => sleep(8000)).then(() => own.join(number, bad.l.address, commitBid("00".repeat(32), 2, { bid: 1n, blinding: "11".repeat(32).replace(/^11/, "00") })))]);
    const outs = await Promise.all([seller.s.settle(), good.s.settle()]);
    for (const out of outs) expect(out).toMatchObject({ refunded: true, payouts: ["5", "5", "5"], you: "5", proven: null });
    record(`proven auction ${id}: refund, a bid was never opened`, outs[0].txHash, outs[0].payouts);
    adds(await auction.getSession(number));
    bad.s.close();
  }, 400_000);
});

describe("with this server's bots", () => {
  it("sells to one of two bidders", async () => {
    const me = await connect(Keypair.random(), { server });
    const s = await me.open("auction", { players: ["bot", me.address, "bot"], stake: 10, params: { item: "A print" } });
    await s.deposit({ bid: "9.5" }); // a bot bids 9 at most
    const { proven, txHash, payouts } = await s.settle();
    expect(proven!.winner).toBe(1);
    expect(Number(proven!.price)).toBeGreaterThanOrEqual(2);
    record(`proven auction ${s.id}: settle, one person and two bots`, txHash, payouts);
  }, 240_000);
});
