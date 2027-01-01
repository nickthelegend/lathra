/** What a player sends in each app, and the bytes that leave the page instead. */
import { useEffect, useRef } from "react";
import type { Side } from "@lathra/sdk";
import { useReducedMotion } from "../motion/kit";

export type Demo = "auction" | "rps" | "perps";

export const HANDS = ["rock", "paper", "scissors"] as const;
export type Hand = (typeof HANDS)[number];

/** What a player would send, for each app. */
export interface Said { auction: { bid: string }; rps: { hand: Hand }; perps: { side: Side; size: number } }

const HEX = "0123456789abcdef";
/** Hex that boils for a moment when it changes, then stands still. */
export function Boil({ hex, className = "", ms = 420 }: { hex: string; className?: string; ms?: number }) {
  const el = useRef<HTMLSpanElement>(null);
  const reduce = useReducedMotion();
  const was = useRef(hex);
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    if (reduce || was.current === hex) return void (node.textContent = hex);
    was.current = hex;
    const settle = Array.from(hex, () => 0.25 + Math.random() * 0.75);
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = (now - t0) / ms;
      node.textContent = p >= 1 ? hex : Array.from(hex, (c, i) => (p >= settle[i] ? c : HEX[(Math.random() * 16) | 0])).join("");
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [hex, ms, reduce]);
  return <span ref={el} className={`hx ${className}`} aria-hidden="true">{hex}</span>;
}
