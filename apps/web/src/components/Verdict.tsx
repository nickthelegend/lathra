/** What Stellar did with a lie: its own word, ours for it, and the transaction. No answer is said as that. */
import type { Outcome } from "../lib/cheat";
import { NET, txUrl } from "../lib/net";

export const WORD: Record<Outcome["is"], string> = { refused: "Refused", accepted: "Accepted", through: "Got through", silent: "No answer" };
/** The contract's word, in ours. Another one than these stands there alone. */
const MEANS: Record<string, string> = {
  ProofRefused: "The proof is for another end.",
  InvalidInput: "That is no proof any more.",
  InvalidRoundSignature: "Not the number that was promised.",
  UnknownEnclave: "Nobody attested that key.",
};
export function Verdict({ o, refusal = WORD.refused, means = MEANS[(o as { code?: string }).code ?? ""] }: { o: Outcome; means?: string; refusal?: string }) {
  return (
    <>
      <strong>{o.is === "refused" ? refusal : WORD[o.is]}</strong>
      {o.is === "refused" && <>{means && <p>{means}</p>}<code>{o.code}</code></>}
      {(o.is === "silent" || o.is === "through") && <p>{o.why}</p>}
      {(o.is === "refused" || o.is === "accepted") && <a className="btn4" href={txUrl(NET, o.tx)} target="_blank" rel="noreferrer">See it on Stellar</a>}
      {o.is === "refused" && o.real && <small>It took the truth a moment before.</small>}
    </>
  );
}
