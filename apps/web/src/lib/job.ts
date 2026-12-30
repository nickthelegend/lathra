/**
 * /demos/agents: one job, three bots, seven steps, every one of them done for real on testnet while the visitor watches.
 *
 * The job is given in the sealed tender (examples/tender): the lowest offer wins and is paid what it asked, and the others are told to
 * nobody. The bots are our server's own (apps/house/src/plays.ts) and not this page's, so the losing offers are never in this browser:
 * the page can't show them. packages/sdk/test/testnet/agents.testnet.test.ts looks for losing offers everywhere, scripts/pages.ts in this page.
 *
 * What it saw is kept in this tab, so that a reload in the middle, or after the end, shows the same run.
 */
import { SequencerError, type PaidIn } from "@lathra/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { FALSE, send, type Outcome } from "./cheat";
import { SHOWN, askEnd, type Answer } from "./ends";
import { TENDER } from "./hosted";
import { wallet } from "./lathra";
import { places, purses, type Place } from "./place";
import { plain } from "./plain";
import { usePlay } from "./play";
import { draw, goOn, useRandom, type Drawn } from "./random";
import { asker } from "./round";
import { STAKE } from "./tender";

export const JOB = "Translate a menu";
const TERMS = { stake: STAKE, params: { job: JOB } };
export const STEPS = ["Job", "Offers", "Winner", "Proof", "Checker", "Pay", "Machine"] as const;
/** After the last step. */
export const RECEIPT = STEPS.length + 1;

export interface Run {
  /** 0: nothing has happened. 1 to 7: a step. 8: the receipt */
  at: number;
  id: string | null;
  /** the server this job runs on, as it was then: a secure machine that starts later has nothing to do with it */
  ran: { attested: boolean; key: string | null; commit: string | null } | null;
  opened: string | null;
  /** the visitor's 20 XLM, on their way into the contract */
  locked: string | null;
  /** the bots' addresses, by seat: 1 to 3 */
  bots: string[];
  /** everything this browser was told by the app, in order and as it came */
  told: string[];
  /** seats, in the order their offers came in */
  asked: number[];
  /** sha256 of each sealed offer, in the same order. The server names them with its result, and Stellar gets the hash over them all */
  log: string[] | null;
  won: { seat: number; price: string } | null;
  /** our server's signature under the result */
  signature: string | null;
  /** how the contract answered to the other auction's proof */
  checked: Answer | null;
  drawn: Pick<Drawn, "id" | "number" | "proof" | "round" | "signature" | "txs"> | null;
  paid: { tx: string; payouts: string[] } | null;
  lie: Outcome | null;
  /** the same pay, added to the winner's encrypted total. null: no server here keeps any, or it isn't there yet */
  purse: PaidIn | null;
  /** this browser asked for that total, which is another's */
  peek: { is: "refused" | "silent"; why: string } | null;
}
const FRESH: Run = { at: 0, id: null, ran: null, opened: null, locked: null, bots: [], told: [], asked: [], log: null, won: null, signature: null, checked: null, drawn: null, paid: null, lie: null, purse: null, peek: null };
const KEPT = "lathra.agents";
const read = (): Run => ({ ...FRESH, ...(JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Run | null) });

/** The two bots that didn't win. */
export const losers = (r: Run) => [1, 2, 3].filter((seat) => seat !== r.won?.seat);
/** 1 to 50 is the one with the lower seat. */
export const checkerOf = (r: Run, number = r.drawn?.number ?? null) => (number ? losers(r)[number > 50 ? 1 : 0]! : null);
/** Every transaction of the run, in order. */
export const receipt = (r: Run): [what: string, tx: string][] =>
  ([
    ["Job posted", r.opened], ["20 XLM locked", r.locked], ["Lie refused", r.lie?.is === "refused" ? r.lie.tx : null],
    ["Draw", r.drawn?.txs.draw], ["Its proof", r.drawn?.txs.prove], ["Its number", r.drawn?.txs.finish], ["Winner paid", r.paid?.tx],
  ] as const).flatMap(([what, tx]) => (tx ? [[what, tx]] : []));

/** Has this step happened? */
export const done = (r: Run, at = r.at): boolean => [true, !!r.locked, r.asked.length === 3, !!r.won, r.checked?.is === "accepted", !!r.drawn, !!r.paid, true, true][at]!;

