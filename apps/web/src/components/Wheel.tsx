/** A drum of names you roll with the wheel, a finger or the arrow keys. The one in the light is the one you open. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useMotionValue, useMotionValueEvent, useSpring, useTransform, type MotionValue } from "motion/react";
import { AnimatePresence, motion, useReducedMotion } from "../motion/kit";

/** Degrees between two names on the drum. */
const STEP = 24;

export interface WheelItem { key: string; name: string; to: string }

export function Wheel<T extends WheelItem>({ items, label, lens }: { items: T[]; label: string; lens: (item: T) => ReactNode }) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const last = items.length - 1;
  const clamp = (n: number) => Math.max(0, Math.min(last, n));
  const [start] = useState(() => (reduce ? 0 : clamp(7)));
  const target = useMotionValue(start);
  const pos = useSpring(target, { stiffness: 110, damping: 22 });
  const [at, setAt] = useState(start);
  useMotionValueEvent(pos, "change", (p) => setAt(clamp(Math.round(p))));

  const roll = (to: number) => {
    const t = clamp(Math.round(to));
    target.set(t);
    if (reduce) pos.jump(t);
  };
  useEffect(() => roll(0), []); // eslint-disable-line react-hooks/exhaustive-deps

  // a round that opened meanwhile rolls in from above
  const first = useRef(items[0]?.key);
  useEffect(() => {
    const grown = items.findIndex((i) => i.key === first.current);
    first.current = items[0]?.key;
    if (grown < 1) return;
    const was = target.get();
    target.jump(was + grown);
    pos.jump(was + grown);
    if (was < 0.5) roll(0);
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  const rowHeight = () => (box.current?.querySelector(".wh-lens") as HTMLElement).offsetHeight;
  const free = useRef({ target, clamp, roll, rowHeight });
  free.current = { target, clamp, roll, rowHeight };
  useEffect(() => {
    let idle: ReturnType<typeof setTimeout>;
    const el = box.current!;
    const spin = (e: WheelEvent) => {
      const w = free.current;
      const from = w.target.get();
      const to = w.clamp(from + e.deltaY / w.rowHeight());
      if (to === from) return; // at either end the page scrolls on
      e.preventDefault();
      w.target.set(to);
      clearTimeout(idle);
      idle = setTimeout(() => free.current.roll(w.target.get()), 120);
    };
    el.addEventListener("wheel", spin, { passive: false });
    return () => (clearTimeout(idle), el.removeEventListener("wheel", spin));
  }, []);

  const drag = useRef<{ y: number; from: number; moved: boolean } | null>(null);
  const item = items[at];
  return (
    <div
      ref={box}
      className="wh"
      role="group"
      aria-label={label}
      onKeyDown={(e) => {
        const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 5, PageUp: -5 }[e.key];
        if (!by) return;
        e.preventDefault();
        roll(target.get() + by);
      }}
      onPointerDown={(e) => (drag.current = { y: e.clientY, from: target.get(), moved: false })}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !e.buttons) return;
        const dy = e.clientY - d.y;
        if (!d.moved && Math.abs(dy) < 6) return;
        if (!d.moved) (d.moved = true), e.currentTarget.setPointerCapture(e.pointerId);
        target.set(clamp(d.from - dy / rowHeight()));
      }}
      onPointerUp={() => drag.current?.moved && roll(target.get())}
      onPointerCancel={() => roll(target.get())}
      onClickCapture={(e) => {
        if (drag.current?.moved) e.preventDefault(), e.stopPropagation();
        drag.current = null;
      }}
      onDragStart={(e) => e.preventDefault()}
    >
      <div className="wh-lens" aria-hidden="true" />
      <div className="wh-drum">
        {items.map((it, i) => Math.abs(i - at) < 6 && <Name key={it.key} i={i} pos={pos} item={it} on={i === at} pick={() => roll(i)} />)}
      </div>
      <AnimatePresence mode="popLayout" initial={false}>
        {item && (
          <motion.div key={item.key} className="wh-info" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.06 } }} transition={{ duration: 0.16 }}>
            {lens(item)}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Name({ i, pos, item, on, pick }: { i: number; pos: MotionValue<number>; item: WheelItem; on: boolean; pick: () => void }) {
  const transform = useTransform(pos, (p) => `rotateX(${(p - i) * STEP}deg) translateZ(var(--drum))`);
  const opacity = useTransform(pos, (p) => Math.max(0, 1 - Math.abs(i - p) * 0.27));
  return (
    <motion.div className={`wh-name ${on ? "on" : ""}`} style={{ transform, opacity }}>
      <Link to={item.to} tabIndex={on ? 0 : -1} aria-hidden={!on} aria-label={`Open ${item.name}`} onClick={(e) => { if (!on) e.preventDefault(), pick(); }}>{item.name}</Link>
    </motion.div>
  );
}
