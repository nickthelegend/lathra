/** Bytes as they are: one cell each, its digits in it and its colour as bright as the byte. The same bytes always draw the same picture. */
import { memo, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "../motion/kit";

const STOPS = [[0, 30, 10, 26], [110, 122, 16, 80], [200, 255, 45, 149], [255, 255, 150, 206]] as const;
/** From almost black over plum to pink. */
export function glow(v: number): string {
  const k = STOPS.findIndex(([at]) => v <= at);
  if (k < 1) return "rgb(30,10,26)";
  const [a, b] = [STOPS[k - 1]!, STOPS[k]!], t = (v - a[0]) / (b[0] - a[0]);
  return `rgb(${[1, 2, 3].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)).join(",")})`;
}
const ink = (v: number) => (v > 172 ? "#25020f" : "#ffd9ec");
export const bytesIn = (hex: string) => hex.match(/../g) ?? [];

const COL_MS = 42, ROW_MS = 60, ROLL_MS = 360;
/** `busy`: somebody calculates with them. When the bytes change, each cell rolls to its new one, from the left to the right. */
export const Cells = memo(function Cells({ hex, cols, busy = false, plain = false, label }: { hex: string; cols: number; busy?: boolean; /** without digits */ plain?: boolean; label: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [first] = useState(() => bytesIn(hex));
  const was = useRef(hex);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (was.current === hex) return;
    const from = bytesIn(was.current), to = bytesIn(hex), all = [...box.current!.children] as HTMLElement[];
    was.current = hex;
    const put = (i: number, b: string) => {
      const v = parseInt(b, 16);
      if (!plain) all[i]!.firstElementChild!.textContent = b;
      all[i]!.style.background = glow(v);
      all[i]!.style.color = ink(v);
    };
    const left = new Set(to.keys());
    const finish = () => left.forEach((i) => all[i] && put(i, to[i]!));
    if (reduce) return finish();
    const t0 = performance.now(), start = to.map((_, i) => (i % cols) * COL_MS + Math.floor(i / cols) * ROW_MS);
    const rolls = new Set<number>();
    let raf = 0;
    const tick = (now: number) => {
      for (const i of left) {
        const t = now - t0 - start[i]!;
        if (t < 0) continue;
        if (from[i] === to[i] || !all[i]) { left.delete(i); continue; }
        if (!rolls.has(i)) {
          rolls.add(i);
          (plain ? all[i]! : all[i]!.firstElementChild!).animate(plain ? [{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }] : [{ transform: "none" }, { transform: "translateY(-180%)", offset: 0.499 }, { transform: "translateY(180%)", offset: 0.5 }, { transform: "none" }], { duration: ROLL_MS, easing: "ease-in-out" });
        }
        if (t > ROLL_MS / 2) put(i, to[i]!), left.delete(i);
      }
      if (left.size) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => (cancelAnimationFrame(raf), finish());
  }, [hex, cols, plain, reduce]);
  return (
    <span ref={box} className={`cells7 ${busy ? "busy" : ""} ${plain ? "plain" : ""}`} style={{ "--cols": cols } as React.CSSProperties} role="img" aria-label={label}>
      {first.map((b, i) => <i key={i} aria-hidden="true" style={{ background: glow(parseInt(b, 16)), color: ink(parseInt(b, 16)) }}>{plain ? null : <b>{b}</b>}</i>)}
    </span>
  );
});

/** What is sealed, and whose bytes this page does not have, is covered with the bytes of a proof that Stellar took. */
export function weave(hex: string) {
  const all = bytesIn(hex).map((b) => parseInt(b, 16));
  const cells = all.map((v, i) => `<rect x='${(i % 16) * 20 + 1}' y='${Math.floor(i / 16) * 20 + 1}' width='18' height='18' fill='${glow(v)}'/>`).join("");
  document.documentElement.style.setProperty("--sealed", `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='320' height='320'>${cells}</svg>`)}")`);
}

const FONT = ["01110100011001110101110011000101110", "00100011000010000100001000010001110", "01110100010000100010001000100011111", "11111000100010000010000011000101110", "00010001100101010010111110001000010", "11111100001111000001000011000101110", "00110010001000011110100011000101110", "11111000010001000100010000100001000", "01110100011000101110100011000101110", "01110100011000101111000010001001100"];
/** Is there a dot of the number at this place? */
function dots(text: string, cols: number, rows: number): Uint8Array {
  const on = new Uint8Array(cols * rows), w = text.length * 6 - 1, x0 = Math.round((cols - w) / 2), y0 = Math.floor((rows - 7) / 2);
  [...text].forEach((c, k) => [...FONT[Number(c)]!].forEach((bit, i) => bit === "1" && (on[(y0 + Math.floor(i / 5)) * cols + x0 + k * 6 + (i % 5)] = 1)));
  return on;
}
/** A number written in the bytes that made it. While nobody knows it, the cells run. */
export function NumberField({ number, hex, step, bad = false, cols = 25, rows = 11 }: { number: number | null; hex: string; step: string | null; /** Stellar refused what it was made of */ bad?: boolean; cols?: number; rows?: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const now = useRef({ number, hex, step, bad });
  now.current = { number, hex, step, bad };
  const reduce = useReducedMotion();
  useEffect(() => {
    const c = cv.current!, g = c.getContext("2d")!, n = cols * rows, lit = new Float32Array(n), shown = new Float32Array(n).fill(40);
    let raf = 0, last = 0, size = "";
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 40 || document.visibilityState === "hidden") return;
      last = t;
      const { number: num, hex: h, step: s, bad: no } = now.current, bytes = bytesIn(h), on = num === null ? null : dots(String(num), cols, rows);
      const w = c.clientWidth, hgt = c.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
      if (`${w} ${hgt}` !== size) (size = `${w} ${hgt}`), (c.width = w * dpr), (c.height = hgt * dpr);
      const cw = w / cols, ch = hgt / rows;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, hgt);
      for (let i = 0; i < n; i++) {
        const wave = Math.sin(t / 320 + (i % cols) * 0.45 + Math.floor(i / cols) * 0.7);
        const aim = s && !reduce ? (Math.random() < 0.16 ? Math.random() * 235 : shown[i]! * 0.97 + wave * 7) : (bytes.length ? parseInt(bytes[(i * 7) % bytes.length]!, 16) : 90) * 0.5;
        shown[i] = s && !reduce ? Math.max(0, aim) : shown[i]! + (aim - shown[i]!) * (reduce ? 1 : 0.14);
        lit[i] = lit[i]! + ((on?.[i] && !s ? 1 : 0) - lit[i]!) * (reduce ? 1 : 0.16);
        g.fillStyle = glow(shown[i]!);
        g.fillRect((i % cols) * cw + 1, Math.floor(i / cols) * ch + 1, cw - 2, ch - 2);
        if (lit[i]! > 0.02) (g.globalAlpha = lit[i]!), (g.fillStyle = no ? "#ff4d63" : "#fff6fb"), g.fillRect((i % cols) * cw + 1, Math.floor(i / cols) * ch + 1, cw - 2, ch - 2), (g.globalAlpha = 1);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cols, rows, reduce]);
  return <canvas ref={cv} className="nf7" aria-hidden="true" />;
}
