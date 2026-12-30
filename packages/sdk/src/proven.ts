/**
 * The auction whose contract pays only on a proof (`contracts/proven-auction`): it holds the stakes and a commitment to every bid, and takes
 * a winner and a price only with a Groth16 proof that they follow from those bids. The proof tells nothing else about them.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { Address, StrKey, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { poseidon5 } from "poseidon-lite/poseidon5";
import { fromStroops } from "./amount.js";
import { ContractHandle, type Refused, type Sent, type Signer } from "./chain.js";
import { LathraError, PROVEN_ERRORS } from "./errors.js";
import { soon, toStatus, type SessionStatus } from "./hub.js";
import type { LathraNetwork } from "./networks.js";
import { HORIZON_TESTNET } from "./usdc.js";

/** How an auction ended, with its proof. */
export interface End {
  /** a seat, or 0: not sold */
  winner: number;
  /** stroops */
  price: bigint;
  /** 256 bytes, hex */
  proof: string;
}
/** An auction as Stellar has it. Amounts in stroops, lists by seat; seat 0 sells. */
export interface AuctionOnStellar {
  id: bigint;
  creator: string;
  item: string;
  token: string;
  players: string[];
  stake: bigint;
  reserve: bigint;
  deposited: boolean[];
  /** hex; 64 zeros for the seller and for who is not in yet */
  commitments: string[];
  openedAt: number;
  timeoutAt: number;
  status: SessionStatus;
  winner: number;
  price: bigint;
  payouts: bigint[];
  /** the part of `payouts` that could not be paid: `claim` pays it */
  owed: bigint[];
}
/** The codes with which the contract refuses an end that is not true, or that is none. Nobody can be paid by it, now or later. */
export const FALSE_END = ["ProofRefused", "BadResult", "BadProof"];
/** What a bidder keeps to themselves until every commitment is on Stellar. */
export interface SecretBid {
  /** stroops; 0 passes */
  bid: bigint;
  /** 32 bytes, hex, the first one 0 */
  blinding: string;
}

/** Stroops. The seller can end up with twice the stake, and no account on Stellar holds more than that. */
export const MAX_AUCTION_STAKE = (2n ** 63n - 1n) / 2n;

const DOMAIN = BigInt(`0x${bytesToHex(utf8ToBytes("lathra/bid/v1"))}`);
const hex64 = (n: bigint) => n.toString(16).padStart(64, "0");
const u64 = (n: bigint) => hexToBytes(n.toString(16).padStart(16, "0"));

/** What a session is called inside commitments and proofs, hex. */
export function proofSession(net: Pick<LathraNetwork, "passphrase">, contract: string, id: bigint): string {
  const h = sha256(new Uint8Array([...utf8ToBytes("lathra/proven-auction/v1"), ...sha256(utf8ToBytes(net.passphrase)), ...StrKey.decodeContract(contract), ...u64(id)]));
  h[0] = 0; // so that it fits the field
  return bytesToHex(h);
}
/** A new blinding, so that nobody can find a bid by trying all amounts. */
export function secretBid(bid: bigint): SecretBid {
  return { bid, blinding: `00${bytesToHex(crypto.getRandomValues(new Uint8Array(31)))}` };
}
/** What goes on Stellar for a bid: Poseidon("lathra/bid/v1", session, seat, bid, blinding), hex. */
export const commitBid = (session: string, seat: number, s: SecretBid): string => hex64(poseidon5([DOMAIN, BigInt(`0x${session}`), BigInt(seat), s.bid, BigInt(`0x${s.blinding}`)]));

/** Who gets what: the price moves inside the stakes. */
export const payoutsOf = (players: number, stake: bigint, end: Pick<End, "winner" | "price">): bigint[] =>
  Array.from({ length: players }, (_, seat) => stake + (seat === 0 ? end.price : 0n) - (seat === end.winner && seat > 0 ? end.price : 0n));

type Raw = Record<string, unknown>;
const big = (v: unknown) => BigInt(v as bigint | number);
const list = <T>(v: unknown, as: (x: unknown) => T) => (v as unknown[]).map(as);
const buf = (h: string) => Buffer.from(hexToBytes(h));
const endArgs = (id: bigint, e: End) => ({ id, winner: e.winner, price: e.price, proof: buf(e.proof) });

export class ProvenAuction {
  private constructor(readonly h: ContractHandle) {}

  static async connect(net: LathraNetwork, signer?: Signer): Promise<ProvenAuction> {
    if (!net.provenAuction) throw new Error(`no proven auction is known on ${net.name}`);
    return new ProvenAuction(await ContractHandle.connect(net, net.provenAuction, PROVEN_ERRORS, signer));
  }

