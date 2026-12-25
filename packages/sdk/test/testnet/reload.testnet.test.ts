/**
 * A bidder's page that is loaded anew at every step of a proven auction, and one whose connection breaks while the stake is on its way. The
 * secret of a bid lives only on the bidder's device, so losing it would end the auction in a refund. Real server, real Stellar; what is
 * played here is the browser: its memory, and a new copy of the SDK for every page.
 *
 * Needs a running server: `pnpm start` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ProvenAuction, TESTNET, commitBid, connect, friendbot, keypairSigner, proofSession, secretBid, toStroops, type LiveSession, type Proven } from "../../src/index.js";
import { record, sleep } from "./helpers.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
type Sdk = typeof import("../../src/index.js");
interface Page { sdk: Sdk; s: LiveSession; said: { type: string }[]; errors: Error[]; proof: Promise<Proven> }

beforeAll(() => {
  const memory = new Map<string, string>();
  vi.stubGlobal("document", {});
  vi.stubGlobal("localStorage", { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) });
  return () => vi.unstubAllGlobals();
});
afterEach(() => void vi.restoreAllMocks());

/** The session on a page of its own: nothing is left of an earlier one but what the browser keeps. `first`: before the session is opened. */
async function page(kp: Keypair, id: string, first?: (sdk: Sdk) => void): Promise<Page> {
  vi.resetModules();
  const sdk: Sdk = await import("../../src/index.js");
  first?.(sdk);
  const s = await (await sdk.connect(kp, { server })).open(id);
  const p: Omit<Page, "proof"> = { sdk, s, said: [], errors: [] };
  s.on("message", (m) => p.said.push(m as { type: string }));
  s.on("error", (e) => p.errors.push(e));
  return { ...p, proof: new Promise((ok) => s.on("proof", ok)) };
}
const seller = async (free: number) => {
  const l = await connect(Keypair.random(), { server });
  return l.open("auction", { players: [l.address, ...Array<string>(free).fill("free")], stake: 10, params: { item: "A sextant" }, seconds: 300 });
};
const reached = (s: LiveSession, ok: () => boolean) => vi.waitFor(() => expect(ok()).toBe(true), { timeout: 60_000, interval: 200 });

describe("a bidder's page that is loaded anew", () => {
  it("at every step: the bid counts once, and no page says anything is wrong", async () => {
    const auction = await ProvenAuction.connect(TESTNET);
    const a = await seller(2);
    const bob = Keypair.random();
    const pages: Page[] = [];
    const next = async (first?: (sdk: Sdk) => void) => {
      pages.at(-1)?.s.close();
      pages.push(await page(bob, a.id, first));
      return pages.at(-1)!;
    };
    const told = (p: Page) => p.said.filter((m) => m.type === "taken").length;

    // the stake is in; nobody else's is
    const one = await next();
    const cat = Keypair.random();
    const c = await (await connect(cat, { server })).open(a.id);
    const open = a.deposit();
    const paid = await one.s.deposit({ bid: 7 });
    expect(paid).toMatchObject({ bid: "7" });
    await open;
    const { commitment } = one.s;
    expect((await auction.getSession(a.number)).commitments[1]).toBe(commitment);

    // the page asks again without a bid: the same transaction, the same bid
    const two = await next();
    expect(await two.s.deposit()).toMatchObject({ txHash: paid.txHash, bid: "7" });
    expect(two.s.commitment).toBe(commitment);
    expect(told(two)).toBe(0);

    // the other bidder pays in by hand and keeps their bid back for now
    await friendbot(TESTNET, cat.publicKey());
    const secret = secretBid(toStroops("4"));
    await (await ProvenAuction.connect(TESTNET, keypairSigner(cat, TESTNET.passphrase))).join(a.number, cat.publicKey(), commitBid(proofSession(TESTNET, TESTNET.provenAuction!, a.number), 2, secret));
    await reached(two.s, () => told(two) === 1);

    // the bid is with the machine: a new page sends it again, and the machine knows it
    const three = await next();
    await reached(three.s, () => three.s.commitment === commitment);
    await sleep(4000);
    expect([told(three), three.s.state.phase]).toEqual([1, "running"]);

    // the last bid comes in, and the page is loaded anew while the proof is made
    await c.send({ bid: "4", blinding: secret.blinding });
    const four = await next();
    await reached(four.s, () => four.s.state.phase === "signed");

    // the proof is there already, and Stellar's RPC does not answer the first two times
    const five = await next((sdk) => {
      const down = () => Promise.reject(new sdk.LathraError("Rpc", "fetch failed"));
      vi.spyOn(sdk.ProvenAuction.prototype, "check").mockImplementationOnce(down).mockImplementationOnce(down);
    });
    expect(await five.proof).toMatchObject({ winner: 1, price: "4", payouts: ["14", "6", "10"] });
    const done = await five.s.settle({ after: 0 });
    expect(done).toMatchObject({ refunded: false, you: "6" });

    // and after the payout
    const six = await next();
    expect(await six.s.settle()).toMatchObject({ refunded: false, you: "6", txHash: done.txHash });
    expect(pages.map((p) => p.errors.map(String))).toEqual(pages.map(() => []));
    record(`proven auction ${a.id}: settle, a bidder's page was loaded anew five times`, done.txHash, done.payouts);
    a.close();
    c.close();
  }, 300_000);
});

describe("a connection that breaks while the stake is on its way", () => {
  it("three tries with three bids: the one that landed counts, and the page still knows its secret", async () => {
    const a = await seller(1);
    const bob = Keypair.random();
    const one = await page(bob, a.id);
    const open = a.deposit();
    await open;
    // the transaction gets there, and the answer doesn't come back
    const { sendTransaction } = rpc.Server.prototype;
    const lost = vi.spyOn(rpc.Server.prototype, "sendTransaction").mockImplementationOnce(async function (this: rpc.Server, tx) {
      await sendTransaction.call(this, tx);
      throw new Error("socket hang up");
    });
    await expect(one.s.deposit({ bid: 7 })).rejects.toThrow("socket hang up");
    expect(lost).toHaveBeenCalled();
    // at once with another bid: the first one is not in a ledger yet, or just now
    const again = await one.s.deposit({ bid: 8 }).catch((e: Error) => e);
    if (!(again instanceof Error)) expect(again.bid).toBe("7");
    // and once more on a new page
    one.s.close();
    const two = await page(bob, a.id);
    const paid = await two.s.deposit({ bid: 9 });
    expect(paid.bid).toBe("7");
    const { proven, refunded, txHash, payouts } = await two.s.settle({ after: 0 });
    expect([refunded, proven?.winner, proven?.price]).toEqual([false, 1, "0"]);
    expect(two.errors).toEqual([]);
    record(`proven auction ${a.id}: settle, a stake whose answer was lost, tried again with other bids`, txHash, payouts);
    a.close();
  }, 300_000);
});
