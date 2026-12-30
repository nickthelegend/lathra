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

// Opening and settlement need no bidder or buyer signature. A reload can
// use a fresh fee account. Prices and account secrets never go into storage.
const KEPT = "lathra.open-tender." + TESTNET.openTender;
export function savedTender(): TenderDemo | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEPT) ?? "null");
    if (!saved || !/^\d{1,20}$/.test(saved.id) || BigInt(saved.id) >= 2n ** 64n || !Array.isArray(saved.links)) return;
    return { id: BigInt(saved.id), names: saved.names, links: saved.links, status: "Reading the tender" };
  } catch { return; }
}
export const forgetTender = () => sessionStorage.removeItem(KEPT);

export function tenderDemo(update: (s: TenderDemo) => void, saved?: TenderDemo) {
  let view: TenderDemo = saved ?? { status: "Funding test wallets", links: [], names: {} };
  let active = true;
  const show = (next: Partial<TenderDemo>) => {
    if (!active) throw new Error("You left this tender.");
    view = { ...view, ...next };
    update(view);
    const { id, names, links } = view;
    if (id != null) sessionStorage.setItem(KEPT, JSON.stringify({ id: String(id), names, links }));
  };
  const link = (step: string, hash: string) => show({ links: [...view.links, { step, hash }] });
  let buyer: Signer | undefined;
  async function finish() {
    const id = view.id!;
    let t = await readTender(id);
    show({ state: t });
    if (!t.settled) buyer ??= await wallet();
    if (!t.settled && Date.now() < Number(t.close) * 1000) {
      if (Date.now() < Number(t.release) * 1000) show({ status: "No key exists yet" });
      await until(buyer!, t.release);
      show({ status: "The key is out" });
      await openBids(buyer!, id, {
        revealed: (prices) => show({ prices, status: "Stellar is checking each price" }),
        sent: (step, hash, bidder) => link(step === "beacon" ? "Round" : "Open · " + (view.names[bidder!] ?? bidder!.slice(0, 8)), hash),
      });
      t = await readTender(id);
      show({ state: t, status: "Waiting for settlement" });
    }
    if (!t.settled) {
      await until(buyer!, t.close);
      show({ status: "Settling on Stellar" });
      link("Settlement", (await settleTender(buyer!, id)).txHash);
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
    const names = { [you.publicKey]: "You", [a.publicKey]: "Bot 1", [b.publicKey]: "Bot 2" };
    show({ names, status: "Locking the school’s budget" });
    const deposit = toStroops("1");
    const { result: id, txHash } = await openTender(buyer, { job: JOB, round: futureRound(90), budget: toStroops("20"), deposit, window: 90 });
    show({ id, status: "Sealing prices", links: [{ step: "Budget", hash: txHash }] });
    show({ state: await readTender(id) });
    // Stagger writes to the same ledger entry so each simulation sees the preceding bid.
    for (const bidder of [you, a, b]) {
      const offer = bidder === you ? price : String(3 + Math.floor(Math.random() * 19) / 2);
      link("Seal · " + names[bidder.publicKey], (await sealBid(bidder, id, toStroops(offer), deposit)).txHash);
      show({ state: await readTender(id) });
    }
    await finish();
  }
  return { start, finish, stop: () => { active = false; } };
}