  // ------------------------------------------------------------ reads
  async getSession(id: bigint): Promise<AuctionOnStellar> {
    const r = await this.h.read<Raw>("get_session", { id });
    return {
      id: big(r.id), creator: String(r.creator), item: String(r.item), token: String(r.token), players: list(r.players, String), stake: big(r.stake), reserve: big(r.reserve),
      deposited: list(r.deposited, Boolean), commitments: list(r.commitments, (c) => bytesToHex(c as Uint8Array)), openedAt: Number(r.opened_at), timeoutAt: Number(r.timeout_at),
      status: toStatus(r.status), winner: Number(r.winner), price: big(r.price), payouts: list(r.payouts, big), owed: list(r.owed, big),
    };
  }
  /** An auction that may have been opened a moment ago. */
  newSession(id: bigint): Promise<AuctionOnStellar> {
    return soon(() => this.getSession(id));
  }
  /**
   * Asks the contract whether this winner and this price follow from the bids, without a transaction: nothing, or a LathraError
   * `ProofRefused`. It works after the payout, too, so anybody can try another winner or another price. A yes is about the bids and not about
   * the money: the contract says it for an auction that is still open or was refunded as well. `getSession` tells whether it was paid.
   */
  async check(id: bigint, end: End): Promise<void> {
    await this.h.read("check", endArgs(id, end));
  }
  /** The end that a `settle` transaction paid out, its proof with it, from the ledger's own record. */
  async endIn(txHash: string): Promise<End> {
    const { net, contractId } = this.h;
    const r = await fetch(`${net.horizon ?? HORIZON_TESTNET}/transactions/${txHash}`);
    if (!r.ok) throw new Error(`Stellar has no transaction ${txHash} (${r.status})`);
    const { envelope_xdr } = (await r.json()) as { envelope_xdr: string };
    const outer = TransactionBuilder.fromXDR(envelope_xdr, net.passphrase);
    const op = ("innerTransaction" in outer ? outer.innerTransaction : outer).operations[0];
    const call = op?.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract" ? op.func.invokeContract : null;
    if (!call || Address.fromScAddress(call.contractAddress).toString() !== contractId || String(call.functionName) !== "settle") throw new Error(`${txHash} did not settle a proven auction`);
    const [, winner, price, proof] = call.args.map((a) => scValToNative(a) as unknown);
    return { winner: Number(winner), price: big(price), proof: bytesToHex(proof as Uint8Array) };
  }
  /** The session's name in proofs, as the contract makes it. */
  async proofSession(id: bigint): Promise<string> {
    return bytesToHex(await this.h.read<Uint8Array>("proof_session", { id }));
  }
  /** The contract's verifying key, hex: alpha, beta, gamma, delta, and one point more than there are public numbers. */
  async key(): Promise<string> {
    return bytesToHex(await this.h.read<Uint8Array>("key"));
  }

  // ------------------------------------------------------------ writes
  /** The signer is the creator, and one of the players. */
  async open(creator: string, a: { salt: string; item: string; token: string; players: string[]; stake: bigint; reserve: bigint; timeoutSecs: number }): Promise<Sent<bigint>> {
    const { salt, timeoutSecs, ...rest } = a;
    if (a.stake > MAX_AUCTION_STAKE) throw new LathraError("InvalidStake", `the stake is at most ${fromStroops(MAX_AUCTION_STAKE)}: the seller can end up with twice as much, and no account on Stellar holds more`);
    const s = await this.h.write<bigint>("open", { creator, salt: buf(salt), ...rest, timeout_secs: BigInt(timeoutSecs) });
    return { ...s, result: BigInt(s.result) };
  }
  /** Puts in the player's stake, a bidder's with the commitment to their bid. The signer is the player. */
  join(id: bigint, player: string, commitment: string | null): Promise<Sent<void>> {
    return soon(() => this.h.write<void>("join", { id, player, commitment: commitment ? buf(commitment) : undefined }));
  }
  /** Pays by the proof. Anybody may send it. */
  settle(id: bigint, end: End): Promise<Sent<void>> {
    return this.h.write<void>("settle", endArgs(id, end));
  }
  /** Sends an end the contract will refuse; resolves with the failed transaction. */
  refusedSettle(id: bigint, end: End): Promise<Refused> {
    return this.h.sendRefused("settle", endArgs(id, end), { writes: [["Session", xdr.ScVal.scvU64(id)]] });
  }
  /** `check` as a transaction, so that the contract's yes is on the ledger. */
  checkTx(id: bigint, end: End): Promise<Sent<void>> {
    return this.h.write<void>("check", endArgs(id, end), { force: true });
  }
  /**
   * Sends a false end to `check`; resolves with the failed transaction. `truth` is asked before and has to be accepted. It works after the
   * payout, too, and needs nothing but what is public about an auction: that is how anybody can try to cheat.
   */
  refusedCheck(id: bigint, lie: End, truth: End, accepted?: () => void): Promise<Refused> {
    return this.h.refusedBeside("check", endArgs(id, truth), endArgs(id, lie), { accepted });
  }
  /** Every stake back, once the time is over. Anybody may send it. */
  refund(id: bigint): Promise<Sent<void>> {
    return this.h.write<void>("refund", { id });
  }
  /** Pays a player what could not be paid when the auction ended, because their account couldn't take it then. Anybody may send it. */
  async claim(id: bigint, player: string): Promise<Sent<bigint>> {
    const s = await this.h.write<bigint>("claim", { id, player });
    return { ...s, result: BigInt(s.result) };
  }
}
