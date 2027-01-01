/** You, the relayer and the engine: what each of them really had of every number, side by side. */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, EASE, motion, useReducedMotion } from "../motion/kit";
import type { Row, Run } from "../lib/fhe/run";
import { Cells } from "./cells";

const size = (n: number) => `${n.toLocaleString("en-US")} bytes`;
const time = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const number = (s: string) => (/^-?\d+$/.test(s) ? Number(s).toLocaleString("en-US") : s);

/** A long number is written smaller, so that it stays in its place. */
const long = (s: string) => ({ "--len": Math.max(4, s.length) }) as React.CSSProperties;

/** Runs from the moment the relayer passed it on. */
function Clock({ since }: { since: number }) {
  const [now, set] = useState(since);
  useEffect(() => {
    const id = setInterval(() => set(performance.now()), 100);
    return () => clearInterval(id);
  }, []);
  return <em>{Math.max(0, (now - since) / 1000).toFixed(1)} s</em>;
}

/** The engine calculates a round of private perps first. The run goes on by itself after it. */
export function Hold({ until }: { until: number }) {
  const [now, set] = useState(() => performance.now());
  useEffect(() => {
    const id = setInterval(() => set(performance.now()), 250);
    return () => clearInterval(id);
  }, []);
  const left = Math.ceil((until - now) / 1000);
  return <span className="hold">The engine is busy. {left > 0 ? `Goes on in ${left} s.` : "Going on."}</span>;
}

/** Six bytes in a line, and as many lines as there is room for. */
const ROWS = [12, 12, 6, 5, 3, 3];
function Tile({ by, piece, rows, busy, label, tags }: { by: string; piece: string | null; rows: number; busy?: boolean; label: string; tags: (React.ReactNode | false)[] }) {
  const reduce = useReducedMotion();
  return (
    <div className={`fx-tile ${piece ? "" : "none"}`}>
      <span className="fx-by">{by}</span>
      <span className="cells7 fx-empty" style={{ "--cols": 6 } as React.CSSProperties} aria-hidden="true">{Array.from({ length: rows * 6 }, (_, i) => <i key={i} />)}</span>
      <AnimatePresence initial={false}>
        {piece && (
          <motion.div key="bytes" className="fx-bytes" initial={reduce ? { opacity: 0 } : { clipPath: "inset(0 100% 0 0)" }} animate={reduce ? { opacity: 1 } : { clipPath: "inset(0 0% 0 0)" }} exit={{ opacity: 0 }} transition={{ duration: 0.5, ease: EASE }}>
            <Cells key={Math.min(piece.length, rows * 12)} hex={piece.slice(0, rows * 12)} cols={6} busy={busy} label={label} />
          </motion.div>
        )}
      </AnimatePresence>
      {piece && <p className="fx-tags">{tags.filter(Boolean).map((t, i) => <span key={i}>{t}</span>)}</p>}
    </div>
  );
}

function Line({ r, rows, rest }: { r: Row; rows: number; /** planned, and not run yet */ rest: boolean }) {
  const reduce = useReducedMotion();
  const name = r.name || (r.how ?? "number");
  const engine = r.held?.piece ?? (r.since === null ? null : r.how === null ? r.carried!.piece : r.from);
  return (
    <li className={`fx-row ${rest ? "rest" : ""} ${r.opened !== null ? "open" : ""}`}>
      <div className="fx-you">
        <span className="fx-name">{name}</span>
        {r.typed !== null ? <b className="fx-n" style={long(number(r.typed))}>{number(r.typed)}</b> : r.how && r.how !== name && <b className="fx-how">{r.how}</b>}
        {r.sealed && <span className="fx-sealed"><Cells hex={r.sealed.piece.slice(0, 24)} cols={12} plain label={`${name}, encrypted here`} /><small><span>encrypted in </span>{time(r.sealed.ms)}</small></span>}
        {r.signed && r.opened === null && <small className="fx-sign">You sign</small>}
        <AnimatePresence>
          {r.opened !== null && (
            <motion.p className="fx-open" role="status" initial={reduce ? { opacity: 0 } : { x: "101%" }} animate={reduce ? { opacity: 1 } : { x: 0 }} transition={{ duration: 0.5, ease: EASE }}>
              <span>{name}</span><b style={long(number(r.opened))}>{number(r.opened)}</b><small>Signed by you</small>
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      <Tile by="Relayer" piece={r.carried?.piece ?? null} rows={rows} label={`What the relayer carried of ${name}`} tags={[r.carried && `${r.carried.to === "you" ? "←" : "→"} ${size(r.carried.bytes)}`]} />
      <Tile by="Engine" piece={engine} rows={rows} busy={r.since !== null} label={`What the engine holds of ${name}`} tags={[r.held && size(r.held.bytes), r.since !== null ? <Clock since={r.since} /> : r.held && r.how !== null && `in ${time(r.held.ms)}`]} />
    </li>
  );
}

const WHO = [["You", "public key"], ["Relayer", "no key"], ["Engine", "holds the key"]] as const;
/** `plan`: the numbers the code is going to make. Their places stand empty until they are there. */
export function Lanes({ run, plan, lead }: { run: Run; plan: Row[]; lead?: React.ReactNode }) {
  const all = run.is === "done" ? run.rows : [...run.rows, ...plan.slice(run.rows.length)];
  const rows = ROWS[Math.min(all.length, ROWS.length - 1)]!;
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = list.current!, li = el.children[run.rows.length - 1] as HTMLElement | undefined;
    if (li && el.scrollHeight > el.clientHeight + 4) el.scrollTo({ top: li.offsetTop - el.clientHeight + li.offsetHeight, behavior: "smooth" });
  }, [run.rows.length]);
  return (
    <section className="fx-lanes" aria-label="Who sees what">
      <header>{WHO.map(([who, key]) => <div key={who} className={who === "You" && run.key ? "has" : ""}><h2>{who}</h2><p>{key}</p></div>)}</header>
      <ol ref={list} className={all.length > 3 ? "many" : ""}>{all.map((r, i) => <Line key={i} r={r} rows={rows} rest={i >= run.rows.length} />)}</ol>
      {lead}
    </section>
  );
}
