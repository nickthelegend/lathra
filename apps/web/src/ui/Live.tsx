/** The landing's piece of /fhe: the same five lines, run for real where they stand, and the same three columns. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Btn, BtnLink } from "../motion/kit";
import { EXAMPLES } from "../lib/fhe/examples";
import { planned, said } from "../lib/fhe/run";
import { RECORDED } from "../lib/fhe/recorded";
import { useEngine, useRun } from "../lib/fhe/useRun";
import { Hold, Lanes } from "./Lanes";

const ADD = EXAMPLES.find((e) => e.id === "add")!;
const CODE = ADD.code.split("\n").filter((l) => l && !l.startsWith("//"));
const PLAN = planned(ADD.code);
/** the whole example's line numbers, for these five */
const AT = ADD.code.split("\n").flatMap((l, i) => (l && !l.startsWith("//") ? [i + 1] : []));
const WORD = /(\b(?:const|await)\b|\b\w+(?=\()|\b\d+\b)/;
const Painted = ({ text }: { text: string }) => <>{text.split(WORD).map((w, i) => (i % 2 ? <span key={i} className={/^(const|await)$/.test(w) ? "k" : /^\d/.test(w) ? "s" : "f"}>{w}</span> : w))}</>;

export function Live() {
  const engine = useEngine(), { run, go, replay } = useRun(false);
  const box = useRef<HTMLElement>(null);
  const [old, setOld] = useState(false);
  const tape = RECORDED[ADD.id], on = run.is === "on", played = useRef(false);
  // once, when it comes into sight: the recorded run
  useEffect(() => {
    if (!tape) return;
    const io = new IntersectionObserver(([e]) => e!.isIntersecting && !played.current && ((played.current = true), setOld(true), replay(ADD.code, tape.heard)), { threshold: 0.35 });
    io.observe(box.current!);
    return () => io.disconnect();
  }, [tape]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = () => ((played.current = true), setOld(false), go(ADD.code));
  const code = useMemo(() => CODE.map((l, i) => [l, run.marks[AT[i]!]] as const), [run.marks]);
  return (
    <section ref={box} id="fhe" className="live7" aria-label="FHE">
      <div className="lv-code">
        <header><h2>FHE</h2><div className="chips7">{old && tape && <span className="c4">Recorded {tape.on}</span>}<span className="c4 warn">Key on our server</span></div></header>
        <ol className="code5">{code.map(([l, m]) => <li key={l} className={m?.is === "done" ? "done" : m?.is === "now" ? "now" : ""}><code><Painted text={l} /></code></li>)}</ol>
        <footer>
          {engine ? <Btn className="btn4 white xl" disabled={on && !old} onClick={start}>{on && !old ? "Running" : "Run it"}</Btn> : null}
          <BtnLink className={`btn4 xl ${engine ? "" : "white"}`} to="/fhe">Open the editor</BtnLink>
          {run.waits && <p className="lv-bad"><Hold until={run.waits.until} /></p>}
          {run.bad && <p className="lv-bad">{said(run.bad.message, run.bad.freeIn)}</p>}
        </footer>
      </div>
      <Lanes run={run} plan={PLAN} />
    </section>
  );
}
