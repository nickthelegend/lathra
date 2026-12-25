/**
 * /random: a number with a proof that Stellar checks. Three things go into the glass ball, each on Stellar in a transaction of its own:
 * the visitor's draw, our proof, drand's number. Every byte, time and answer here is the draw's own (lib/random.ts).
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Orb } from "../components/Orb";
import { Painted, Press, Tick, Why } from "../components/Draw";
import { Copy } from "../components/Copy";
import { Tickets, raffleTx, readRound, type Played } from "../components/Raffle";
import { Curtain, Switch } from "../components/Veil";
import { AnimatePresence, Btn, BtnLink, EASE, TapLink, motion, useReducedMotion } from "../motion/kit";
import { bend, dueAt, ready, roundUrl, useRandom, type Bit, type Random as State } from "../lib/random";
import { CONTRACT_LINES, PAGE_LINES } from "../lib/lines";
import { NET, contractUrl, deployment, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { useNow } from "../lib/useNow";

export function Random() {
  return (
    <main className="land">
      <Stage />
      <Sentence />
      <Lines />
      <Raffle />
    </main>
  );
}

function Stage() {
  const r = useRandom();
  const { drawn: d, step } = r;
  const [bit, setBit] = useState<Bit | null>(null);
  useEffect(() => setBit(null), [d.id, step]);
  useEffect(() => void (r.server?.ready && ready()), [r.server?.ready]);
  const no = bit?.step === "refused";
  return (
    <section className={`rn ${no ? "no" : ""}`} data-step={step ?? "rest"}>
      <Say r={r} bit={bit} />
      <div className="rn-stage">
        <div className="rn-side l">
          <Piece name={d.mine ? "Your draw" : "The draw"} hex={d.id && (d.txs.draw || d.checked) ? d.id : null} size={32} tx={d.txs.draw} now={step === "sending"} done={!!d.id && step !== "sending"} />
          <Piece name="Our proof" hex={d.proof} size={96} tx={d.txs.prove} now={step === "proving"} done={!!d.proof} bit={bit}>
            <BitButton off={!d.checked || !!step} bit={bit} onClick={() => (bit && bit.step !== "asking" ? setBit(null) : void bend(d, setBit))} />
          </Piece>
        </div>
        <Orb number={d.number} step={step} bad={no}>
          {step ? <Took since={r.since} /> : <Press r={r} />}
        </Orb>
        <div className="rn-side r">
          <Piece name="drand’s number" kind="drand" hex={d.drand} size={32} tx={d.txs.finish} now={step === "waiting" || step === "checking"} done={!!d.drand} />
          <Beside r={r} />
        </div>
      </div>
      <Why r={r} />
    </section>
  );
}

/** One line at a time: the question at rest, and while the draw runs, what is true at that very moment. */
function Say({ r: { drawn: d, step }, bit }: { r: State; bit: Bit | null }) {
  const reduce = useReducedMotion();
  const say = bit?.step === "refused" ? "One bit changed. Refused."
    : bit?.step === "asking" ? "Asking Stellar."
    : bit ? "No answer."
    : step === "sending" || step === "proving" ? "We can’t hide a number we don’t like."
    : step === "waiting" ? "We don’t know it either."
    : step === "checking" ? "Checking both signatures."
    : d.mine && d.checked ? "Checked on Stellar."
    : null;
  return (
    <div className="rn-say">
      <h1 className={say ? "sr" : ""}>A contract can’t roll dice.</h1>
      <div role="status">
        <AnimatePresence mode="popLayout" initial={false}>
          {say && <motion.p key={say} className={say.length > 30 ? "long" : ""} initial={{ opacity: 0, y: reduce ? 0 : 26 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.42, ease: EASE }}>{say}</motion.p>}
        </AnimatePresence>
      </div>
    </div>
  );
}

/** The real time since the press. */
function Took({ since }: { since: number }) {
  const now = useNow(100);
  return <span className="rn-t" aria-hidden="true">{Math.max(0, (now - since) / 1000).toFixed(1)} s</span>;
}

/** Beside drand's bytes: how long until its round is out, and afterwards how long all of it took. */
function Beside({ r: { drawn: d, step } }: { r: State }) {
  const now = useNow(250);
  const left = d.round ? Math.ceil((dueAt(d.round) - now) / 1000) : 0;
  const [big, small]: [ReactNode, ReactNode] = step === "waiting" && left > 0 ? [left, "seconds"] : step ? [null, null] : d.ms ? [`${(d.ms / 1000).toFixed(1)} s`, <><span className="wide">from press to proof</span><span className="tight">took</span></>] : !d.mine && d.checked ? ["Dec 25", "Drawn on"] : [null, null];
  if (big === null) return <div className="rn-clock" />;
  return (
    <dl className={`rn-clock ${step ? "live" : ""}`}>
      <dt>{small}</dt>
      <dd>{big}</dd>
    </dl>
  );
}

