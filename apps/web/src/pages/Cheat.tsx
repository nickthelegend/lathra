/** /cheat: five lies, sent to Stellar for real by a throwaway wallet, and what the contracts say to them. The words are lib/cheat.ts's outcomes: nothing here knows how a lie ends. */
import { useEffect, useRef, useState } from "react";
import { BIDDERS, FALSE, LIES, POT, PRICES, isTrue, send, type Doing, type Lie, type Outcome, type Said } from "../lib/cheat";
import { SHOWN } from "../lib/ends";
import { NET, txUrl } from "../lib/net";
import { readFirst } from "../lib/random";
import { AnimatePresence, Btn, BtnLink, EASE, SPRING, motion } from "../motion/kit";
import { Verdict, WORD } from "../components/Verdict";

const NAMES: Record<Lie, string> = { winner: "Winner", price: "Price", bit: "Proof", round: "Round", pot: "Pot" };
const DOING: Record<Doing, string> = { wallet: "Making a test wallet", truth: "Asking about the truth", open: "Opening a round", stakes: "Paying in twice", send: "Stellar decides" };

export function Cheat() {
  const [lie, setLie] = useState<Lie>("winner");
  const [said, setSaid] = useState<Said>(FALSE);
  const [out, setOut] = useState<Partial<Record<Lie, Outcome>>>({});
  const [busy, setBusy] = useState<{ lie: Lie; now: Doing } | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    void readFirst().catch(() => undefined); // the draw two of the lies are about, so it is there when they are picked
    return () => void (here.current = false);
  }, []);
  const run = async (l: Lie, s: Said) => {
    setLie(l);
    setOut((o) => ({ ...o, [l]: undefined }));
    setBusy({ lie: l, now: l === "pot" ? "open" : "truth" });
    const o = await send(l, s, (now) => setBusy({ lie: l, now }));
    setOut((x) => ({ ...x, [l]: o }));
    setBusy(null);
  };
  const all = async () => {
    setSaid(FALSE);
    setOut({});
    for (const l of LIES) {
      if (!here.current) return;
      await run(l, FALSE);
      await new Promise((r) => setTimeout(r, 1800)); // long enough to read what the contract said
    }
  };
  const change = (s: Partial<Said>) => {
    setSaid({ ...said, ...s });
    setOut({ ...out, [lie]: undefined }); // it was said about something else
  };
  const now = out[lie];
  const refused = LIES.filter((l) => out[l]?.is === "refused").length;
  const next = LIES.find((l) => !out[l] && l !== lie);
  const done = refused === LIES.length;
  const truth = isTrue(lie, said);
  return (
    <main className="cheat" data-busy={busy ? "" : undefined} data-is={now?.is}>
      <img className="cheat-bg" src="/art/v3/scene-refused.webp" width={1536} height={1024} alt="A chrome gate, barred by a beam of light, and a slip of glass it did not let in" />
      <div className="cheat-l">
        <h1 role="status">{done ? <>Five lies. <br />Five refused.</> : "Try to cheat."}</h1>
        <div className="slip-card cheat-slip">
          <Claim lie={lie} said={said} change={change} off={!!busy} />
          <div className="row4">
            {done && !busy ? <BtnLink className="btn4 hot xl" to="/build">Build with it</BtnLink>
              : now && !busy && next && !truth ? <Btn className="btn4 hot xl" onClick={() => setLie(next)}>Next lie</Btn>
              : <Btn className="btn4 hot xl" disabled={!!busy} onClick={() => void run(lie, said)}>{busy ? DOING[busy.now] : now && !truth ? "Send it again" : truth ? "Send the truth" : "Send it to Stellar"}</Btn>}
            <button type="button" className="link4" disabled={!!busy} onClick={() => void all()}>{done ? "Send them again" : "Send all five"}</button>
          </div>
          <p className="purse">A throwaway testnet wallet signs.</p>
        </div>
      </div>
      <div className="verdict-at" role="status">
        <AnimatePresence mode="popLayout" initial={false}>
          {now && !busy && <motion.div key={lie + JSON.stringify(said)} className={`verdict ${now.is}`} data-lie={lie} initial={{ opacity: 0, scale: 1.25 }} animate={{ opacity: 1, scale: 1 }} transition={SPRING}><Verdict o={now} /></motion.div>}
        </AnimatePresence>
      </div>
      <ol className="lies">
        {LIES.map((l) => {
          const o = out[l], at = busy?.lie === l;
          return (
            <li key={l}>
              <button type="button" className={o?.is ?? ""} aria-pressed={l === lie} disabled={!!busy && !at} onClick={() => setLie(l)}>
                <span>{NAMES[l]}</span>
                {at ? <i className="turns" aria-label="Asking" /> : o && <motion.b initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: EASE }}>{WORD[o.is]}</motion.b>}
              </button>
            </li>
          );
        })}
      </ol>
    </main>
  );
}

