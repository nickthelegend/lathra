/** The veil: a glass curtain that hides orders and parts to show the one public number. */
import { useEffect, useState, type ReactNode } from "react";
import type { PerpOrder } from "@lathra/sdk";
import { motion, useReducedMotion } from "../motion/kit";

/** Heavy cloth: a little slow to start, no bounce. */
export const DRAPE = { type: "spring", stiffness: 90, damping: 20, mass: 1 } as const;

/** Two mirrored halves. `open` runs from 0 (shut) to 1 (gone); the pleats bunch up as they move. */
export function Curtain({ open, className = "", children }: { open: number; className?: string; children?: ReactNode }) {
  const half = (dir: -1 | 1) => ({ x: `${dir * open * 100}%`, scaleX: 1 - open * 0.4 });
  return (
    <div className={`veil ${className}`} aria-hidden="true">
      <motion.div className="veil-half left" initial={false} animate={half(-1)} transition={DRAPE} />
      <motion.div className="veil-half right" initial={false} animate={half(1)} transition={DRAPE} />
      {children}
    </div>
  );
}

const HEX = "0123456789abcdef";
/** Turns `from` into `to` one character at a time: an order becoming its own ciphertext. */
export function Cipher({ from, to, className = "", ms = 700, delay = 0 }: { from: string; to: string; className?: string; ms?: number; delay?: number }) {
  const reduce = useReducedMotion();
  const [text, setText] = useState(from);
  useEffect(() => {
    if (reduce) return setText(to);
    const n = Math.max(from.length, to.length);
    const flip = Array.from({ length: n }, (_, i) => 0.15 + 0.55 * (i / n) + 0.3 * Math.random());
    const t0 = performance.now() + delay;
    let raf = 0;
    const tick = (now: number) => {
      const p = (now - t0) / ms;
      setText(Array.from({ length: Math.round(from.length + (n - from.length) * Math.min(1, Math.max(0, p) * 1.4)) }, (_, i) =>
        p >= flip[i] ? (to[i] ?? "") : p > flip[i] - 0.18 ? HEX[Math.floor(Math.random() * 16)] : (from[i] ?? "")).join(""));
      if (p < 1) raf = requestAnimationFrame(tick);
      else setText(to);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [from, to, ms, delay, reduce]);
  return <span className={`cipher ${className}`} aria-label={to}><span aria-hidden="true">{text}</span></span>;
}

export const orderText = (o: Pick<PerpOrder, "side" | "size">) => `${o.side === "long" ? "Long" : "Short"} ${o.size.toLocaleString("en-US")} XLM`;

/** Pill switch with a sliding white thumb. */
export function Switch<T extends string>({ label, value, onChange, options, id, className = "" }: {
  label: string; value: T; onChange: (v: T) => void; options: readonly (readonly [T, ReactNode])[]; id: string; className?: string;
}) {
  return (
    <div className={`sw ${className}`} role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} data-v={v} className={v === value ? "on" : ""} onClick={() => onChange(v)}>
          {v === value && <motion.span layoutId={id} layoutDependency={value} className="sw-thumb" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
}
