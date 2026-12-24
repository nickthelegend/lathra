/** What an app gets from Lathra: four things to press. Every answer comes from this browser or from the contract on testnet. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { fetchRound, hybridKeygen, parseTdxQuote, signHybrid, LathraError, type DrandRound, openSealed, seal, sealingKeys, type Sealed } from "@lathra/sdk";
import { Boil } from "./Minis";
import { QuotePlate } from "./QuotePlate";
import { AnimatePresence, Btn, BtnLink, EASE, motion } from "../motion/kit";
import { NET, readBeacon, readHub, txUrl } from "../lib/net";
import { hexOf } from "../lib/format";
import { explain, type Result } from "../lib/quote";
import { CLAIMS } from "../lib/claims";

type Say = { word: string; why?: string; good?: boolean } | null;

function Cell({ className, title, chip, say, children, foot }: { className: string; title: string; chip?: ReactNode; say: Say; children: ReactNode; foot: ReactNode }) {
  return (
    <article className={`get5 ${className} ${say?.good === true ? "ok" : say?.good === false ? "no" : ""}`}>
      <header><h3>{title}</h3>{chip}</header>
      <div className="get-obj">{children}</div>
      <footer>
        <AnimatePresence mode="wait" initial={false}>
          {say && (
            <motion.p key={say.word + (say.why ?? "")} className="get-say" role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ duration: 0.24, ease: EASE }}>
              <b>{say.word}</b>{say.why && <span>{say.why}</span>}
            </motion.p>
          )}
        </AnimatePresence>
        <div className="row4">{foot}</div>
      </footer>
    </article>
  );
}

const silent = (e: unknown): Say => ({ word: "No answer", why: (e as Error).message.slice(0, 80), good: false });

/** Type a secret, see it sealed, then try to open it: with the machine's key, and with any other. */
function SealedInput() {
  const keys = useMemo(sealingKeys, []);
  const [text, setText] = useState("My bid is 12");
  const [out, setOut] = useState<string | null>(null);
  const [say, setSay] = useState<Say>(null);
  const sealed: Sealed = useMemo(() => seal(keys.key, { text }, "landing", "you"), [keys, text]);
  const open = (secret: string) => {
    try {
      setOut((openSealed(secret, sealed, "landing", "you") as { text: string }).text);
      setSay({ word: "Opened", good: true });
    } catch {
      setOut(null);
      setSay({ word: "Stays shut", good: false });
    }
  };
  return (
    <Cell className="g-seal" title="Sealed inputs" say={say} foot={<>
      <Btn className="btn4 hot xl" onClick={() => open(keys.secret)}>Open it</Btn>
      <Btn className="btn4 xl" onClick={() => open(sealingKeys().secret)}>Another key</Btn>
    </>}>
      <input className="get-in" aria-label="Your secret" maxLength={60} spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); setOut(null); setSay(null); }} />
      <div className="get-bytes">
        <Boil hex={sealed.ct} className={out !== null ? "off" : ""} />
        {out !== null && <motion.p initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}>{out || "Nothing"}</motion.p>}
      </div>
    </Cell>
  );
}

/** Our own machine's quote, checked by the contract; then the same quote with one bit changed. */
function Machine() {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [flipped, setFlipped] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const run = useRef(0);
  useEffect(() => {
    void fetch("/samples/our_machine_2026-12-23.bin").then((r) => r.arrayBuffer()).then((b) => setBytes(new Uint8Array(b)));
  }, []);
  async function ask(b: Uint8Array, at: number | null) {
    const id = ++run.current;
    setBusy(true);
    setRes(null);
    let next: Result;
    try {
      next = { ok: true, att: await (await readHub()).checkAttestation(b), info: parseTdxQuote(b) };
    } catch (e) {
      next = explain(e as Error, b, at);
    }
    if (id === run.current) setRes(next), setBusy(false);
  }
  function flip(at: number) {
    const b = bytes!.slice();
    if (flipped !== null) b[flipped] ^= 1;
    if (flipped === at) return setBytes(b), setFlipped(null), void ask(b, null);
    b[at] ^= 1;
    setBytes(b);
    setFlipped(at);
    void ask(b, at);
  }
  const say: Say = busy ? { word: "Asking Stellar" } : !res ? null : res.ok ? { word: flipped === null ? "Real" : "Still passes", why: flipped === null ? "Intel signed it." : "Nobody signs that byte.", good: true } : { word: res.why === "Stellar did not answer." ? "No answer" : "Refused", why: res.why, good: false };
  return (
    <Cell className="g-tee" title="A machine Stellar checks" say={say} chip={<Link className="c4" to="/proof">Dec 23, before the apps</Link>} foot={<>
      {(!res || (!res.ok && flipped === null)) && <Btn className="btn4 hot xl" disabled={busy || !bytes} onClick={() => void ask(bytes!, flipped)}>Ask the contract</Btn>}
      {res && (flipped === null ? res.ok && <Btn className="btn4 hot xl" onClick={() => flip(48 + 136)}>Break one bit</Btn> : <Btn className="btn4 hot xl" onClick={() => flip(flipped)}>Repair it</Btn>)}
      <BtnLink className="btn4 xl" to="/explorer/verify">Any quote</BtnLink>
    </>}>
      {bytes && <QuotePlate bytes={bytes} busy={busy} bad={res && !res.ok ? res.part : null} flipped={flipped} onFlip={flip} />}
    </Cell>
  );
}