export function useJob() {
  const { p, start, again: leave, pay, retry: reconnect } = usePlay(TENDER, TERMS, undefined, { as: "agents", hold: 75 });
  const random = useRandom();
  const [r, set] = useState(read);
  const [lying, setLying] = useState(false);
  const up = useCallback((x: Partial<Run> | ((r: Run) => Partial<Run>)) => set((r) => {
    const next = { ...r, ...(typeof x === "function" ? x(r) : x) };
    sessionStorage.setItem(KEPT, JSON.stringify(next));
    return next;
  }), []);
  const now = useRef(r);
  now.current = r;

  // the job, as this browser hears of it
  const { id, paid, end, txs, state, heard, result } = p;
  useEffect(() => {
    if (!id || !state) return;
    const given = heard.find((m) => m.type === "given") as unknown as { seat: number; price: string } | undefined;
    const signed = result ?? end?.result;
    up((r) => ({
      id, bots: state.players.slice(1).flatMap((x) => x.address ?? []),
      opened: txs.find((t) => t.what === "opened")?.txHash ?? r.opened, locked: paid ?? r.locked,
      told: heard.length ? heard.map((m) => JSON.stringify(m)) : r.told,
      asked: heard.length ? heard.flatMap((m) => (m.type === "asked" ? [m.seat as number] : [])) : r.asked,
      log: signed?.log ?? r.log, signature: signed?.signature ?? r.signature,
      won: given ? { seat: given.seat, price: given.price } : r.won,
      paid: end && !end.refunded ? { tx: end.txHash, payouts: end.payouts } : r.paid,
    }));
  }, [id, paid, end, txs, state, heard, result, up]);

  const { attested } = p;
  useEffect(() => {
    if (!id || attested === undefined) return;
    let here = true;
    const say = (key: string | null, commit: string | null) => here && up((r) => (r.ran ? {} : { ran: { attested, key, commit } }));
    void places().then((all) => {
      const s = all.find((x) => x.attested === attested)?.status as (Place["status"] & { commit?: string }) | undefined;
      say(s?.enclaveKey ?? null, s?.commit ?? null);
    }, () => say(null, null));
    return () => void (here = false);
  }, [id, attested, up]);

  // the same pay on an account that stays encrypted, where a server keeps them
  const winner = r.won && r.bots[r.won.seat - 1];
  const [noPurse, setNoPurse] = useState<string | null>(null);
  const owed = r.paid && !r.purse ? `${winner} ${r.id}` : null;
  useEffect(() => {
    if (!owed) return;
    let here = true;
    setNoPurse(null);
    const [player, session] = owed.split(" ") as [string, string];
    void purses().then((at) => at?.seq.payIn(player, session)).then((purse) => here && purse && up({ purse }), (e: Error) => here && setNoPurse(plain(e.message)));
    return () => void (here = false);
  }, [owed, up]);
  /** Asks for the winner's total with this browser's own key. The server has to refuse, and for that reason: a clock that is off gets a 401 too. */
  const peek = useCallback(async () => {
    up({ peek: null });
    try {
      const at = await purses();
      if (!at?.status.orderKey || !winner) throw new Error("No server answers.");
      await at.seq.openAccount({ ...asker(wallet()), address: winner }, at.status.orderKey);
      up({ peek: { is: "silent", why: "It was opened. That must not happen." } });
    } catch (e) {
      up({ peek: { is: e instanceof SequencerError && /^only the player/.test(e.message) ? "refused" : "silent", why: plain((e as Error).message) } });
    }
  }, [winner, up]);

  // the draw this step asked for, and not an earlier one of this browser
  const { drawn, step: drawing, bad: noDraw } = random;
  const asks = r.at === 5 && !r.drawn;
  const before = useRef<string | null>(null);
  useEffect(() => {
    if (!asks || drawing || !drawn.mine || !drawn.checked || drawn.id === before.current || drawn.number === null) return;
    const { id, number, proof, round, signature, txs } = drawn;
    up({ drawn: { id, number, proof, round, signature, txs } });
  }, [asks, drawing, drawn, up]);

  const check = useCallback(async () => {
    up({ checked: null });
    const checked = await askEnd(SHOWN.session, SHOWN);
    up({ checked });
  }, [up]);
  const go = useCallback(() => {
    const at = now.current.at + 1;
    if (at > RECEIPT) return;
    if (at === 1) {
      set(FRESH);
      void start((me) => ({ players: [me, "bot", "bot", "bot"], ...TERMS }), null);
    }
    if (at === 4) void check();
    if (at === 5) (before.current = drawn.id), void draw();
    if (at === 6) pay();
    up({ at });
  }, [start, check, pay, up, drawn.id]);
  /** What failed, once more. */
  const retry = useCallback(() => {
    if (p.bad?.soft) return reconnect();
    if (now.current.at === 4) void check();
    if (now.current.at === 5) void (drawn.mine && drawn.id !== before.current ? goOn() : draw());
  }, [check, drawn, p.bad, reconnect]);
  const again = useCallback(() => (leave(), sessionStorage.removeItem(KEPT), set(FRESH)), [leave]);
  /** The same proof with another winner, sent to Stellar. */
  const cheat = useCallback(async () => {
    setLying(true);
    up({ lie: null });
    const lie = await send("winner", FALSE, () => undefined);
    up({ lie });
    setLying(false);
  }, [up]);

  const stopped = r.at > 0 && r.at < 7 && !r.paid && (p.bad?.why ?? (end?.refunded ? "Every stake went back." : null));
  const trouble = stopped || (asks && !drawing && noDraw?.why) || (r.at === 4 && r.checked && r.checked.is !== "accepted" ? (r.checked.is === "silent" ? "Stellar doesn’t answer." : `Stellar refused it: ${r.checked.code}`) : null);
  return { r, p, random, noPurse, peek, lying, trouble: trouble || null, stopped: !!stopped && !p.bad?.soft, go, retry, again, cheat };
}
export type Job = ReturnType<typeof useJob>;
