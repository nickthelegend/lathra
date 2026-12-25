/** Asking the auction's contract on Stellar how an auction could have ended. Nothing is sent, and nobody has to connect anything. */
import { FALSE_END, toStroops, type LathraError } from "@lathra/sdk";
import recorded from "../../../../deployments/proven-end.json";
import { readProven } from "./net";

/** A finished auction with six seats, recorded from Stellar (scripts/proven-end.ts). `winner` is a seat, `price` in whole XLM, `proof` hex. */
export const SHOWN = recorded;

/** `code`: the contract's own word, for example "ProofRefused". `silent`: Stellar did not answer, which says nothing about the end. */
export type Answer = { is: "accepted" } | { is: "refused"; code: string } | { is: "silent" };

/** Would the contract pay by this end? `askEnd(SHOWN.session, SHOWN)` is accepted, `askEnd(SHOWN.session, { ...SHOWN, winner: 1 })` is refused. */
export async function askEnd(session: string, end: { winner: number; price: string; proof: string }): Promise<Answer> {
  try {
    await (await readProven()).check(BigInt(`0x${session}`), { winner: end.winner, price: toStroops(end.price), proof: end.proof });
    return { is: "accepted" };
  } catch (e) {
    const { code } = e as LathraError;
    return FALSE_END.includes(code) ? { is: "refused", code } : { is: "silent" };
  }
}
