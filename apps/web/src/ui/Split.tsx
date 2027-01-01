/** The same account twice: what its owner sees, and the bytes the server holds and calculates with. */
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, EASE, motion, useReducedMotion } from "../motion/kit";
import { Cipher, orderText } from "../components/Veil";
import { money } from "../lib/format";
import { Time } from "../lib/useNow";
import { DID, HELD, ORDER_BYTES, PLAYED, ROUND, SAW, type Did, type Held } from "../lib/recorded";
import { Cells } from "./cells";

/** A number that runs to its new value. */
export function Roll({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, set] = useState(value);
  const at = useRef(value);
  const reduce = useReducedMotion();
  useEffect(() => {
    const from = at.current;
    if (from === value) return;
    if (reduce) return void set((at.current = value));
    const t0 = performance.now();
    let raf = requestAnimationFrame(function tick(t) {
      const p = Math.min(1, (t - t0) / 700);
      set((at.current = p === 1 ? value : from + (value - from) * (1 - (1 - p) ** 4)));
      if (p < 1) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [value, reduce]);
  return <>{format(shown)}</>;
}

/** An account, in XLM and millionths of a dollar. */
export interface Mine { position: number; cost: number; cash: number }
const whole = (n: number) => Math.round(Math.abs(n)).toLocaleString("en-US");
const ROWS = [["position", "Position"], ["cost", "Cost"], ["cash", "Cash"]] as const;
/** Of the 32 bytes the server tells of a number, the 26 that stand here. Each number starts a little later, so what repeats in them stands under nothing like it. */
const COLS = 13;
const part = (piece: string, row: number) => piece.slice(row * 6, row * 6 + COLS * 4);

interface SplitProps {
  mine: Mine;
  /** null: not known yet */
  held: Held | null;
  /** it calculates with them now */
  busy: boolean;
  you?: string;
  server?: string;
  /** beside the two headings */
  left?: ReactNode;
  right?: ReactNode;
  footLeft?: ReactNode;
  footRight?: ReactNode;
  /** the other side's account, in bytes: nobody here sees more of it */
  bot?: string;
  /** in the server's place, where accounts are not encrypted */
  room?: ReactNode;
  /** an order on its way over the line */
  fly?: ReactNode;
  className?: string;
}
export function Split({ mine, held, busy, you = "You see", server = "The server holds", left, right, footLeft, footRight, bot, room, fly, className = "" }: SplitProps) {
  return (
    <div className={`sp7 ${busy ? "busy" : ""} ${bot ? "duo" : ""} ${room ? "plain" : ""} ${className}`}>
      <header className="sp-l"><h2>{you}</h2>{left}</header>
      {room ? <div className="sp-room">{room}</div> : <header className="sp-r"><h2>{server}</h2>{held && <span className="sp-size"><b>{held.position.bytes.toLocaleString("en-US")}</b> bytes each</span>}{right}</header>}
      {ROWS.map(([k, name], row) => (
        <div key={k} className="sp-row">
          <p className="sp-l">
            <span>{name}</span>
            <b className={k === "position" && mine.position ? (mine.position > 0 ? "up" : "down") : ""}><Roll value={k === "position" ? mine.position : k === "cost" ? Math.abs(mine.cost) : mine.cash} format={k === "position" ? whole : (n) => money(n / 1e6)} /><small>{k === "position" ? "XLM" : "USDC"}</small></b>
          </p>
          {!room && <div className="sp-r">{held ? <Cells hex={part(held[k].piece, row)} cols={COLS} busy={busy} label={`${name}, encrypted`} /> : <span className="cells7 none" style={{ "--cols": COLS } as React.CSSProperties} />}</div>}
        </div>
      ))}
      {bot && <div className="sp-row sp-bot"><p className="sp-l"><span>Bot</span><em>Hidden</em></p><div className="sp-r"><Cells hex={bot} cols={33} plain busy={busy} label="The bot's account, encrypted" /></div></div>}
      <footer className="sp-l">{footLeft}</footer>
      {!room && <footer className="sp-r">{footRight}</footer>}
      <AnimatePresence>{fly}</AnimatePresence>
    </div>
  );
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** The steps of one match. `at`: the one that runs, for about `ms`, and `since` when if it is a live one: whoever comes in the middle of it sees how far it is. Every time on it is the server's own. */
export function Steps({ did, at, ms, since }: { did: Did[]; at: number; ms: number; since?: number }) {
  const read = useContext(Time);
  const gone = useMemo(() => (since ? Math.max(0, read() - since) : 0), [at, since]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <ol className="steps7">
      {did.map((d, i) => (
        <li key={d.say} className={i < at ? "done" : i === at ? "now" : ""}>
          <i><i style={i === at ? { animationDuration: `${ms}ms`, animationDelay: `${-gone}ms` } : undefined} /></i>
          <span>{d.say}</span>
          <b>{i < at && d.yes !== undefined ? (d.yes ? "yes" : "no") : d.ms === null ? "–" : secs(d.ms)}</b>
        </li>
      ))}
    </ol>
  );
}

/** The order leaves in plain words and lands as the bytes the server was sent. */
export function Fly({ plain, sealed }: { plain: string; sealed: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div className="fly7" initial={reduce ? { opacity: 0 } : { opacity: 0, x: "-70%" }} animate={{ opacity: 1, x: "0%" }} exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.86, y: -60 }} transition={{ duration: 0.9, ease: EASE }} aria-hidden="true">
      <Cipher from={plain} to={sealed.slice(0, 26)} delay={420} ms={700} />
    </motion.div>
  );
}

/** rest, order, the four steps, and the account as it was afterwards */
const BEATS = [1500, 1900, ...DID.map((d) => 900 + d.ms! / 14), 4600];
const LAST = BEATS.length - 1;
/** The recorded round, over and over. It stands still while nobody looks, and for whoever asked for less motion. */
export function Recorded({ className, tag, footLeft }: { className?: string; /** for the corner */ tag?: ReactNode; footLeft?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const [beat, setBeat] = useState(0);
  const [on, setOn] = useState(true);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setOn(e!.isIntersecting), { threshold: 0.2 });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);
  const at = reduce ? LAST : beat;
  useEffect(() => {
    if (reduce || !on) return;
    const id = setTimeout(() => setBeat((b) => (b + 1) % BEATS.length), BEATS[at]);
    return () => clearTimeout(id);
  }, [at, on, reduce]);
  const after = Number(at === LAST), step = at - 2, order = orderText(ROUND.order);
  return (
    <div ref={box} className="rec7">
      <Split
        className={className}
        mine={SAW[after]!}
        held={HELD[after]!}
        busy={step >= 0 && !after}
        right={<span className="c4">{tag ?? `Recorded ${PLAYED}`}</span>}
        fly={at === 1 && <Fly key="fly" plain={order} sealed={ORDER_BYTES} />}
        footLeft={footLeft ?? <p className={`ord7 ${at >= 1 ? "on" : ""}`}>{order}</p>}
        footRight={<Steps did={DID} at={step} ms={BEATS[at]!} />}
      />
    </div>
  );
}
