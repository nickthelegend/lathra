import { ContractHandle, toStroops, type LathraError } from "@lathra/sdk";
import { Buffer } from "buffer";
import { NET } from "./net";

/** Turns on the landing's FHE and zero-knowledge tiles, once /trade shows the encrypted accounts and the auction pays on a proof. */
export const THREE_LOCKS = false;

/**
 * One account of a real round of private perps on encrypted accounts (Dec 25, our own server, against our bot): what the trader saw, and
 * 32 bytes out of the middle of what the server held for the same number, before and after a trade of 1,000 XLM.
 */
export const ACCOUNT = {
  bytes: 526_872,
  position: [
    ["0", "1b6ddfbafea9fe53ff79cffa2cef074300bf074fefa0c86f8f5d3fd302bb052f"],
    ["1,000", "3d94bf0a000000407358472600000070c6fa794a000000c0c04589ad000000c0"],
  ],
  cost: [
    ["0.00", "174ef16f66d790ac9dff287a34c059faa7c8278ad3b891a796bafc11fd932767"],
    ["120.80", "12941fe8000000e004414d5900000000e866caa20000004051e2ce4e00000060"],
  ],
} as const;

/** A finished auction whose contract pays only on a proof, and that proof out of the transaction that paid. `winner` is a seat, `price` in XLM. */
export const SHOWN = {
  contract: "CBEHWZVU7BSXJNRR6FVXA23FY76DQPQRJLZGYFIKZBSOL7J4F67CMFEC",
  session: "15795bf43ad7dbb3",
  players: 6,
  winner: 2,
  price: "8.1",
  proof:
    "2f0e95e860e063e2632685b977276245d1bc49c357ec74b1cdbd5ae0c3545b65244deadea8b4244116488177373f048d2092184ef82fb4f44000cead2c8f42bd" +
    "2950b21134b9122af0e0d3b68e139ca90b3d3d045143ec02653131958e64f7c214320f76ec05e0b23920920ec43865ea74042d3d91f0907bb7e86e72d7c32246" +
    "0cacbfb68d4f28d642d278cf7083ec2f3fef72a793c91389f3790bc87ba7f7d0010ff18ba53506fca2120caf00aa6822afc8b2652b5db2003c55dbf2843c5b1e" +
    "0e58c6ce555c803c61545bdcc6f5a83ed58afc3b9ec5825ad5343407d6fddb7401b2b5a9c4deb92abab2f0aa8e9e6e74bf94b7d257df9d803e10f70349b9dbcb",
  tx: "7cbdf09fb25e1fb0355e9c47a3a017e867ba8ff10ccef0aa216907963a3d4fb6",
};
/** Who made the proof's key: nobody yet, people from outside with us, or we alone. */
export const KEY_MADE = "trial" as "trial" | "A" | "B";

let auction: Promise<ContractHandle> | null = null;
/** Would the contract pay by this end? It answers a question; nothing is sent. "silent": Stellar did not answer, which says nothing about the end. */
export async function askEnd(session: string, end: { winner: number; price: string; proof: string }): Promise<{ is: "accepted" | "refused" | "silent" }> {
  try {
    await (await (auction ??= ContractHandle.connect(NET, SHOWN.contract, { 1: "ProofRefused" }))).read("check", { id: BigInt(`0x${session}`), winner: end.winner, price: toStroops(end.price), proof: Buffer.from(end.proof, "hex") });
    return { is: "accepted" };
  } catch (e) {
    return { is: (e as LathraError).code === "ProofRefused" ? "refused" : "silent" };
  }
}
