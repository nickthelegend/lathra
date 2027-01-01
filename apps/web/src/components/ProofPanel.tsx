/** The proof under a finished auction, and two lies to try. Both ask the contract on Stellar what `settle` would ask it; nothing is sent. */
import { useState } from "react";
import { fromStroops, toStroops, type Proven } from "@lathra/sdk";
import { askEnd, type Answer } from "../lib/ends";
import { NET, txUrl } from "../lib/net";
import { secs } from "../lib/play";
import { Cells } from "../ui/cells";
import { KEY_MADE, KEY_WORDS } from "../lib/proofKey";

export function ProofPanel({ id, proven, txHash, stake, names }: { id: string; proven: Proven; txHash: string; stake: string; names: string[] }) {
  const { proof, winner, price, ms } = proven;
  const { chip, say } = KEY_WORDS[KEY_MADE];
  const bidders = names.map((_, seat) => seat).filter((seat) => seat > 0 && seat !== winner);
  const near = [10_000_000n, -10_000_000n].map((d) => toStroops(price) + d).filter((x) => x >= 0n && x <= toStroops(stake));
  return (
    <section className="slip-card zk" aria-label="Proof">
      <header><b>Proof</b>{chip && <span className="c4 warn">{chip}</span>}</header>
      <h2>Stellar checked it</h2>
      {proof && <Cells hex={proof} cols={32} plain label="The proof, 256 bytes" />}
      <p>
        <span>256 bytes</span>
        {ms !== null && <span>Made in {secs(ms)}</span>}
        {txHash && <a className="link4" href={txUrl(NET, txHash)} target="_blank" rel="noreferrer">Transaction</a>}
      </p>
      {say && <p>{say}</p>}
      {proof && <>
        <Lie say="Name another winner" lies={bidders.map((seat) => ({ lie: `${names[seat]} won`, winner: seat, price }))} id={id} proof={proof} />
        <Lie say="Change the price" lies={near.map((x) => ({ lie: `${fromStroops(x)} XLM`, winner, price: fromStroops(x) }))} id={id} proof={proof} />
      </>}
    </section>
  );
}

/** Each press asks with the next lie. */
function Lie({ say, lies, id, proof }: { say: string; lies: { lie: string; winner: number; price: string }[]; id: string; proof: string }) {
  const [n, setN] = useState(0);
  const [a, setA] = useState<{ lie: string } & (Answer | { is: "asking" }) | null>(null);
  const ask = async () => {
    const { lie, ...end } = lies[n % lies.length];
    setN(n + 1);
    setA({ lie, is: "asking" });
    setA({ lie, ...(await askEnd(id, { ...end, proof })) });
  };
  return (
    <button type="button" className={`lie ${a?.is ?? ""}`} onClick={() => void ask()} disabled={a?.is === "asking"}>
      <span>{a?.lie ?? say}</span>
      <span role="status">{a && (a.is === "asking" ? "Asking Stellar" : a.is === "refused" ? <><b>Refused</b><code>{a.code}</code></> : a.is === "accepted" ? <b>Accepted</b> : "No answer. Again?")}</span>
    </button>
  );
}
