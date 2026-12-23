/** /proof: every claim with the testnet transaction behind it. Point at a claim and its object comes to the plinth. */
import { useState } from "react";
import { CLAIMS } from "../lib/claims";
import { NET, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { AnimatePresence, BtnA, SPRING, motion, useReducedMotion } from "../motion/kit";

export function ProofPage() {
  const reduce = useReducedMotion();
  const [at, setAt] = useState(0);
  const c = CLAIMS[at];
  return (
    <main className="pf">
      <section className="pf-stage" aria-live="polite">
        <h1>Proof</h1>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={at} className="pf-obj" initial={reduce ? { opacity: 0 } : { opacity: 0, y: 50, scale: 0.86 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={SPRING}>
            <img src={`/art/v4/${c.art}.webp`} width={1000} height={1239} alt="" />
          </motion.div>
        </AnimatePresence>
        <div className="pf-foot">
          <BtnA className="btn4 hot xl" href={txUrl(NET, c.tx)} target="_blank" rel="noreferrer">See it on chain</BtnA>
          {c.note && <span>{c.note}</span>}
        </div>
      </section>
      <ol className="pf-list">
        {CLAIMS.map((x, i) => (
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
