/** The four things an app gets from Lathra, each with the real thing at work in it. Every answer comes from this browser, from a recorded round, or from a contract on testnet. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { parseTdxQuote } from "@lathra/sdk";
import { QuotePlate, PARTS } from "../components/QuotePlate";
import { Press, Why } from "../components/Draw";
import { AnimatePresence, Btn, BtnLink, EASE, motion, useReducedMotion } from "../motion/kit";
import { NET, readHub, txUrl } from "../lib/net";
import { explain, type Result } from "../lib/quote";
import { MACHINE } from "../lib/machines";
import { SHOWN, askEnd } from "../lib/ends";
import { KEY_MADE } from "../lib/proofKey";
import { usePlace } from "../lib/place";
import { useRandom } from "../lib/random";
import { DID, HELD, PLAYED } from "../lib/recorded";
import { Cells, NumberField } from "./cells";

export type Said = { word: string; why?: string; good?: boolean } | null;
/** One answer, large: it takes the place of the one before. */
export function Answer({ say }: { say: Said }) {
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {say && (
        <motion.p key={say.word + (say.why ?? "")} className={`ans7 ${say.good === true ? "ok" : say.good === false ? "no" : ""}`} role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: EASE }}>
          <b>{say.word}</b>{say.why && <span>{say.why}</span>}
        </motion.p>
      )}
    </AnimatePresence>
  );
}
export function Block({ id, name, chips, act, say, className = "", children }: { id: string; name: string; chips?: ReactNode; act: ReactNode; say?: Said; className?: string; children: ReactNode }) {
  return (
    <article id={id} className={`blk7 ${className}`}>
      <header><h3>{name}</h3><div className="chips7">{chips}</div></header>
      <div className="blk-pic">{children}</div>
      <footer><div className="row4">{act}</div>{say !== undefined && <Answer say={say} />}</footer>
    </article>
  );
}

/** out of position, cost and cash, before the trade and after it */
const BYTES = HELD.map((h) => [h.position, h.cost, h.cash].map((x, i) => x.piece.slice(i * 6, i * 6 + 44)).join("") + h.position.piece.slice(-22)) as [string, string];
const TRADE = DID.findIndex((d) => d.say === "Add the trade");
/** What the server asked our encrypted account, and the one bit it got to read. */
function Fhe() {
  const [at, setAt] = useState(0);
  const [mine, take] = useState(false);
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  useEffect(() => {
    setOpen(false);
    const a = setTimeout(() => setOpen(true), reduce ? 0 : 1700);
    const b = mine || reduce ? 0 : setTimeout(() => document.visibilityState === "visible" && setAt((at + 1) % DID.length), 4200);
    return () => (clearTimeout(a), clearTimeout(b));
  }, [at, mine, reduce]);
  const d = DID[at]!;
  return (
    <Block id="accounts" name="Encrypted accounts" className="b-fhe" chips={<><span className="c4">Recorded {PLAYED}</span><span className="c4 warn">Key on our server</span></>} act={<BtnLink className="btn4 white xl" to="/trade/encrypted">Encrypted perps</BtnLink>}>
      <div className="ask7" role="radiogroup" aria-label="What was calculated on the encrypted account">
        {DID.map((x, i) => <button key={x.say} type="button" role="radio" aria-checked={i === at} className={i === at ? "on" : ""} onClick={() => (take(true), setAt(i))}><span>{x.say}</span><b>{(x.ms! / 1000).toFixed(1)} s</b></button>)}
      </div>
      <div className="ask-on">
        <Cells hex={BYTES[at > TRADE || (at === TRADE && open) ? 1 : 0]} cols={11} busy={!open} label="Position, cost and cash, encrypted" />
        <AnimatePresence mode="popLayout">
          {open && <motion.p key={at} className="ask-out" initial={{ opacity: 0, scale: reduce ? 1 : 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.28, ease: EASE }}><small>Opened</small><b>{d.yes === undefined ? "nothing" : d.yes ? "yes" : "no"}</b></motion.p>}
        </AnimatePresence>
      </div>
    </Block>
  );
}

