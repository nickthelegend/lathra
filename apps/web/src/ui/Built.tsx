/** What runs on Lathra today, drawn by what each of them hides. */
import { useMemo } from "react";
import { TapLink } from "../motion/kit";
import { usePrices } from "../lib/round";
import { SHOWN } from "../lib/ends";
import { HELD } from "../lib/recorded";
import { bytesIn, glow } from "./cells";

const KIND = {
  encrypted: { to: "/trade/encrypted", name: "Encrypted perps", tag: "FHE" },
  auction: { to: "/demos/auction", name: "Sealed auction", tag: "Zero-knowledge" },
  open: { to: "/demos/open-tender", name: "Open tender", tag: "Time lock" },
  agents: { to: "/demos/agents", name: "Bots bid for a job", tag: "AI agents" },
  random: { to: "/random", name: "Random number", tag: "VRF" },
  perps: { to: "/trade", name: "Private perps", tag: "Sealed orders" },
  tender: { to: "/demos/tender", name: "Sealed tender", tag: "Own app" },
  rps: { to: "/demos/rps", name: "Rock paper scissors", tag: "Game" },
} as const;
export type Demo = keyof typeof KIND;
export const ALL = Object.keys(KIND) as Demo[];

const bytes = bytesIn(HELD[1].position.piece.slice(-64) + HELD[1].cost.piece.slice(-64) + HELD[1].cash.piece.slice(-64) + SHOWN.proof).map((b) => parseInt(b, 16));
const cell = (i: number) => glow(bytes[(i * 11) % bytes.length]!);
const grid = (w: number, h: number, n: number, pick: (x: number, y: number, i: number) => string | null) =>
  Array.from({ length: w * h }, (_, i) => [i % w, Math.floor(i / w), i] as const).map(([x, y, i]) => {
    const fill = pick(x, y, i);
    return fill && <rect key={i} x={x * n + 1} y={y * n + 1} width={n - 2} height={n - 2} fill={fill} />;
  });

/** XLM's last prices, and behind them what the server has: bytes. */
function Chart({ dark = false }: { /** on pink */ dark?: boolean }) {
  const prices = usePrices();
  const bars = useMemo(() => {
    const v = prices.map((p) => p.micro), lo = Math.min(...v), hi = Math.max(...v);
    return v.map((x) => Math.round(2 + ((x - lo) / Math.max(1, hi - lo)) * 9));
  }, [prices]);
  return <svg viewBox="0 0 440 280" preserveAspectRatio="xMidYMid slice" aria-hidden="true">{grid(22, 14, 20, (x, y, i) => (bars.length && 13 - y === bars[Math.min(bars.length - 1, x)] ? "#fff6fb" : 13 - y < (bars[Math.min(bars.length - 1, x)] ?? 5) ? (dark ? `rgba(22,3,13,${(0.34 + (bytes[(i * 11) % bytes.length]! / 255) * 0.66).toFixed(2)})` : cell(i)) : null))}</svg>;
}
const Pic = ({ kind }: { kind: Demo }) => {
  if (kind === "encrypted") return <Chart />;
  const box = (body: React.ReactNode) => <svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid meet" aria-hidden="true">{body}</svg>;
  // five bids, one of them won
  if (kind === "auction") return box(grid(16, 10, 20, (x, y, i) => { const k = Math.floor((x - 1) / 3), h = [4, 9, 6, 7, 5][k]; return (x - 1) % 3 === 2 || x < 1 || h === undefined || 10 - y > h ? null : k === 1 ? "#fff6fb" : cell(i); }));
  // prices behind a clock that opens them all at once
  if (kind === "open") return box(<>{grid(16, 10, 20, (x, y, i) => { const r = Math.hypot(x - 7.5, y - 4.5); return r < 4.8 && r > 3.3 ? (Math.atan2(x - 7.5, 4.5 - y) > -2.4 ? cell(i) : "#3a1029") : null; })}<path d="M160 100V62M160 100l22 14" stroke="#fff6fb" strokeWidth="8" fill="none" /></>);
  if (kind === "agents") return box(grid(16, 10, 20, (x, y, i) => { const k = Math.floor(x / 5), a = x % 5; if (x > 14 || a > 3) return null; const eye = y === 4 && (a === 0 || a === 3); return y > 1 && y < 8 ? (eye ? "#fff6fb" : k === 1 ? "#ff2d95" : cell(i)) : y === 1 && a === 1 ? "#ff8ac7" : null; }));
  if (kind === "random") return box(grid(16, 10, 20, (x, y, i) => ([[3, 2], [7, 2], [3, 6], [7, 6], [5, 4]].some(([a, b]) => (x - 3 === a! || x - 3 === a! + 0) && y === b! + 1) ? "#fff6fb" : x > 3 && x < 13 && y > 0 && y < 9 ? cell(i) : null)));
  if (kind === "perps") return box(grid(16, 10, 20, (x, y, i) => (x < 8 ? (y % 2 === 0 && x > 7 - [3, 5, 4, 7, 6][y / 2]! ? (y < 5 ? "#35d98a" : "#ff4d63") : null) : y % 2 === 0 ? cell(i) : null)));
  if (kind === "tender") return box(grid(16, 10, 20, (x, y, i) => { const k = Math.floor(x / 5), a = x % 5; if (x > 14 || a > 3 || y < 2 || y > 7) return null; return k === 2 && y === 2 ? null : y - 2 === a || y - 2 === 3 - a ? "#3a1029" : cell(i); }));
  return box(grid(16, 10, 20, (x, y, i) => (x < 7 && y > 1 && y < 8 && x > 0 ? cell(i) : x > 8 && x < 15 && y > 1 && y < 8 && (x % 2 === 1 || y > 4) ? "#fff6fb" : null)));
};

export const Built = ({ only = ALL }: { only?: readonly Demo[] }) => (
  <div className="built7">
    {only.map((k, i) => (
      <TapLink key={k} className={`dem7 d-${k}`} to={KIND[k].to} i={i}>
        <span className="dem-pic"><Pic kind={k} /></span>
        <span className="dem-say"><b>{KIND[k].name}</b><span className="c4">{KIND[k].tag}</span></span>
      </TapLink>
    ))}
  </div>
);

/** Every demo on one screen: ours with the encrypted accounts large, the others in rows. */
export const Rows = () => (
  <>
    <TapLink className="lead7" to={KIND.encrypted.to} i={0}>
      <span className="dem-say"><b>{KIND.encrypted.name}</b><span className="c4">{KIND.encrypted.tag}</span></span>
      <span className="dem-pic"><Chart dark /></span>
    </TapLink>
    <nav className="rows7" aria-label="More demos">
      {ALL.slice(1).map((k, i) => (
        <TapLink key={k} to={KIND[k].to} i={i + 1}>
          <span className="dem-pic"><Pic kind={k} /></span><b>{KIND[k].name}</b><span className="c4">{KIND[k].tag}</span>
        </TapLink>
      ))}
    </nav>
  </>
);
