/**
 * Five lies about things that are on Stellar, to be sent there for real by a test wallet of this browser. Four ask the live contracts about a
 * finished auction and a finished draw; the fifth plays a round of its own and signs itself the pot. No server of ours is asked anything.
 *
 * Before a lie goes out the same contract is asked about the truth and has to accept it: a contract that refuses everything proves nothing.
 * What comes back is Stellar's answer or none. No answer is never shown as a refusal.
 */
import {
  ProvenAuction, SessionHub, Vrf, bytesToHex, fetchRound, friendbot, futureRound, hasAccount, hexToBytes, hybridKeygen, keypairSigner, signHybrid, toStroops, fromStroops,
  type DrandRound, type Refused,
} from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { SHOWN } from "./ends";
import { wallet } from "./lathra";
import { NET } from "./net";
import { plain } from "./plain";
import { readFirst } from "./random";

export const LIES = ["winner", "price", "bit", "round", "pot"] as const;
export type Lie = (typeof LIES)[number];

/** Where a lie is: making the wallet, asking about the truth, sending. The fifth has a table to set first. */
export type Doing = "wallet" | "truth" | "open" | "stakes" | "send";
export type Outcome =
  /** `real`: the contract had said yes to the truth a moment before */
  | { is: "refused"; code: string; tx: string; real: boolean }
  /** the truth was sent, and it was accepted */
  | { is: "accepted"; tx: string }
  /** Stellar took a lie. It must not happen, and if it does the page says so */
  | { is: "through"; why: string }
  | { is: "silent"; why: string };
export type Tell = (now: Doing, tx?: string) => void;

/** One stroop, the smallest amount Stellar knows. */
const LEAST = 1n;
const AUCTION = { id: BigInt(`0x${SHOWN.session}`), truth: { winner: SHOWN.winner, price: toStroops(SHOWN.price), proof: SHOWN.proof } };
export const BIDDERS = Array.from({ length: SHOWN.players - 1 }, (_, i) => i + 1);
export const PRICES = [-LEAST, 0n, LEAST].map((d) => fromStroops(AUCTION.truth.price + d));
/** What each player puts in at the fifth, in XLM. */
export const POT = 1;

/** The page's own wallet, with an account on testnet. */
async function me(tell: Tell) {
  const kp = wallet();
  await fund([kp], tell);
  return { address: kp.publicKey(), signer: keypairSigner(kp, NET.passphrase) };
}
async function fund(all: Keypair[], tell: Tell) {
  const poor = (await Promise.all(all.map(async (kp) => ({ kp, has: await hasAccount(NET, kp.publicKey()) })))).filter((x) => !x.has);
  if (!poor.length) return;
  tell("wallet");
  await Promise.all(poor.map(({ kp }) => friendbot(NET, kp.publicKey()))).catch(() => {
    throw new Error("Testnet’s faucet doesn’t answer, so there is no test wallet yet.");
  });
}
/** For bytes that are no proof, and for a signature under something else, the ledger has one word. */
export const refused = (r: Refused, real = true): Outcome => ({ is: "refused", code: ["BadProof", "SignatureInvalid"].includes(r.code) ? "InvalidInput" : r.code, tx: r.txHash, real });

/** A winner or a price, about the auction in deployments/proven-end.json. */
async function auction(end: { winner?: number; price?: string }, tell: Tell): Promise<Outcome> {
  const { id, truth } = AUCTION;
  const said = { ...truth, winner: end.winner ?? truth.winner, price: end.price ? toStroops(end.price) : truth.price };
  const a = await ProvenAuction.connect(NET, (await me(tell)).signer);
  tell("truth");
  if (said.winner !== truth.winner || said.price !== truth.price) return refused(await a.refusedCheck(id, said, truth, () => tell("send")));
  tell("send");
  return { is: "accepted", tx: (await a.checkTx(id, truth)).txHash };
}