/** What is claimed, and the thing to change about it. The true answer is among the choices and says so. */
function Claim({ lie, said, change, off }: { lie: Lie; said: Said; change: (s: Partial<Said>) => void; off: boolean }) {
  if (lie === "winner") return (
    <fieldset disabled={off}>
      <legend>Name another winner</legend>
      <div className="pick">{BIDDERS.map((b) => <Pick key={b} on={said.winner === b} was={b === SHOWN.winner && "Won"} say={`Bidder ${b}`} onClick={() => change({ winner: b })}>{b}</Pick>)}</div>
      <About href={txUrl(NET, SHOWN.tx)}>A real auction, Dec 26</About>
    </fieldset>
  );
  if (lie === "price") return (
    <fieldset disabled={off}>
      <legend>Change the price</legend>
      <div className="pick">{PRICES.map((x) => <Pick key={x} on={said.price === x} was={x === SHOWN.price && "Paid"} onClick={() => change({ price: x })}>{x}</Pick>)}</div>
      <About href={txUrl(NET, SHOWN.tx)}>A real auction, Dec 26</About>
    </fieldset>
  );
  if (lie === "bit") return (
    <fieldset disabled={off}>
      <legend>Flip one bit of a proof</legend>
      <Cells byte={said.byte} set={(byte) => change({ byte })} />
      <About to="number" />
    </fieldset>
  );
  if (lie === "round") return (
    <fieldset disabled={off}>
      <legend>Use another drand round</legend>
      <div className="pick">{([[-1, "Before"], [0, "Promised"], [1, "After"]] as const).map(([d, say]) => <Pick key={d} on={said.round === d} onClick={() => change({ round: d })}>{say}</Pick>)}</div>
      <About to="number" />
    </fieldset>
  );
  return (
    <fieldset disabled={off}>
      <legend>Take the whole pot</legend>
      <p className="pot"><span>You <b>{2 * POT}<small>XLM</small></b></span><span>Other player <b>0<small>XLM</small></b></span></p>
      <p className="about">A new round, both signatures yours</p>
    </fieldset>
  );
}
function Pick({ on, was, say, onClick, children }: { on: boolean; was?: string | false; say?: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-pressed={on} aria-label={say && `${say}${was ? `, ${was}` : ""}`} onClick={onClick}>{children}{was && <small>{was}</small>}</button>;
}
function About(p: { href: string; children: React.ReactNode } | { to: "number" }) {
  const [tx, setTx] = useState<string | null>(null);
  const ours = "to" in p;
  useEffect(() => { if (ours) void readFirst().then((d) => setTx(d.txs.finish), () => undefined); }, [ours]);
  const href = ours ? tx && txUrl(NET, tx) : p.href;
  const say = ours ? "A real draw, Dec 25" : p.children;
  return <p className="about">{href ? <a className="link4" href={href} target="_blank" rel="noreferrer">{say}</a> : say}</p>;
}

/** The proof itself, a cell a byte. Pressing one changes its last bit; pressing it again puts it back. */
function Cells({ byte, set }: { byte: number | null; set: (byte: number | null) => void }) {
  const [proof, setProof] = useState<string | null>(null);
  useEffect(() => void readFirst().then((d) => setProof(d.proof), () => undefined), []);
  const bytes = proof?.match(/../g) ?? Array<string>(96).fill("00");
  return (
    <div className="cells" role="group" aria-label="The proof, 96 bytes">
      {bytes.map((b, i) => <button key={i} type="button" aria-pressed={byte === i} aria-label={`Byte ${i + 1}`} style={{ "--v": parseInt(b, 16) / 255 } as React.CSSProperties} onClick={() => set(byte === i ? null : i)} />)}
    </div>
  );
}
