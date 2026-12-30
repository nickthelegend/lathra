/** Beside the code: the screen of somebody who asks a price for a job, and under it what the network got of the same moment. */
import { useState } from "react";
import { Boil } from "./Minis";
import { Counts, DOING, Drand, Trust, lost } from "./Run";
import { AnimatePresence, Btn, EASE, SPRING, motion } from "../motion/kit";
import { JOB, STAKE, askedBy, givenIn, priceOf, type useTender } from "../lib/tender";

/** One seat's price, in its letter. */
function Letter({ name, price, sealed, won, i }: { name: string; price: string | null; sealed: boolean; won: boolean; i: number }) {
  return (
    <motion.figure className={`${sealed ? "in" : ""} ${won ? "won" : ""}`} initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: i * 0.08 }}>
      <img src="/art/v4/feat-order.webp" width={1000} height={1239} alt="A sealed letter" />
      <figcaption><span>{name}</span><b>{price ? <>{price}<small>XLM</small></> : sealed ? "Sealed" : "Writing"}</b></figcaption>
    </motion.figure>
  );
}

export function Asking({ p, start, again, retry, net = true }: ReturnType<typeof useTender> & { net?: boolean }) {
  const [ask, setAsk] = useState(6.5);
  const price = priceOf(p), given = givenIn(p), over = p.end !== null, other = p.you === 2 ? 1 : 2;
  const mine = given?.seat === p.you;
  const word = p.bad ? (p.bad.soft ? "Not connected" : "It stopped") : over ? (p.end!.refunded || !given ? "Sent back" : mine ? "The job is yours" : "Somebody asked less") : p.now ? DOING[p.now] : price ? "One moment" : JOB;
  return (
    <div className="table5">
      <div className="t-you">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p key={word} className="t-word" role="status" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: EASE }}>{word}</motion.p>
        </AnimatePresence>
        {price || over ? (
          <div className="t-letters">
            <Letter i={0} name="You" price={price} sealed={askedBy(p, p.you)} won={over && mine} />
            <Letter i={1} name="A test wallet" price={over && given && !mine ? given.price : null} sealed={over || askedBy(p, other)} won={over && !!given && !mine} />
          </div>
        ) : (
          <div className="t-ask">
            <p>The lowest price gets it.</p>
            <label>
              <span>My price</span>
              <b className="mini-n">{ask}<small>XLM</small></b>
              <input type="range" aria-label="Your price in XLM" min={1} max={STAKE} step={0.5} value={ask} style={{ "--p": `${((ask - 1) / (STAKE - 1)) * 100}%` } as React.CSSProperties} onChange={(e) => setAsk(Number(e.target.value))} />
            </label>
          </div>
        )}
        <div className="t-foot">
          {p.bad && p.bad.why !== word && <span className="t-why">{p.bad.why}</span>}
          {p.state?.phase === "drawing" && !over && !p.bad && <span className="t-why"><Drand at={p.state.randomAt} /></span>}
          {over && <Counts p={p} />}
          {p.bad || over ? <Btn className="btn4 hot" onClick={p.bad?.soft ? retry : again}>{p.bad?.soft ? "Try again" : p.bad ? "Back" : "Again"}</Btn>
            : lost(p) ? <span className="t-why">{lost(p)}</span>
            : <>{!price && <Btn className="btn4 hot xl" onClick={() => void start(String(ask))}>Seal it</Btn>}<Trust what="it" attested={p.attested} /></>}
        </div>
      </div>
      {net && (
        <div className="t-net">
          <span>The network sees</span>
          {p.sealed ? <Boil hex={p.sealed.ct.slice(0, 220)} ms={900} /> : <em>Nothing yet</em>}
        </div>
      )}
    </div>
  );
}