/** The draw of December 25, with one bit of our proof changed (`byte`), or with drand's signature of another round (`round`: how many further). */
async function draw(o: { byte?: number; round?: number }, tell: Tell): Promise<Outcome> {
  const vrf = await Vrf.connect(NET, (await me(tell)).signer);
  tell("truth");
  const d = await readFirst();
  const truth = { proof: d.proof!, round: d.round!, signature: d.signature! };
  const other: DrandRound | null = o.round ? await fetchRound(truth.round + o.round) : null;
  const lie = { ...truth, ...(o.byte !== undefined && { proof: bent(truth.proof, o.byte) }), ...(other && { signature: other.signature }) };
  if (o.byte !== undefined || other) return refused(await vrf.refusedCheck(d.id!, lie, truth, () => tell("send")));
  tell("send");
  return { is: "accepted", tx: (await vrf.checkTx(d.id!, truth)).txHash };
}
/** The same proof with the last bit of one byte changed. */
export function bent(proof: string, byte: number): string {
  const b = hexToBytes(proof);
  b[byte]! ^= 1;
  return bytesToHex(b);
}

/** Two wallets, a stake each, and a result that pays both to one of them. Both signatures over it are good; the key that made them is nobody's machine. */
async function pot(tell: Tell): Promise<Outcome> {
  const mine = wallet(), other = Keypair.random();
  await fund([mine, other], tell);
  const [hub, hers] = await Promise.all([mine, other].map((kp) => SessionHub.connect(NET, keypairSigner(kp, NET.passphrase))));
  const { keys, edSecret, pqSecret } = hybridKeygen(), enclave = bytesToHex(keys.edPublic), stake = toStroops(POT);
  tell("open");
  const { result: id, txHash } = await hub!.openSession(mine.publicKey(), {
    enclave, token: NET.nativeToken, players: [mine.publicKey(), other.publicKey()], stake, beaconRound: futureRound(30), seedCommitment: "00".repeat(32), timeoutSecs: 120,
  });
  tell("stakes", txHash);
  const paid = await Promise.all([hub!.deposit(id, mine.publicKey()), hers!.deposit(id, other.publicKey())]);
  tell("send", paid[0]!.txHash);
  // two minutes later anybody may send the stakes back. If this page is closed by then, somebody else may
  setTimeout(() => void hub!.refund(id).catch(() => undefined), 135_000);
  const result = { id, payouts: [2n * stake, 0n], stateRoot: "00".repeat(32), nonce: 1n, deadline: BigInt(Math.floor(Date.now() / 1000) + 60) };
  // the contract looks for the key before it looks at what was signed, so any 32 bytes do here
  const { ed, pq } = signHybrid(crypto.getRandomValues(new Uint8Array(32)), edSecret, pqSecret);
  return refused(await hub!.refusedSettle({ ...result, signature: bytesToHex(ed), pqSignature: bytesToHex(pq) }, enclave), false);
}

export interface Said { winner: number; price: string; byte: number | null; round: number }
/** Each lie as the page suggests it. */
export const FALSE: Said = { winner: 4, price: PRICES[2]!, byte: 95, round: -1 };
export const isTrue = (lie: Lie, s: Said) => (lie === "winner" ? s.winner === SHOWN.winner : lie === "price" ? s.price === SHOWN.price : lie === "bit" ? s.byte === null : lie === "round" ? s.round === 0 : false);

export const send = (lie: Lie, s: Said, tell: Tell): Promise<Outcome> =>
  told(lie === "winner" ? auction({ winner: s.winner }, tell) : lie === "price" ? auction({ price: s.price }, tell) : lie === "bit" ? draw({ byte: s.byte ?? undefined }, tell) : lie === "round" ? draw({ round: s.round }, tell) : pot(tell));

const PATIENCE = 75_000;
/** What became of it, as it was: refused, taken, or no answer at all. */
export function told(work: Promise<Outcome>): Promise<Outcome> {
  let late = 0;
  const wait = new Promise<never>((_, no) => (late = window.setTimeout(() => no(new Error("Stellar did not answer in time.")), PATIENCE)));
  return Promise.race([work, wait]).catch((e: Error): Outcome => {
    // the two ways the SDK says that a lie was taken: by the simulation, or on the ledger
    if (/was expected to (be refused|fail)/.test(e.message)) return { is: "through", why: plain(e.message) };
    return { is: "silent", why: plain(e.message.split("\n")[0]!.slice(0, 160)) };
  }).finally(() => clearTimeout(late));
}
