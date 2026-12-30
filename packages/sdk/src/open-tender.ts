import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { Buffer } from "buffer";
import { fetchRound } from "./beacon.js";
import { BeaconContract } from "./beacon-chain.js";
import { ContractHandle, type Signer } from "./chain.js";
import { TESTNET, type LathraNetwork } from "./networks.js";
import { decryptBid, encryptBid, type BidCipher } from "./tlock.js";

export const TENDER_ERRORS: Record<number, string> = {
  1: "BadTerms", 2: "BadRound", 3: "AlreadyExists", 4: "UnknownTender", 5: "Closed",
  6: "BadDeposit", 7: "DuplicateBid", 8: "Full", 9: "NotPublished", 10: "UnknownBid",
  11: "AlreadyOpened", 12: "WrongOpening", 13: "TooSoon", 14: "AlreadySettled",
  15: "ShortDelivery", 16: "NothingOwed",
};
export interface TenderBid extends BidCipher { bidder: string; price?: bigint }
export interface TenderState {
  buyer: string; text_hash: Uint8Array; token: string; budget: bigint; deposit: bigint;
  round: bigint; release: bigint; close: bigint; bids: TenderBid[];
  settled: boolean; winner?: string; owed: [string, bigint][];
}

export function tenderHandle(signer?: Signer, net: LathraNetwork = TESTNET) {
  if (!net.openTender) throw new Error("This network has no open tender contract.");
  return ContractHandle.connect(net, net.openTender, TENDER_ERRORS, signer);
}

export async function openTender(signer: Signer, terms: {
  job: string; budget: bigint; deposit: bigint; round: bigint; window: number; token?: string;
}, net = TESTNET) {
  const h = await tenderHandle(signer, net);
  return h.write<bigint>("create", {
    buyer: signer.publicKey, nonce: new DataView(randomBytes(8).buffer).getBigUint64(0),
    text_hash: Buffer.from(sha256(utf8ToBytes(terms.job))), token: terms.token ?? net.nativeToken,
    budget: terms.budget, deposit: terms.deposit, round: terms.round, window: BigInt(terms.window),
  });
}

export async function readTender(tender: bigint, net = TESTNET) {
  return (await tenderHandle(undefined, net)).read<TenderState>("read", { tender });
}

/** Caller names the token and exact deposit they are willing to lock. */
export async function sealBid(signer: Signer, tender: bigint, price: bigint, deposit: bigint, net = TESTNET, token = net.nativeToken) {
  const h = await tenderHandle(signer, net);
  const t = await h.read<TenderState>("read", { tender });
  if (t.token !== token || t.deposit !== deposit) throw new Error("The tender asks for a different token or deposit.");
  const bidder = signer.publicKey;
  const { u, v, w } = encryptBid(t.round, tender, bidder, price);
  return h.write<void>("bid", { tender, bidder, u: Buffer.from(u), v: Buffer.from(v), w: Buffer.from(w), deposit });
}

export interface Opening { bidder: string; price: bigint }
export interface OpenProgress {
  revealed?(prices: Opening[]): void;
  sent?(step: "beacon" | "open", hash: string, bidder?: string): void;
}

/** Anyone may resume. Skip invalid ciphertexts, never swallow a network failure. */
export async function openBids(signer: Signer, tender: bigint, progress: OpenProgress = {}, net = TESTNET) {
  const h = await tenderHandle(signer, net);
  const t = await h.read<TenderState>("read", { tender });
  const round = await fetchRound(Number(t.round));
  const malformed: string[] = [];
  const openings = t.bids.flatMap((bid) => {
    try {
      return [{ bidder: bid.bidder, ...decryptBid(round.signature, tender, bid.bidder, bid) }];
    } catch {
      malformed.push(bid.bidder);
      return [];
    }
  });
  const prices = openings.map(({ bidder, price }) => ({ bidder, price }));
  progress.revealed?.(prices);
  const beacon = await BeaconContract.connect(net, signer);
  const transactions: string[] = [];
  if (!(await beacon.getRound(t.round))) {
    const { txHash } = await beacon.submit(round);
    transactions.push(txHash);
    progress.sent?.("beacon", txHash);
  }
  for (const { bidder, sigma, message } of openings) {
    if (t.bids.some((b) => b.bidder === bidder && b.price != null)) continue;
    try {
      const { txHash } = await h.write("open", { tender, bidder, sigma: Buffer.from(sigma), message: Buffer.from(message) });
      transactions.push(txHash);
      progress.sent?.("open", txHash, bidder);
    } catch (e) {
      // A concurrent opener can get there between simulation and inclusion.
      if (!(await h.read<TenderState>("read", { tender })).bids.some((b) => b.bidder === bidder && b.price != null)) throw e;
    }
  }
  return { prices, malformed, transactions };
}

export async function settleTender(signer: Signer, tender: bigint, net = TESTNET) {
  return (await tenderHandle(signer, net)).write<string | undefined>("settle", { tender });
}
