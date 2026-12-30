/** One sealed offer: it waits, it is sealed, it opens for the winner, or it burns with what is in it. */
import { useEffect, useRef } from "react";
import { EASE, motion, useReducedMotion } from "../motion/kit";

export type Fate = "empty" | "sealed" | "open" | "burnt";
const SRC = "/art/v7/envelope.webp";
/** The picture's size here, and the room above it for sparks. */
const W = 460, H = 330, UP = 150;

let picture: Promise<HTMLImageElement> | null = null;
const load = () => (picture ??= new Promise((ok, no) => {
  const i = new Image();
  i.onload = () => ok(i);
  i.onerror = () => ((picture = null), no(new Error("no picture")));
  i.src = SRC;
}));

/** When the fire reaches each point: along ragged lines, from the lower right corner on. 0 to 1. */
function fuse(): Float32Array {
  const layer = (n: number) => {
    const at = Float32Array.from({ length: (n + 2) * (n + 2) }, () => Math.random());
    return (x: number, y: number) => {
      const [gx, gy] = [x * n, y * n], [ix, iy] = [gx | 0, gy | 0], s = (t: number) => t * t * (3 - 2 * t), [fx, fy] = [s(gx - ix), s(gy - iy)];
      const v = (i: number, j: number) => at[(iy + j) * (n + 2) + ix + i]!;
      return (v(0, 0) * (1 - fx) + v(1, 0) * fx) * (1 - fy) + (v(0, 1) * (1 - fx) + v(1, 1) * fx) * fy;
    };
  };
  const [a, b, c] = [layer(5), layer(13), layer(38)], out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [u, v] = [x / W, y / H], far = Math.hypot(0.92 - u, (0.86 - v) * 0.8) / 1.2;
    out[y * W + x] = Math.min(1, 0.6 * far + 0.4 * (0.5 * a(u, v) + 0.32 * b(u, v) + 0.18 * c(u, v)));
  }
  return out;
}

const MS = 2400;
interface Spark { x: number; y: number; vx: number; vy: number; life: number; size: number }
function Burn({ wait }: { wait: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0, here = true;
    void load().then((img) => {
      if (!here || !cv.current) return;
      const g = cv.current.getContext("2d")!, off = document.createElement("canvas");
      [off.width, off.height] = [W, H];
      const o = off.getContext("2d", { willReadFrequently: true })!;
      o.drawImage(img, 0, 0, W, H);
      const from = o.getImageData(0, 0, W, H), to = o.createImageData(W, H), when = fuse(), sparks: Spark[] = [];
      g.drawImage(off, 0, UP);
      const t0 = performance.now() + wait;
      let last = t0;
      const tick = (now: number) => {
        const p = Math.max(0, now - t0) / MS, t = p * 1.12 - 0.02, dt = Math.min(0.05, Math.max(0, now - last) / 1000);
        last = now;
        if (p > 0) {
          for (let i = 0, k = 0; i < when.length; i++, k += 4) {
            const a = from.data[k + 3]!, d = when[i]! - t;
            if (!a || d < 0) { to.data[k + 3] = 0; continue; }
            let [r, gr, b] = [from.data[k]!, from.data[k + 1]!, from.data[k + 2]!];
            if (d < 0.022) {
              const h = 1 - d / 0.022; // white-hot at the edge, pink behind it
              [r, gr, b] = [255, 45 + 190 * h * h, 149 + 90 * h * h];
              if (h > 0.9 && a > 200 && Math.random() < 0.012 && sparks.length < 130) sparks.push({ x: i % W, y: UP + ((i / W) | 0), vx: (Math.random() - 0.4) * 40, vy: -30 - Math.random() * 90, life: 1, size: 0.7 + Math.random() * 1.7 });
            } else if (d < 0.13) {
              const c = (d - 0.022) / 0.108; // charred, still glowing
              [r, gr, b] = [r * c + 90 * (1 - c) * (1 - c), gr * c, b * c + 45 * (1 - c) * (1 - c)];
            }
            to.data[k] = r; to.data[k + 1] = gr; to.data[k + 2] = b; to.data[k + 3] = a;
          }
          o.putImageData(to, 0, 0);
          g.clearRect(0, 0, W, UP + H);
          g.drawImage(off, 0, UP);
          g.globalCompositeOperation = "lighter";
          for (let i = sparks.length - 1; i >= 0; i--) {
            const s = sparks[i]!;
            s.life -= dt * 0.9;
            if (s.life <= 0) { sparks.splice(i, 1); continue; }
            s.vx += (Math.random() - 0.5) * 160 * dt;
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            g.globalAlpha = s.life;
            g.fillStyle = s.life > 0.6 ? "#ffd3ea" : "#ff2d95";
            g.beginPath();
            g.arc(s.x, s.y, s.size, 0, 7);
            g.fill();
          }
          g.globalAlpha = 1;
          g.globalCompositeOperation = "source-over";
        }
        if (p < 1 || sparks.length) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, () => undefined);
    return () => ((here = false), cancelAnimationFrame(raf));
  }, [wait]);
  return <canvas ref={cv} width={W} height={UP + H} className="env-burn" aria-hidden="true" />;
}

/** `still`: it was opened or burnt before the visitor came to this step. */
export function Envelope({ name, is, price, i, still = false, className = "" }: { name: string; is: Fate; price?: string; i: number; still?: boolean; className?: string }) {
  const reduce = useReducedMotion(), at = still || reduce;
  return (
    <li className={`env ${className}`} data-is={is}>
      <div className="env-pic">
        {is === "open" && (
          <motion.b className="env-card" initial={at ? false : { y: "54%", opacity: 0, rotate: -12 }} animate={{ y: "0%", opacity: 1, rotate: -12 }} transition={{ duration: 0.9, ease: EASE, delay: 0.35 }}>
            {price}<small>XLM</small>
          </motion.b>
        )}
        {is === "burnt" ? !at && <Burn wait={900} />
          : <motion.img src={SRC} width={920} height={660} alt="" initial={false} animate={is === "empty" ? { opacity: 0.32, y: 0 } : { opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE, delay: i * 0.06 }} />}
        {is === "sealed" && <motion.i key="stamp" className="env-stamp" initial={reduce ? false : { scale: 2.2, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 420, damping: 22 }} />}
        {is === "burnt" && <motion.em initial={at ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.6, delay: at ? 0 : 2.6 }}>Never told</motion.em>}
      </div>
      <span>{name}</span>
    </li>
  );
}
