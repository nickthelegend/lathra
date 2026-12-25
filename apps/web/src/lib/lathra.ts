/** The five calls of @lathra/sdk (docs/SDK.md) as the demos use them: one test wallet in this browser, the page's own server. */
import { connect, type Lathra, type Wallet } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { NET, SEQUENCER_URL } from "./net";

export type { LiveSession as Session, Settled, State, Terms, Tx } from "@lathra/sdk";

/** The page is newer than the server it talks to, or the server is away. Said as it is, never played over. */
export class NotConnected extends Error {}

export const hasWallet = () => localStorage.getItem("lathra.burner") !== null;
/** The same test wallet as the trading page. It lives in this browser only. */
export function wallet(): Keypair {
  const kept = localStorage.getItem("lathra.burner");
  if (kept) return Keypair.fromSecret(kept);
  const kp = Keypair.random();
  localStorage.setItem("lathra.burner", kp.secret());
  return kp;
}

/** The address of the visitor's own wallet, while this tab plays with it. It signs in their extension: nothing else of it is ever here. */
const OWN = "lathra.own";
export const ownWallet = () => sessionStorage.getItem(OWN);
export const leaveOwn = () => sessionStorage.removeItem(OWN);
/** Varial, which was Freighter until October 2026. Both answer the same package. */
const varial = () => import("@stellar/varial-sdk");
export async function bringOwn(): Promise<string> {
  const v = await varial();
  if (!(await v.isConnected()).isConnected) throw new Error("No Varial or Freighter in this browser.");
  const { address, error } = await v.requestAccess();
  if (error || !address) throw new Error("Your wallet said no.");
  if ((await v.getNetwork()).networkPassphrase !== NET.passphrase) throw new Error("Set your wallet to Testnet first.");
  sessionStorage.setItem(OWN, address);
  return address;
}
async function player(): Promise<Keypair | Wallet> {
  const address = ownWallet();
  if (!address) return wallet();
  const { signTransaction, signMessage } = await varial();
  return { address, signTransaction, signMessage };
}

export async function link(app: string): Promise<Lathra> {
  let l: Lathra;
  try {
    l = await connect(await player(), { server: SEQUENCER_URL, net: NET });
  } catch (e) {
    const why = (e as Error).message;
    throw new NotConnected(why.includes("older than sessions") ? "Our server doesn’t run it yet." : why.includes("does not answer") ? "Our server doesn’t answer." : why);
  }
  if (!app.includes("@") && !l.apps.includes(app)) throw new NotConnected("Our server doesn’t run it yet.");
  return l;
}
