/** The five calls of @lathra/sdk (docs/SDK.md) as the demos use them: one test wallet in this browser, the page's own server. */
import { connect, type Lathra } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { SEQUENCER_URL } from "./net";

export type { LiveSession as Session, Settled, State, Terms, Tx } from "@lathra/sdk";

/** The SDK is in the public repo, not on npm. */
export const INSTALL = "git clone https://github.com/nickthelegend/lathra";

/** The page is newer than the server it talks to, or the server is away. Said as it is, never played over. */
export class NotConnected extends Error {}

/** The same test wallet as the trading page. It lives in this browser only. */
export function wallet(): Keypair {
  const kept = localStorage.getItem("lathra.burner");
  if (kept) return Keypair.fromSecret(kept);
  const kp = Keypair.random();
  localStorage.setItem("lathra.burner", kp.secret());
  return kp;
}

export async function link(app: string): Promise<Lathra> {
  let l: Lathra;
  try {
    l = await connect(wallet(), { server: SEQUENCER_URL });
  } catch (e) {
    const why = (e as Error).message;
    throw new NotConnected(why.includes("older than sessions") ? "Our server doesn’t run it yet." : why.includes("does not answer") ? "Our server doesn’t answer." : why);
  }
  if (!l.apps.includes(app)) throw new NotConnected("Our server doesn’t run it yet.");
  return l;
}