/** Three things make the number. Each has its place from the start, and is empty until it is on Stellar. */
function Piece({ name, hex, size, tx, now, done, kind = "", bit, children }: { name: string; hex: string | null; size: number; tx: string | null; now: boolean; done: boolean; kind?: string; bit?: Bit | null; children?: ReactNode }) {
  const bytes = hex?.match(/../g);
  const { round } = useRandom().drawn;
  return (
    <div className={`piece ${kind} ${done ? "done" : now ? "now" : ""} ${bit?.step === "refused" ? "no" : ""}`}>
      <header>
        <i aria-hidden="true">{done && <Tick />}</i>
        <b>{name}</b>
        {tx && <a href={txUrl(NET, tx)} target="_blank" rel="noreferrer" aria-label={`${name}: the transaction`}>{short(tx, 6, 4)}</a>}
      </header>
      <div className="cells" aria-hidden="true">
        {Array.from({ length: size }, (_, i) => {
          const v = bytes ? parseInt(bytes[i]!, 16) / 255 : null, bent = bit && i === size - 1;
          return <span key={i} className={bent ? (bit.step === "refused" ? "bent red" : "bent") : ""} style={{ "--v": v === null ? undefined : (0.16 + v * 0.84).toFixed(2), "--i": i } as CSSProperties} data-in={v !== null || undefined} />;
        })}
      </div>
      {kind === "drand" && <p className="rn-no">{round && <a className="link4" href={roundUrl(round)} target="_blank" rel="noreferrer">drand no. {round.toLocaleString("en-US")}</a>}</p>}
      {children}
    </div>
  );
}

/** `off`: there is no proof to bend yet. Its place stays, so nothing jumps when it comes. */
function BitButton({ off, bit, onClick }: { off: boolean; bit: Bit | null; onClick: () => void }) {
  if (off) return <div className="bit" />;
  return (
    <div className="bit">
      <Btn className="btn4" disabled={bit?.step === "asking"} onClick={onClick}>{bit && bit.step !== "asking" ? "Put it back" : "Change one bit"}</Btn>
      {bit && <p><span className={bit.real ? "ok" : ""}>As it was: {bit.real ? "accepted" : bit.step === "asking" ? "asking" : "no answer"}</span>{bit.real && <span className={bit.step === "refused" ? "no" : ""}>Changed: {bit.step === "refused" ? "refused" : bit.step === "asking" ? "asking" : "no answer"}</span>}</p>}
    </div>
  );
}

/** What makes it worth something, and right beside it where that ends. */
function Sentence() {
  const box = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => e!.isIntersecting && setSeen(true), { threshold: 0.35 });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);
  return (
    <section className="rn-word" ref={box}>
      <Curtain open={seen ? 0.46 : 0.08} className="full" />
      <h2>We can’t hide a number we don’t like. <em>We don’t know it either.</em></h2>
      <p><span className="c4">Testnet</span><span className="c4 warn">No audit</span><TapLink className="link4" to="/docs/vrf#what-it-does-not-do">What it can’t do</TapLink></p>
    </section>
  );
}

function Lines() {
  const [side, setSide] = useState<"page" | "contract">("page");
  const text = side === "page" ? PAGE_LINES : CONTRACT_LINES;
  return (
    <section className="rn-lines">
      <h2>Two calls.</h2>
      <div className="b5-code">
        <div className="b5-top">
          <Switch id="rn-side" label="Code" value={side} onChange={setSide} options={[["page", "Your page"], ["contract", "Your contract"]]} />
          <Copy text={text} label="Copy code" />
        </div>
        <pre className="rn-code" tabIndex={0} aria-label={side === "page" ? "TypeScript" : "Rust"}><code><Painted text={text} /></code></pre>
        <div className="b5-bar"><TapLink className="link4" to={side === "page" ? "/docs/vrf#from-a-page" : "/docs/vrf#from-a-contract"}>The whole of it</TapLink><BtnLink className="btn4" to="/build">Build with it</BtnLink></div>
      </div>
    </section>
  );
}

const TRAIL = [["Sales closed", "draw"], ["Our proof", "prove"], ["drand’s number", "finish"], ["Paid out", "pay"]] as const;

function Raffle() {
  const [r, setR] = useState<Played | null>(null);
  const [away, setAway] = useState(false);
  const read = () => (setAway(false), void readRound().then(setR, () => setAway(true)));
  useEffect(read, []);
  return (
    <section className="rn-raffle">
      <header>
        <h2>{r ? `Ticket ${r.ticket} won.` : "A real raffle."}</h2>
        <span className="c4">Our own test wallets</span>
      </header>
      <Tickets r={r} links />
      {away ? <p className="rn-why"><span>Stellar did not answer.</span><Btn className="btn4" onClick={read}>Try again</Btn></p> : (
        <footer>
          <p>{r ? <>{r.pot}<small>XLM to its owner</small></> : <span className="skeleton" />}</p>
          <ul className="trail">
            {TRAIL.map(([say, step]) => <li key={step}><a href={txUrl(NET, raffleTx(step))} target="_blank" rel="noreferrer">{say}</a></li>)}
          </ul>
          <a className="btn4" href={contractUrl(NET, deployment.raffle.contract)} target="_blank" rel="noreferrer">The contract</a>
        </footer>
      )}
    </section>
  );
}
