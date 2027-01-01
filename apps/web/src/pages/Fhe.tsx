/** /fhe: code on encrypted numbers, in an editor. It runs for real, and beside it stands what you, the relayer and the engine had of each number. */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Btn, BtnLink } from "../motion/kit";
import { EXAMPLES } from "../lib/fhe/examples";
import { planned, said } from "../lib/fhe/run";
import { useEngine, useRun } from "../lib/fhe/useRun";
import { RECORDED } from "../lib/fhe/recorded";
import { Hold, Lanes } from "../ui/Lanes";

const Editor = lazy(() => import("../ui/Editor"));

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
export default function FhePage() {
  const { hash } = useLocation();
  const nav = useNavigate();
  const ex = EXAMPLES.find((e) => `#${e.id}` === hash) ?? EXAMPLES[1]!;
  const [code, setCode] = useState(ex.code);
  const [broken, setBroken] = useState<number | null>(null);
  const [old, setOld] = useState(false);
  const engine = useEngine();
  const { run, go, replay, stop, clear } = useRun();
  const lanes = useRef<HTMLDivElement>(null);
  useEffect(() => (setCode(ex.code), setBroken(null), setOld(false), clear()), [ex]); // eslint-disable-line react-hooks/exhaustive-deps
  const on = run.is === "on", plan = useMemo(() => planned(code), [code]), tape = RECORDED[ex.id];
  const show = () => innerWidth < 1101 && lanes.current?.scrollIntoView({ behavior: "smooth" });
  const start = () => {
    if (on || !engine || broken) return;
    setOld(false);
    go(code);
    show();
  };
  const change = (c: string) => {
    if (c === code) return;
    setCode(c);
    if (run.is !== "rest") clear(), setOld(false);
  };
  const bad = run.bad ?? (broken ? { line: broken, message: "This is not finished yet." } : null);
  return (
    <main className="fx">
      <section className="fx-code" aria-label="Editor">
        <h1>Run code on encrypted numbers</h1>
        <nav className="fx-tabs" aria-label="Examples">{EXAMPLES.map((e) => <button key={e.id} type="button" aria-pressed={e === ex} disabled={on} onClick={() => nav(`#${e.id}`, { replace: true })}>{e.name}</button>)}</nav>
        <Suspense fallback={<div className="fx-edit" />}><Editor value={code} onChange={change} onRun={start} busy={on} marks={run.marks} onBroken={setBroken} /></Suspense>
        <output className={`fx-out ${bad ? "bad" : ""}`}>
          {run.out.map((x, i) => <b key={i}>{x}</b>)}
          {run.waits && <Hold until={run.waits.until} />}
          {bad && <span>{bad.line && <i>Line {bad.line}</i>}{said(bad.message, "freeIn" in bad ? bad.freeIn : undefined)}</span>}
        </output>
        <div className="fx-dock">
          {on ? <Btn className="btn4 xl" onClick={stop}>Stop</Btn> : engine === false && tape ? null
            : <Btn className={`btn4 xl ${run.is === "done" ? "white" : "hot"}`} disabled={!engine || !!broken} onClick={start}>{run.is === "done" && !old ? "Run again" : "Run"}<kbd>{MAC ? "⌘" : "Ctrl"} ↵</kbd></Btn>}
          {!on && !engine && tape && <Btn className="btn4 hot xl" onClick={() => (setCode(ex.code), setOld(true), replay(ex.code, tape.heard), show())}>Play the recording</Btn>}
          {engine === false && <span className="c4 warn">Not on this server yet</span>}
          {engine === null && <span className="c4 warn">Not connected</span>}
          {old && tape && <span className="c4">Recorded {tape.on}</span>}
          {!on && code !== ex.code && <button type="button" className="link4" onClick={() => change(ex.code)}>Reset</button>}
          <BtnLink className="link4 end" to="/docs/fhe#fhe-in-code">Docs</BtnLink>
        </div>
      </section>
      <div ref={lanes} className="fx-right"><Lanes run={run} plan={plan} lead={<p className="fx-key">Our server holds the key. A secure machine is built to keep it from us too.</p>} /></div>
    </main>
  );
}
