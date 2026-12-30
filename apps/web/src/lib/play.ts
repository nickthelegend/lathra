/** One session with the five calls, as a screen needs it: which call runs, what it took, what came back. Nothing here is made up: no step is done before its call returned. */
import { useCallback, useEffect, useRef, useState } from "react";
import { find, sendBack, type Found } from "./find";
import { openApp } from "./hosted";
import { NotConnected, link, type Session, type Settled, type State, type Terms, type Tx } from "./lathra";
import { plain, OFFLINE } from "./plain";
import { usePlace } from "./place";
import { FALSE_END, type Proven, type Result, type Sealed } from "@lathra/sdk";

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
  /** what Stellar has of a sealed bid, hex, in an auction that ends with a proof */
  commitment: string | null;
  /** the transaction that put it there, with this player's stake */
  paid: string | null;
  /** how such an auction ended, once Stellar's contract has said yes to it */
  proof: Proven | null;
  id: string | null;
  you: number;
  state: State | null;
  heard: Message[];
  /** every transaction of this browser, as it is confirmed */
  txs: Tx[];
  end: Settled | null;
  /** what the server has signed, before it is paid */
  result: Result | null;
  /** Unix ms from which on this page pays it out by itself, while it waits for the visitor. null: it doesn't wait */
  until: number | null;
  /** it runs in a secure machine that this browser has checked. undefined: it runs nowhere yet */
  attested?: boolean;
  /** the line to the server is lost, and it is being tried again */
  away: boolean;
  /** the server named an end that Stellar's contract refuses */
  lied: boolean;
  bad: { why: string; soft: boolean } | null;
}
const FRESH: Play = { now: null, done: {}, mine: null, sealed: null, commitment: null, paid: null, proof: null, id: null, you: 0, state: null, heard: [], txs: [], end: null, result: null, until: null, away: false, lied: false, bad: null };
/** The session this tab is in, so that a reload comes back to it. */
const kept = (app: string) => `lathra.play.${app}`;
/** `over`: it was paid. What this player sent is known to nobody else, so only this tab can still show it. */
interface Kept { id: string; message: object; sent: boolean; over?: boolean }
const keptIn = (app: string) => JSON.parse(sessionStorage.getItem(kept(app)) ?? "null") as Kept | null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Extra {
  /** another place on the site that plays the same app has another name, so that neither comes back to the other's session */
  as?: string;
  /** a signed result waits this many seconds for the visitor, who may look at it before it is paid (`pay`) */
  hold?: number;
}
/** `shown`: what this page says a session has. A friend's with other terms is refused. `id`: the session the address names, if it names one. */
export function usePlay(app: string, shown?: Pick<Terms, "stake" | "params">, id?: string, { as = app, hold }: Extra = {}) {
  const [p, set] = useState<Play>(FRESH);
  /** what the address leads to, until this browser is in it */
  const [found, setFound] = useState<Found | null>(id ? { is: "asking" } : null);
  /** the session on the screen */
  const at = useRef<string | null>(null);
  const line = useRef<Session | null>(null);
  const turn = useRef(0);
  /** when a result that waits is paid out, Unix ms */
  const due = useRef(Infinity);
  const leave = useCallback(() => {
    turn.current++;
    line.current?.close();
    line.current = null;
  }, []);
  useEffect(() => () => (leave(), void (at.current = null)), [leave]);

  /** `sure`: the page said that nobody can read this message, so it goes to a secure machine or nowhere */
  const run = useCallback(async (how: { terms: (me: string) => Terms } | { id: string }, message: object | null, sent = false, sure = false) => {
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
        const s = await ("id" in how ? lathra.open(how.id, shown) : openApp(lathra, app, how.terms(lathra.address)));
        if (!sure || s.attested) return s;
        s.close();
        throw new NotConnected("The secure machine stopped. Nothing was sent.");
      });
      line.current = s;
      at.current = s.id;
      up({ id: s.id, you: s.you, state: s.state, attested: s.attested });
      sessionStorage.setItem(kept(as), JSON.stringify({ id: s.id, message, sent }));
      await step("on", async () => {
        s.on("state", (state) => up({ state, commitment: s.commitment, away: false }));
        s.on("error", (e) => up(FALSE_END.includes((e as { code?: string }).code ?? "") ? { lied: true } : { away: true }));
        s.on("tx", (t) => up((q) => ({ txs: [...q.txs, t], ...(t.what === "deposit" && { paid: t.txHash }) })));
        s.on("proof", (proof) => up({ proof }));
        s.on("result", (result) => {
          if (!hold) return up({ result });
          due.current = Date.now() + hold * 1000;
          up({ result, until: due.current });
        });
        s.on("message", (m, replay) => up((q) => ({ heard: replay && q.heard.some((h) => JSON.stringify(h) === JSON.stringify(m)) ? q.heard : [...q.heard, m] })));
      });
      const { proven } = s.state;
      await step("deposit", async () => {
        const d = await s.deposit(proven ? { bid: (message as { bid?: string } | null)?.bid } : {});
        up({ commitment: s.commitment, paid: d.txHash, ...(d.bid && { mine: { bid: d.bid } }) }); // it can be an earlier one that landed first
        await running(s);
        return d;
      }, (d) => d.txs);
      // in a proven auction the bid belongs to the stake, and the session sends it by itself
      if (message && !sent && !proven) {
        await step("send", async () => {
          const r = await s.send(message);
          up({ sealed: r.sealed });
        });
        sessionStorage.setItem(kept(as), JSON.stringify({ id: s.id, message, sent: true }));
      }
      const end = await step("settle", async (from) => {
        const paid = s.settle(hold ? { after: () => (Date.now() < due.current ? Infinity : 0) } : {});
        await Promise.race([reached(s, (x) => x === "signed" || x === "failed").then(from), paid]);
        return paid;
      }, (d) => d.txs);
      sessionStorage.setItem(kept(as), JSON.stringify({ id: s.id, message, sent: true, over: true }));
      up({ end, until: null });
    } catch (e) {
      if (e instanceof Left) return;
      const why = plain((e as Error).message);
      up({ now: null, bad: { why, soft: why === OFFLINE || e instanceof NotConnected } });
    }
  }, [app, as, hold, shown, leave]);

  const look = useCallback(async (id: string, was: Kept | null) => {
    leave();
    const me = turn.current;
    at.current = id;
    set(FRESH);
    setFound({ is: "asking" });
    for (;;) {
      try {
        const { found, play } = await find(app, id);
        if (me !== turn.current) return;
        if (found.is === "mine" || (found.is === "free" && was)) return void run({ id }, was?.message ?? null, was?.sent ?? true);
        if (was && !play) sessionStorage.removeItem(kept(as)); // there is nothing to go back to
        if (play) set({ ...FRESH, ...play, mine: was?.message ?? null });
        setFound(found);
        // the others go on, or a stake is still in there: this page sees the end of it
        if (found.is === "stopped" && found.back) {
          if (await until(found.back.at + 6, () => me === turn.current)) await sendBack(id).catch(() => (me === turn.current && setFound({ ...found, failed: true }), sleep(15_000)));
        } else if (found.is === "busy") await sleep(5000);
        else return;
      } catch (e) {
        if (me === turn.current) set({ ...FRESH, bad: { why: plain((e as Error).message), soft: true } });
        return;
      }
      if (me !== turn.current) return;
    }
  }, [app, as, leave, run]);

  const sure = !!usePlace()?.attested;
  const there = found?.is === "free" && found.attested;
  // Before opening, replay the original action. Once there is an id, rejoin
  // that seat instead of starting a second round or submitting another stake.
  const retryOpening = useRef<() => void>(() => {});
  const start = useCallback((terms: (me: string) => Terms, message: object | null) => {
    retryOpening.current = () => void run({ terms }, message, false, sure);
    return run({ terms }, message, false, sure);
  }, [run, sure]);
  const join = useCallback((id: string, message: object) => run({ id }, message, false, there), [run, there]);
  const again = useCallback(() => (leave(), (at.current = null), sessionStorage.removeItem(kept(as)), setFound(null), set(FRESH)), [as, leave]);
  // an address with an id is looked up first; without one, a reload in the middle comes back to the same seat
  useEffect(() => {
    if (id && id === at.current) return;
    const was = keptIn(as);
    if (id) return void look(id, was?.id === id ? was : null);
    if (at.current) leave(), (at.current = null), setFound(null), set(FRESH); // the address was left
    if (was && !was.over) void run({ id: was.id }, was.message, was.sent);
  }, [as, id, leave, look, run]);
  /** Pays a result that waits: now, or in `seconds`. */
  const pay = useCallback((seconds = 0) => {
    due.current = Date.now() + seconds * 1000;
    set((q) => ({ ...q, until: seconds ? due.current : null }));
  }, []);
  const retry = () => {
    const previous = keptIn(as);
    if (id || p.id || (previous && !previous.over)) window.location.reload();
    else retryOpening.current();
  };
  return { p, found, start, join, again, pay, retry };
}
/** Waits until that time, in unix seconds. False: this page went on to something else. */
async function until(at: number, still: () => boolean): Promise<boolean> {
  while (still() && Date.now() / 1000 < at) await sleep(1000);
  return still();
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
