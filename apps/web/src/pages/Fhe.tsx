/** /fhe: code on encrypted numbers, in an editor. It runs for real, and beside it stands what you, the relayer and the engine had of each number. */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { SequencerClient, type SequencerError } from "@lathra/sdk";
import type { FheEngine } from "@lathra/sdk/fhe";
import { Btn, BtnLink } from "../motion/kit";
import { SEQUENCER_URL } from "../lib/net";
import { EXAMPLES } from "../lib/fhe/examples";
import { REST, hear, planned, said, type Run } from "../lib/fhe/run";
import type { Ask, Heard } from "../lib/fhe/run.worker";
import { RECORDED } from "../lib/fhe/recorded";
import { Lanes } from "../ui/Lanes";

const Editor = lazy(() => import("../ui/Editor"));

/** Is the engine there? `false`: the server answers and has none. null: nobody answers. undefined: not asked yet. */
type Engine = FheEngine | false | null | undefined;
function useEngine(): Engine {
  const [engine, set] = useState<Engine>();
  useEffect(() => {
    let off = false, id = 0;
    const look = async () => {
      let found: Engine;
      try {
        const { encrypted } = await new SequencerClient(SEQUENCER_URL).status();
        found = await new SequencerClient(SEQUENCER_URL + (encrypted ?? "")).call<FheEngine>("/fhe");
        if (!found?.key) found = false;
      } catch (e) {
        found = (e as SequencerError).status ? false : null;
      }
      if (off) return;
      set(found);
      id = window.setTimeout(() => void look(), found ? 60_000 : 15_000);
    };
    void look();
    return () => ((off = true), clearTimeout(id));
  }, []);
  return engine;
}

/** The worker is started with the page and lives until somebody stops it. */
function useRun() {
  const [run, set] = useState<Run>(REST);
  const worker = useRef<Worker | null>(null);
  const timers = useRef<number[]>([]);
  const lines = useRef<string[]>([]);
  const ready = useCallback(() => {
    if (worker.current) return worker.current;
    const w = new Worker(new URL("../lib/fhe/run.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<Heard>) => set((r) => hear(r, e.data, lines.current, performance.now()));
    w.onerror = () => set((r) => ({ ...r, is: "bad", bad: { line: null, message: "The code could not be started." } }));
    w.postMessage("warm");
    return (worker.current = w);
  }, []);
  const end = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);
  useEffect(() => (ready(), end), [ready, end]);
  return {
    run,
    go: (code: string) => {
      lines.current = code.split("\n");
      set({ ...REST, is: "on" });
      ready().postMessage({ code, server: SEQUENCER_URL } satisfies Ask);
    },
    /** a run that was written down, at its own speed */
    replay: (code: string, heard: Heard[]) => {
      end();
      lines.current = code.split("\n");
      set({ ...REST, is: "on" });
      timers.current = heard.map((m) => window.setTimeout(() => set((r) => hear(r, m, lines.current, performance.now())), m.at));
    },
    stop: () => (end(), ready(), set((r) => ({ ...r, is: "bad", rows: r.rows.map((x) => ({ ...x, since: null })), marks: Object.fromEntries(Object.entries(r.marks).filter(([, m]) => m.is !== "now")), bad: { line: null, message: "Stopped" } }))),
    clear: () => (end(), ready(), set(REST)),
  };
}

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
          {bad && <span>{bad.line && <i>Line {bad.line}</i>}{said(bad.message, "freeIn" in bad ? bad.freeIn : undefined)}</span>}
        </output>
        <div className="fx-dock">
          {on ? <Btn className="btn4 xl" onClick={stop}>Stop</Btn> : engine === false && tape ? null
            : <Btn className={`btn4 xl ${run.is === "done" ? "white" : "hot"}`} disabled={!engine || !!broken} onClick={start}>{run.is === "done" && !old ? "Run again" : "Run"}<kbd>{MAC ? "⌘" : "Ctrl"} ↵</kbd></Btn>}
          {!on && !engine && tape && <Btn className="btn4 hot xl" onClick={() => (setCode(ex.code), setOld(true), replay(ex.code, tape.heard), show())}>Play the recorded run</Btn>}
          {engine === false && <span className="c4 warn">Not on this server yet</span>}
          {engine === null && <span className="c4 warn">Not connected</span>}
          {old && tape && <span className="c4">Recorded {tape.on}</span>}
          {!on && code !== ex.code && <button type="button" className="link4" onClick={() => change(ex.code)}>Reset</button>}
          <BtnLink className="link4 end" to="/docs/fhe">Docs</BtnLink>
        </div>
      </section>
      <div ref={lanes} className="fx-right"><Lanes run={run} plan={plan} lead={<p className="fx-key">Our server holds the key. In a secure machine, nobody outside can read it.</p>} /></div>
    </main>
  );
}
