import { Keypair } from "@stellar/stellar-sdk";
import {
  BeaconContract, TESTNET, friendbot, futureRound, keypairSigner, openBids, openTender, readTender,
  roundTime, sealBid, settleTender, toStroops, type Opening, type Signer, type TenderState,
} from "@lathra/sdk";

export const JOB = "A school needs 200 chairs.";
export interface TenderDemo {
  status: string;
  id?: bigint;
  state?: TenderState;
  names: Record<string, string>;
  prices?: Opening[];
  links: { step: string; hash: string }[];
  paid?: boolean;
}

async function wallet() {
  const kp = Keypair.random();
  await friendbot(TESTNET, kp.publicKey());
  return keypairSigner(kp, TESTNET.passphrase, () => {});
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(signer: Signer, at: bigint) {
  await wait(Math.max(0, Number(at) * 1000 - Date.now()));
  const beacon = await BeaconContract.connect(TESTNET, signer);
  for (let i = 0; i < 30; i++) {
    if (roundTime(Number(await beacon.currentRound())) >= Number(at)) return;
    await wait(2000);
  }
  throw new Error("Stellar’s clock is behind. Please retry.");
}

// One browser owns all four disposable accounts. No server receives a price.
// Keep the buyer in the closure for retries, never in React state or storage.
export function tenderDemo(update: (s: TenderDemo) => void) {
  let view: TenderDemo = { status: "Funding test wallets", links: [], names: {} };
  const show = (next: Partial<TenderDemo>) => update(view = { ...view, ...next });
  const link = (step: string, hash: string) => show({ links: [...view.links, { step, hash }] });
  let buyer: Signer;
  async function finish() {
    const id = view.id!;
    let t = await readTender(id);
    show({ state: t });
    if (!t.settled && Date.now() < Number(t.close) * 1000) {
      show({ status: "Waiting for drand" });
      await until(buyer, t.release);
      show({ status: "Checking drand’s signature" });
      await openBids(buyer, id, {
        revealed: (prices) => show({ prices, status: "Stellar is checking each price" }),
        sent: (step, hash, bidder) => link(step === "beacon" ? "Round" : "Open · " + (view.names[bidder!] ?? bidder!.slice(0, 8)), hash),
      });
      t = await readTender(id);
      show({ state: t, status: "Waiting for settlement" });
    }
    if (!t.settled) {
      await until(buyer, t.close);
      show({ status: "Settling on Stellar" });
      link("Settlement", (await settleTender(buyer, id)).txHash);
      t = await readTender(id);
    }
    if (!t.settled) throw new Error("Stellar hasn’t confirmed settlement yet.");
    const winner = t.winner && (view.names[t.winner] ?? t.winner.slice(0, 8));
    const paid = !!t.winner && !t.owed.some(([who]) => who === t.winner);
    show({ state: t, paid, prices: t.bids.flatMap((b) => b.price == null ? [] : [{ bidder: b.bidder, price: b.price }]),
      status: !t.winner ? "No eligible price" : !paid ? "Winner can claim payment" : winner === "You" ? "You got paid" : winner + " got paid" });
  }
  async function start(price: string) {
    show({});
    const [school, you, a, b] = await Promise.all([wallet(), wallet(), wallet(), wallet()]);
    buyer = school;
    const names = { [you.publicKey]: "You", [a.publicKey]: "Wallet A", [b.publicKey]: "Wallet B" };
    show({ names, status: "Locking the school’s budget" });
    const deposit = toStroops("1");
    const { result: id, txHash } = await openTender(buyer, { job: JOB, round: futureRound(90), budget: toStroops("20"), deposit, window: 90 });
    link("Budget", txHash);
    show({ id, status: "Sealing prices" });
    show({ state: await readTender(id) });
    // Stagger writes to the same ledger entry so each simulation sees the preceding bid.
    for (const bidder of [you, a, b]) {
      const offer = bidder === you ? price : String(3 + Math.floor(Math.random() * 19) / 2);
      link("Seal · " + names[bidder.publicKey], (await sealBid(bidder, id, toStroops(offer), deposit)).txHash);
      show({ state: await readTender(id) });
    }
    await finish();
  }
  return { start, finish };
}
