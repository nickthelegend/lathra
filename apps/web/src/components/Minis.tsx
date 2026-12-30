/** The same small app twice: as its player sees it, and as the network does. Three apps, one machine behind them. */
import { useEffect, useMemo, useRef, useState } from "react";
import { seal, sealingKeys, type Sealed, type Side } from "@lathra/sdk";
import { Switch } from "./Veil";
import { useReducedMotion } from "../motion/kit";

export const DEMOS = {
  auction: { name: "Sealed auction", short: "Auction", to: "/demos/auction" },
  rps: { name: "Rock paper scissors", short: "Game", to: "/demos/rps" },
  perps: { name: "Private perps", short: "Perps", to: "/trade" },
} as const;
export type Demo = keyof typeof DEMOS;
/** Every app with a page of its own. The tender isn't built into the server: it is handed in, like a visitor's. */
export const APPS = { agents: { name: "Bots bid for a job", to: "/demos/agents" }, tender: { name: "Sealed tender", to: "/demos/tender" }, quick: { name: "Open tender", to: "/demos/open-tender" }, auction: DEMOS.auction, perps: DEMOS.perps, rps: DEMOS.rps } as const;
export type App = keyof typeof APPS;

export const HANDS = ["rock", "paper", "scissors"] as const;
export type Hand = (typeof HANDS)[number];

/** What a player would send, for each app. */
export interface Said { auction: { bid: string }; rps: { hand: Hand }; perps: { side: Side; size: number } }
export const START: Said = { auction: { bid: "12.5" }, rps: { hand: "rock" }, perps: { side: "long", size: 500 } };

/** Seals every change for real (X25519 + ChaCha20-Poly1305), to a key pair that lives and dies in this tab. */
export function useSealed(message: object, app: string): Sealed {
  const { key } = useMemo(sealingKeys, []);
  const text = JSON.stringify(message);
  return useMemo(() => seal(key, JSON.parse(text) as object, app, "you"), [key, text, app]);
}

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

const pct = (v: number, a: number, b: number) => ({ "--p": `${((v - a) / (b - a)) * 100}%` }) as React.CSSProperties;

const cap = (w: string) => w[0].toUpperCase() + w.slice(1);

/** The player's side: one real control per app. */
export function Yours({ app, said, set, id }: { app: Demo; said: Said; set: (s: Said) => void; id: string }) {
  if (app === "auction") {
    const bid = Number(said.auction.bid);
    return (
      <div className="mini auction">
        <span>My bid</span>
        <p className="mini-n">{said.auction.bid}<small>XLM</small></p>
        <input type="range" aria-label="Your bid in XLM" min={1} max={20} step={0.5} value={bid} style={pct(bid, 1, 20)} onChange={(e) => set({ ...said, auction: { bid: e.target.value } })} />
      </div>
    );
  }
  if (app === "rps")
    return (
      <div className="mini rps" role="radiogroup" aria-label="Your hand">
        {HANDS.map((h) => <button key={h} type="button" role="radio" aria-checked={said.rps.hand === h} className={said.rps.hand === h ? "on" : ""} onClick={() => set({ ...said, rps: { hand: h } })}>{cap(h)}</button>)}
      </div>
    );
  const { side, size } = said.perps;
  return (
    <div className="mini perps">
      <Switch id={id} label="Side" className="side" value={side} onChange={(v) => set({ ...said, perps: { side: v, size } })} options={[["long", "Long"], ["short", "Short"]]} />
      <p className="mini-n">{size.toLocaleString("en-US")}<small>XLM</small></p>
      <input type="range" aria-label="Size in XLM" min={100} max={5000} step={100} value={size} style={pct(size, 100, 5000)} onChange={(e) => set({ ...said, perps: { side, size: Number(e.target.value) } })} />
    </div>
  );
}

/** The network's side: the same places, filled with the bytes that would leave this browser. */
export function Theirs({ app, sealed }: { app: Demo; sealed: Sealed }) {
  const c = sealed.ct;
  return (
    <div className={`mini bytes ${app}`} role="img" aria-label={`${c.length / 2} sealed bytes`}>
      {app === "rps" ? (
        [0, 1, 2].map((i) => <Boil key={i} className="tile" hex={c.slice(i * 20, i * 20 + 10)} />)
      ) : (
        <>
          {app === "auction" ? <Boil className="lab" hex={c.slice(0, 6)} /> : <><Boil className="half" hex={c.slice(0, 8)} /><Boil className="half" hex={c.slice(14, 22)} /></>}
          <Boil className="num" hex={c.slice(440, 446)} />
          <Boil className="line" hex={c.slice(450, 520)} />
        </>
      )}
    </div>
  );
}

/** Shows these apps in turn until somebody takes over. */
export function useTurns(all: readonly Demo[], stop: boolean, ms = 5200) {
  const [app, setApp] = useState<Demo>(all[0]);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (stop || reduce) return;
    const t = setInterval(() => document.visibilityState === "visible" && setApp((a) => all[(all.indexOf(a) + 1) % all.length]), ms);
    return () => clearInterval(t);
  }, [all, stop, reduce, ms]);
  return [app, setApp] as const;
}