/** A signature drawn one cell per byte. 64 bytes against 3,309, at the same scale: the big one sets the size of a cell. */
function Sig({ bytes, on, cell, onCell }: { bytes: Uint8Array; on: boolean; cell: number; onCell?: (c: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const small = !onCell;
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      setW(width);
      if (!onCell) return;
      let c = Math.max(2, Math.floor(Math.sqrt((width * height) / bytes.length) * 4) / 4);
      while (c > 2 && Math.ceil(bytes.length / Math.floor(width / c)) * c > height) c -= 0.25;
      onCell(c);
    });
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, [bytes.length, onCell]);
  const cols = small ? 8 : Math.max(8, Math.floor(w / cell));
  const h = Math.ceil(bytes.length / cols) * cell;
  useEffect(() => {
    const c = cv.current;
    if (!c || !w) return;
    const dpr = devicePixelRatio || 1;
    c.width = cols * cell * dpr;
    c.height = h * dpr;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    const gap = cell > 6 ? 1.5 : 1;
    bytes.forEach((v, i) => {
      g.fillStyle = !on ? "rgba(246,238,247,0.07)" : small ? `rgba(255,246,251,${0.25 + (v / 255) * 0.75})` : `rgba(255,45,149,${0.12 + (v / 255) * 0.88})`;
      g.fillRect((i % cols) * cell, Math.floor(i / cols) * cell, cell - gap, cell - gap);
    });
  }, [bytes, on, w, cols, h, cell, small]);
  return <div ref={box} className="sig5"><canvas ref={cv} style={{ width: cols * cell, height: h }} aria-hidden="true" /></div>;
}

const PAYOUT = CLAIMS[0].tx; // the auction that four wallets played
/** One result, signed twice in this browser. The contract wants both. */
function Twice() {
  const s = useMemo(() => {
    const k = hybridKeygen(), digest = crypto.getRandomValues(new Uint8Array(32)), sig = signHybrid(digest, k.edSecret, k.pqSecret);
    return { ed: sig.ed, pq: sig.pq, ask: { digest: hexOf(digest), edKey: hexOf(k.keys.edPublic), signature: hexOf(sig.ed), pqKey: hexOf(k.keys.pqPublic) } };
  }, []);
  const [both, setBoth] = useState(true);
  const [cell, setCell] = useState(7);
  const [say, setSay] = useState<Say>(null);
  const [busy, setBusy] = useState(false);
  async function ask(withPq: boolean) {
    setBoth(withPq);
    setBusy(true);
    setSay({ word: "Asking Stellar" });
    try {
      await (await readHub()).checkHybridSignature({ ...s.ask, pqSignature: withPq ? hexOf(s.pq) : undefined });
      setSay({ word: "Both good", why: "This one would pay out.", good: true });
    } catch (e) {
      setSay(e instanceof LathraError && e.code === "PqSignatureMissing" ? { word: "Refused", why: "The post-quantum one is missing.", good: false } : silent(e));
    }
    setBusy(false);
  }
  return (
    <Cell className="g-sig" title="Paid on two signatures" say={say} chip={<a className="c4" href={txUrl(NET, PAYOUT)} target="_blank" rel="noreferrer">A real payout</a>} foot={<>
      <Btn className="btn4 hot xl" disabled={busy} onClick={() => void ask(true)}>Ask the contract</Btn>
      <Btn className="btn4 xl" disabled={busy} onClick={() => void ask(false)}>Leave one out</Btn>
    </>}>
      <div className="sig-a"><Sig bytes={s.ed} on cell={cell} /><b>ed25519</b></div>
      <div className={`sig-b ${both ? "" : "gone"}`}><Sig bytes={s.pq} on={both} cell={cell} onCell={setCell} /><b>ML-DSA-65<small>post-quantum</small></b></div>
    </Cell>
  );
}

/** drand's newest number, checked by the contract's own pairing; then the same signature under another round's name. */
function Random() {
  const [r, setR] = useState<DrandRound | null>(null);
  const [say, setSay] = useState<Say>(null);
  const [busy, setBusy] = useState(false);
  const roll = r ? Number(BigInt(`0x${r.randomness}`) % 100n) + 1 : null;
  async function draw(fake: boolean) {
    setBusy(true);
    setSay({ word: "Asking Stellar" });
    try {
      const got = fake && r ? r : await fetchRound("latest");
      setR(got);
      await (await readBeacon()).verifyRound(fake ? { ...got, round: got.round + 1 } : got);
      setSay({ word: "Fair", why: `drand no. ${got.round.toLocaleString("en-US")}`, good: true });
    } catch (e) {
      setSay(e instanceof LathraError && e.code === "InvalidSignature" ? { word: "Refused", why: "Not drand's number for that round.", good: false } : silent(e));
    }
    setBusy(false);
  }
  return (
    <Cell className="g-rand" title="A number nobody picks" say={say} foot={<>
      <Btn className="btn4 hot xl" disabled={busy} onClick={() => void draw(false)}>{r ? "Draw again" : "Draw 1 to 100"}</Btn>
      {r && <Btn className="btn4 xl" disabled={busy} onClick={() => void draw(true)}>Cheat</Btn>}
    </>}>
      <img src="/art/v4/feat-beacon.webp" width={1000} height={1239} alt="A glass orb with points of pink light" loading="lazy" />
      <AnimatePresence mode="popLayout">{roll !== null && <motion.b key={r!.round} className="roll" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 300, damping: 22 }}>{roll}</motion.b>}</AnimatePresence>
    </Cell>
  );
}

export function Gets() {
  return (
    <section className="gets" id="gets">
      <h2>What your app gets</h2>
      <div className="gets-in">
        <SealedInput />
        <Machine />
        <Twice />
        <Random />
      </div>
    </section>
  );
}