const LEGEND = Object.entries(PARTS) as [keyof typeof PARTS, string][];
/** Our own machine's quote, byte by byte, and the contract that checks it. A press on a byte changes one bit of it. */
function Machine() {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [flipped, setFlipped] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const run = useRef(0);
  const at = usePlace();
  useEffect(() => {
    void fetch(MACHINE.quote).then((r) => r.arrayBuffer()).then((b) => setBytes(new Uint8Array(b)));
  }, []);
  async function ask(b: Uint8Array, spot: number | null) {
    const id = ++run.current;
    setBusy(true);
    setRes(null);
    let next: Result;
    try {
      next = { ok: true, att: await (await readHub()).checkAttestation(b), info: parseTdxQuote(b) };
    } catch (e) {
      next = explain(e as Error, b, spot);
    }
    if (id === run.current) setRes(next), setBusy(false);
  }
  function flip(spot: number) {
    const b = bytes!.slice();
    if (flipped !== null) b[flipped]! ^= 1;
    if (flipped === spot) return setBytes(b), setFlipped(null), void ask(b, null);
    b[spot]! ^= 1;
    setBytes(b);
    setFlipped(spot);
    void ask(b, spot);
  }
  const say: Said = busy ? { word: "Asking Stellar" } : !res ? null : res.ok ? { word: flipped === null ? "Real" : "Still passes", why: flipped === null ? "Intel signed it." : "Nobody signs that byte.", good: true } : { word: res.why === "Stellar did not answer." ? "No answer" : "Refused", why: res.why, good: false };
  return (
    <Block id="machine" name="Secure machine" className="b-tee" say={say} chips={<><a className="c4" href={txUrl(NET, MACHINE.tx)} target="_blank" rel="noreferrer">Ran Dec 25</a>{at?.attested ? <span className="c4 ok">Attested now</span> : <span className="c4 warn">Public server: not attested</span>}</>} act={<>
      {flipped === null ? <Btn className="btn4 white xl" disabled={busy || !bytes} onClick={() => void ask(bytes!, null)}>Ask Stellar</Btn> : <Btn className="btn4 white xl" onClick={() => flip(flipped)}>Repair it</Btn>}
      <BtnLink className="btn4 xl" to="/explorer/verify">Any quote</BtnLink>
    </>}>
      {bytes && <QuotePlate bytes={bytes} busy={busy} bad={res && !res.ok ? res.part : null} flipped={flipped} onFlip={flip} />}
      <ul className="leg7" aria-label="Parts of Intel's proof">{LEGEND.map(([k, v]) => <li key={k} className={k}>{v}</li>)}</ul>
    </Block>
  );
}

/** The seats that bid. Seat 0 sells. */
const SEATS = Array.from({ length: SHOWN.players - 1 }, (_, i) => i + 1);
/** The proof of a real auction, and the live contract that is asked who won. */
function Zk() {
  const [who, setWho] = useState(SHOWN.winner);
  const [say, setSay] = useState<Said>(null);
  const [busy, setBusy] = useState(false);
  async function ask(seat: number) {
    setWho(seat);
    setBusy(true);
    setSay({ word: "Asking Stellar" });
    const { is } = await askEnd(SHOWN.session, { ...SHOWN, winner: seat });
    setSay(is === "accepted" ? { word: "True", why: "The contract pays.", good: true } : is === "refused" ? { word: "Refused", why: "The proof says no.", good: false } : { word: "No answer", good: false });
    setBusy(false);
  }
  return (
    <Block id="zk" name="Zero-knowledge" className="b-zk" say={say} chips={<><a className="c4" href={txUrl(NET, SHOWN.tx)} target="_blank" rel="noreferrer">A real payout</a>{KEY_MADE !== "A" && <span className="c4 warn">Proof key made by us</span>}</>} act={<><Btn className="btn4 white xl" disabled={busy} onClick={() => void ask(who)}>Ask Stellar</Btn><BtnLink className="btn4 xl" to="/demos/auction">Sealed auction</BtnLink></>}>
      <div className="won7">
        <p>Who won?</p>
        <div role="radiogroup" aria-label="Who won?">{SEATS.map((s) => <button key={s} type="button" role="radio" aria-checked={s === who} disabled={busy} className={s === who ? "on" : ""} onClick={() => void ask(s)}><span>Bidder {s}</span>{s === who && <b>{SHOWN.price} XLM</b>}</button>)}</div>
      </div>
      <div className="prf7"><Cells hex={SHOWN.proof} cols={16} plain busy={busy} label={`The proof: ${SHOWN.proof.length / 2} bytes`} /><p><b>{SHOWN.proof.length / 2}</b> bytes, no bid</p></div>
    </Block>
  );
}

/** One draw: this browser's transaction, our proof, drand's number, and what they make. */
function Numbers() {
  const r = useRandom(), { drawn: d, step } = r;
  const rows = [
    [d.mine ? "Your draw" : "The draw", d.txs.draw, !!d.id && step !== "sending" && step !== "making"],
    ["Our proof", d.txs.prove, !!d.proof || (!step && !!d.txs.prove)],
    ["drand’s number", d.txs.finish, !!d.drand || (!step && !!d.txs.finish)],
  ] as const;
  return (
    <Block id="random" name="Random numbers" className="b-rnd" chips={<BtnLink className="c4" to="/random">{d.mine ? "Your draw" : "Drawn Dec 25"}</BtnLink>} act={<><Press r={r} tells /><BtnLink className="btn4 xl" to="/random">See a draw</BtnLink></>}>
      <div className="orb num7" data-step={step ?? "rest"}>
        <NumberField number={d.number} step={step} hex={(d.proof ?? "") + (d.signature ?? "") + (d.id ?? "") + (d.txs.draw ?? "") + (d.txs.prove ?? "")} />
        {d.number !== null && <b className="orb-n sr">{d.number}</b>}
      </div>
      <ol className="mix7">{rows.map(([name, tx, done]) => <li key={name} className={done ? "done" : step ? "now" : ""}>{tx ? <a href={txUrl(NET, tx)} target="_blank" rel="noreferrer">{name}</a> : <span>{name}</span>}</li>)}</ol>
      <Why r={r} />
    </Block>
  );
}

export const Blocks = () => <section className="blocks7" id="gets" aria-label="What Lathra gives an app"><Fhe /><Machine /><Zk /><Numbers /></section>;
