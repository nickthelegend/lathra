/** /proof: every claim with the testnet transaction behind it. Point at a claim and its object comes to the plinth. */
import { useState } from "react";
import { Link } from "react-router-dom";
import type { V2Name } from "../components/Art";
import { NET, RUNS, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { AnimatePresence, BtnA, BtnLink, SPRING, motion, useReducedMotion } from "../motion/kit";

interface Claim { say: string; art: V2Name; chip?: [string, "warn" | "plain"]; tx?: string | null; /** what the transaction used (TESTING.md, on-chain costs) */ cost?: string; to?: string }
const run = (re: RegExp) => RUNS.find((r) => r.tx && re.test(r.label))?.tx;

const CLAIMS: Claim[] = [
  { say: "Intel's quote, checked on chain", art: "feat-tee", chip: ["Intel sample", "plain"], tx: "7b5712b3bd6500bb9c9767ec492f9054eeb0f7c2dd27b79821d1f7ababf98cd7", cost: "20.4M instructions · 5.1% of the limit" },
  { say: "Two signatures, checked on chain", art: "feat-pq", tx: "8bcfcb7d77f0b12c16d97c290c82754d40521921b14a4e8ccf181f050e938ecf", cost: "4.27M instructions · 1.1% of the limit" },
  { say: "The price comes from Reflector", art: "feat-oracle", tx: "3eb952d6b338d153e92c2b74b8a6c53f4d8cc40a0d147e7bda9e163a320eee90", cost: "1.59M instructions · 0.4% of the limit" },
  { say: "drand's number, checked on chain", art: "feat-beacon", tx: run(/beacon\.submit/) },
  { say: "Commit first, reveal later", art: "feat-order", tx: run(/^beacon\.reveal/) },
  { say: "No result? Money back", art: "feat-deposit", tx: run(/^browser: refund/) },
  { say: "A round, traded and paid", art: "feat-settle", chip: ["Not attested", "warn"], tx: run(/^practice hub: settle/) },
  { say: "No margin left? Liquidated", art: "error", chip: ["Not attested", "warn"], tx: run(/^browser: settle .*liquidated/) },
  { say: "Unattested signature? Refused", art: "seen-veil", chip: ["Failed on purpose", "plain"], tx: run(/^settle .*REFUSED by the attested hub/) },
  { say: "Unlisted machine? Refused", art: "verify-bad", chip: ["Failed on purpose", "plain"], tx: run(/^register_enclave REFUSED/) },
  { say: "Encrypted positions", art: "feat-fhe", chip: ["Dec 23", "plain"], cost: "One match on one core: 266 to 290 s", to: "/docs/architecture#the-fhe-rail-experimental" },
  { say: "A round on our secure machine", art: "setup", chip: ["Dec 23, since deleted", "plain"], tx: run(/^attested hub: settle/) },
];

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
          {c.tx ? <BtnA className="btn4 hot xl" href={txUrl(NET, c.tx)} target="_blank" rel="noreferrer">See it on chain</BtnA> : <BtnLink className="btn4 white xl" to={c.to!}>Read more</BtnLink>}
          {c.cost && <span>{c.cost}</span>}
        </div>
      </section>
      <ol className="pf-list">
        {CLAIMS.map((x, i) => (
          <li key={x.say} className={i === at ? "on" : ""} onPointerEnter={(e) => e.pointerType === "mouse" && setAt(i)}>
            <button type="button" aria-pressed={i === at} onClick={() => setAt(i)} onFocus={() => setAt(i)}>{x.say}</button>
            {x.chip && <span className={`c4 ${x.chip[1]}`}>{x.chip[0]}</span>}
            {x.tx ? <a href={txUrl(NET, x.tx)} target="_blank" rel="noreferrer">{short(x.tx, 6, 4)}</a> : <Link to={x.to!}>Docs</Link>}
          </li>
        ))}
      </ol>
    </main>
  );
}
