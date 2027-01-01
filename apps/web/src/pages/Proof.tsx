/** /proof: every claim with the testnet transaction behind it. Point at a claim and its transaction stands there, byte by byte. */
import { useState } from "react";
import { CLAIMS } from "../lib/claims";
import { NET, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { BtnA } from "../motion/kit";
import { Cells } from "../ui/cells";

/** lib/claims.ts keeps the README's order. Here encryption, the machine and the proof come first, and random numbers last. */
const RANDOM = 4;
const ORDER = [...CLAIMS.slice(RANDOM), ...CLAIMS.slice(0, RANDOM)];

export function ProofPage() {
  const [at, setAt] = useState(0);
  const c = ORDER[at]!;
  return (
    <main className="pf">
      <section className="pf-stage" aria-live="polite">
        <h1>Proof</h1>
        <div className="pf-obj"><Cells hex={c.tx} cols={8} label="The transaction's hash, 32 bytes" /></div>
        <div className="pf-foot">
          <BtnA className="btn4 hot xl" href={txUrl(NET, c.tx)} target="_blank" rel="noreferrer">See it on chain</BtnA>
          {c.note && <span>{c.note}</span>}
        </div>
      </section>
      <ol className="pf-list">
        {ORDER.map((x, i) => (
          <li key={x.say} className={i === at ? "on" : ""} onPointerEnter={(e) => e.pointerType === "mouse" && setAt(i)}>
            <button type="button" aria-pressed={i === at} onClick={() => setAt(i)} onFocus={() => setAt(i)}>{x.say}</button>
            {x.chip && <span className={`c4 ${x.chip[1]}`}>{x.chip[0]}</span>}
            <a href={txUrl(NET, x.tx)} target="_blank" rel="noreferrer">{short(x.tx, 6, 4)}</a>
          </li>
        ))}
      </ol>
    </main>
  );
}
