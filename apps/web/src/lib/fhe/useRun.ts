/** The engine behind /fhe, and one run of some code on it. */
import { useCallback, useEffect, useRef, useState } from "react";
import { SequencerClient, type SequencerError } from "@lathra/sdk";
import type { FheEngine } from "@lathra/sdk/fhe";
import { SEQUENCER_URL } from "../net";
import { REST, hear, type Run } from "./run";
import type { Ask, Heard } from "./run.worker";

/** Is the engine there? `false`: the server answers and has none. null: nobody answers. undefined: not asked yet. */
export type Engine = FheEngine | false | null | undefined;
export function useEngine(): Engine {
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

/** The worker is started with the page, or with the first run if it is not `early`, and lives until somebody stops it. */
export function useRun(early = true) {
  const [run, set] = useState<Run>(REST);
  const worker = useRef<Worker | null>(null);
  const timers = useRef<number[]>([]);
  const lines = useRef<string[]>([]);
  const ready = useCallback(() => {
    if (worker.current) return worker.current;
    const w = new Worker(new URL("./run.worker.ts", import.meta.url), { type: "module" });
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
  useEffect(() => (early && ready(), end), [ready, end, early]);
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
    stop: () => (end(), early && ready(), set((r) => ({ ...r, is: "bad", waits: null, rows: r.rows.map((x) => ({ ...x, since: null })), marks: Object.fromEntries(Object.entries(r.marks).filter(([, m]) => m.is !== "now")), bad: { line: null, message: "Stopped" } }))),
    clear: () => (end(), early && ready(), set(REST)),
  };
}
