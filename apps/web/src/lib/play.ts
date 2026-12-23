/** One session with the five calls, as a screen needs it: which call runs, what it took, what came back. Nothing here is made up: no step is done before its call returned. */
import { useCallback, useEffect, useRef, useState } from "react";
import { NotConnected, link, type Session, type Settled, type State, type Terms, type Tx } from "./lathra";
import type { Sealed } from "@lathra/sdk";

export const CALLS = ["open", "on", "deposit", "send", "settle"] as const;
export type Call = (typeof CALLS)[number];
export type Message = Record<string, unknown> & { type: string };
export interface Play {
  /** the call that runs now */
  now: Call | null;
  /** how long each finished call took in this browser, and its transactions */
  done: Partial<Record<Call, { ms: number; txs: Tx[] }>>;
  /** what this player sent, in clear: only this browser knows it */
  mine: object | null;
  /** exactly what left this browser */
  sealed: Sealed | null;
  id: string | null;
  you: number;
  state: State | null;
  heard: Message[];
  /** every transaction of this browser, as it is confirmed */
  txs: Tx[];
  end: Settled | null;
  bad: { why: string; soft: boolean } | null;
}
const FRESH: Play = { now: null, done: {}, mine: null, sealed: null, id: null, you: 0, state: null, heard: [], txs: [], end: null, bad: null };
/** The session this tab is in, so that a reload comes back to it. */
const kept = (app: string) => `lathra.play.${app}`;

export function usePlay(app: string) {
  const [p, set] = useState<Play>(FRESH);
  const line = useRef<Session | null>(null);
  const turn = useRef(0);
  const leave = useCallback(() => {
    turn.current++;
    line.current?.close();
    line.current = null;
  }, []);
  useEffect(() => leave, [leave]);

  const run = useCallback(async (how: { terms: (me: string) => Terms } | { id: string }, message: object | null, sent = false) => {
    leave();
    const me = turn.current;
    const up = (x: Partial<Play> | ((q: Play) => Partial<Play>)) => { if (me === turn.current) set((q) => ({ ...q, ...(typeof x === "function" ? x(q) : x) })); };
    const step = async <T,>(call: Call, f: (from: () => void) => Promise<T>, txs: (t: T) => Tx[] = () => []): Promise<T> => {
      up({ now: call });
      let t0 = performance.now();
      const out = await f(() => void (t0 = performance.now()));
      if (me !== turn.current) throw new Left();
      up((q) => ({ now: null, done: { ...q.done, [call]: { ms: performance.now() - t0, txs: txs(out) } } }));
      return out;
    };
    set({ ...FRESH, mine: message });
    try {
      const s = await step("open", async () => {
        const lathra = await link(app);
        return "id" in how ? lathra.open(how.id) : lathra.open(app, how.terms(lathra.address));
      });
      line.current = s;
      up({ id: s.id, you: s.you, state: s.state });
      sessionStorage.setItem(kept(app), JSON.stringify({ id: s.id, message, sent }));
      await step("on", async () => {
        s.on("state", (state) => up({ state }));
        s.on("tx", (t) => up((q) => ({ txs: [...q.txs, t] })));
        s.on("message", (m, replay) => up((q) => ({ heard: replay && q.heard.some((h) => JSON.stringify(h) === JSON.stringify(m)) ? q.heard : [...q.heard, m] })));
      });
      await step("deposit", async () => {
        const d = await s.deposit();
        await running(s);
        return d;
      }, (d) => d.txs);
      if (message && !sent) {
        await step("send", async () => {
          const r = await s.send(message);
          up({ sealed: r.sealed });
        });
        sessionStorage.setItem(kept(app), JSON.stringify({ id: s.id, message, sent: true }));
      }
      const end = await step("settle", async (from) => {
        const paid = s.settle();
        await Promise.race([reached(s, (x) => x === "signed" || x === "failed").then(from), paid]);
        return paid;
      }, (d) => d.txs);
      sessionStorage.removeItem(kept(app));
      up({ end });
    } catch (e) {
      if (e instanceof Left) return;
      up({ now: null, bad: { why: (e as Error).message, soft: e instanceof NotConnected } });
    }
  }, [app, leave]);

  const start = useCallback((terms: (me: string) => Terms, message: object) => run({ terms }, message), [run]);
  const join = useCallback((id: string, message: object) => run({ id }, message), [run]);
  const again = useCallback(() => (leave(), sessionStorage.removeItem(kept(app)), set(FRESH)), [app, leave]);
  // a reload in the middle comes back to the same seat
  useEffect(() => {
    const was = JSON.parse(sessionStorage.getItem(kept(app)) ?? "null") as { id: string; message: object; sent: boolean } | null;
    if (was) void run({ id: was.id }, was.message, was.sent);
  }, [app, run]);
  return { p, start, join, again };
}
/** Waits until the session is in one of these phases. */
const reached = (s: Session, there: (phase: State["phase"]) => boolean) => new Promise<void>((ok) => {
  const off = s.on("state", look);
  function look(x: State) {
    if (!there(x.phase)) return;
    off();
    ok();
  }
  look(s.state);
});
/** Everybody has paid in and the app runs. `send` would wait for this too, and its time would be Stellar's and not the message's. */
const running = (s: Session) => reached(s, (x) => !["seats", "opening", "deposits"].includes(x));
class Left extends Error {}

/** "0.4 s": measured here, never promised. */
export const secs = (ms: number) => (ms < 950 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);
