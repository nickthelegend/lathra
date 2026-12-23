import { useMemo, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { sealOrder, type PerpOrder, type Side } from "@lathra/sdk";
import { Cipher, Curtain, Switch, orderText } from "../components/Veil";
import { AnimatePresence, Btn, BtnLink, CountUp, EASE, SPRING, motion, useReducedMotion } from "../motion/kit";
import { NET, RUNS, txUrl } from "../lib/net";
import { ATTESTED, PRACTICE, recentSessions } from "../lib/sessions";
import { utc } from "../lib/format";
import { useAsync } from "../lib/useAsync";

const REFUSED = RUNS.find((r) => r.tx && /^settle .*REFUSED by the attested hub/.test(r.label));
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");
const money = (n: number) => n.toFixed(2);

export function Landing() {
  return (
    <main className="land">
      <Hero />
      <Operator />
      <LastRound />
      <Refused />
    </main>
  );
}

/** Seal a real order in this browser (X25519 + ChaCha20-Poly1305, to a throwaway key) and watch the curtain take it. */
function Hero() {
  const [side, setSide] = useState<Side>("long");
  const [size, setSize] = useState(500);
  const [ct, setCt] = useState<string | null>(null);
  const order: PerpOrder = { side, size, kind: "market", leverage: 5 };
  const seal = () => setCt(sealOrder(hex(32), order, "landing", Keypair.random().publicKey()).ct);
  const head = ct ? ["The market", "sees this."] : ["Hide your", "order."];
  return (
    <section className={`hero4 ${ct ? "shut" : ""}`}>
      <div className="hero-core" aria-hidden="true" />
      <Curtain open={ct ? 0 : 0.3} className="full" />
      <h1 aria-label={head.join(" ")}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={head[0]} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -24, transition: { duration: 0.18 } }} transition={{ duration: 0.5, ease: EASE, delay: ct ? 0.5 : 0 }}>
            {head[0]}<br />{head[1]}
          </motion.span>
        </AnimatePresence>
      </h1>
      <p className="hero-line">Trade XLM with leverage on Stellar. Test money.</p>
      <div className="hero-act">
        <AnimatePresence mode="wait" initial={false}>
          {ct ? (
            <motion.div key="ct" className="sealed4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
              <Cipher from={orderText(order)} to={ct.slice(0, 128)} ms={1100} />
              <div className="row4 mid"><BtnLink className="btn4 hot xl" to="/trade">Trade now</BtnLink><Btn className="btn4 xl" onClick={() => setCt(null)}>Again</Btn></div>
              <span className="c4">Practice venue · Not attested</span>
            </motion.div>
          ) : (
            <motion.div key="slip" className="slip-card" initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.86, filter: "blur(12px)", transition: { duration: 0.3 } }} transition={SPRING}>
              <Switch id="hero-side" label="Side" className="side" value={side} onChange={setSide} options={[["long", "Long"], ["short", "Short"]]} />
              <p className="slip-n">{size.toLocaleString("en-US")}<small>XLM</small></p>
              <input type="range" aria-label="Size in XLM" min={100} max={5000} step={100} value={size} style={{ "--p": `${((size - 100) / 4900) * 100}%` } as React.CSSProperties} onChange={(e) => setSize(Number(e.target.value))} />
              <Btn className="btn4 hot xl" onClick={seal}>Seal it</Btn>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}

/** Practice and attested, side by side in one place: the same box, clear or sealed. */
function Operator() {
  const [v, setV] = useState<"practice" | "attested">("practice");
  const reduce = useReducedMotion();
  const clear = v === "practice";
  return (
    <section className="scene4 oper">
      <motion.img src="/art/v3/box-clear.webp" alt="A clear glass box: the order slips inside can be read" width={1536} height={1024} loading="lazy" animate={{ opacity: clear ? 1 : 0 }} transition={{ duration: reduce ? 0 : 0.5 }} aria-hidden={!clear} />
      <motion.img src="/art/v3/box-sealed.webp" alt="The same box, sealed and opaque" width={1536} height={1024} loading="lazy" initial={{ opacity: 0 }} animate={{ opacity: clear ? 0 : 1 }} transition={{ duration: reduce ? 0 : 0.5 }} aria-hidden={clear} />
      <div className="scene-top">
        <h2>{clear ? "We could look." : "We can’t look."}</h2>
      </div>
      <div className="scene-bar">
        <Switch id="oper" label="Venue" value={v} onChange={setV} options={[["practice", "Practice"], ["attested", "Attested"]]} />
        <span className="c4">{clear ? "Live · Not attested" : "Ran on Dec 23 · Not live now"}</span>
        <BtnLink className="link4" to="/docs/security">Compare</BtnLink>
      </div>
    </section>
  );
}

/** The newest round that settled on a live hub, read from the contract. */
function LastRound() {
  const q = useAsync(async () => (await recentSessions(40)).find((x) => x.session.status === "settled" && (x.hub === PRACTICE || x.hub === ATTESTED)) ?? null, []);
  const s = q.data?.session;
  const paid = useMemo(() => (s?.payouts ?? []).map((p) => Number(p) / 1e7), [s]);
  if (q.error || q.data === null) return null;
  const win = Math.max(0, ...paid);
  return (
    <section className="scene4 last">
      <img src="/art/v3/scene-settle.webp" alt="Two stacks of coins on a chrome counter" width={1536} height={1024} loading="lazy" />
      <div className="scene-left">
        <h2>Last round paid</h2>
        <p className="paid-n">{s ? <CountUp value={win} format={money} /> : <span className="skeleton" aria-label="Loading" />}<small>USDC</small></p>
        {s && <div className="row4"><span className="c4">{q.data!.hub === PRACTICE ? "Practice · Not attested" : `Attested · ${utc(s.openedAt).slice(0, 10)}`}</span><BtnLink className="link4" to={`/explorer/session/${s.id}`}>On chain</BtnLink></div>}
      </div>
    </section>
  );
}

/** The attested contract really refused the practice venue's signature: a failed transaction on testnet. */
function Refused() {
  if (!REFUSED?.tx) return null;
  return (
    <section className="scene4 refused">
      <img src="/art/v3/scene-refused.webp" alt="A barred vault door with an order slip left outside" width={1536} height={1024} loading="lazy" />
      <div className="scene-left low">
        <h2>Wrong machine?<br />Refused.</h2>
        <a className="link4" href={txUrl(NET, REFUSED.tx)} target="_blank" rel="noreferrer">See the refusal</a>
      </div>
    </section>
  );
}
