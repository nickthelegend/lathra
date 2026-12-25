/** The glass ball of the first screens: empty while nobody knows the number, and the number as large as it can be when it is there. */
import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "../motion/kit";
import type { Step } from "../lib/random";

/** How fast the points in the ball go round, and how close together they are. It changes when a step lands, and says nothing more than that. */
const PACE: Record<Step, [speed: number, spread: number]> = { making: [0.25, 1], sending: [0.35, 1], proving: [0.7, 0.92], waiting: [1.1, 0.78], checking: [2.2, 0.5] };
const COUNT = 190;
interface Point { x: number; y: number; z: number; size: number }
const points = (): Point[] => Array.from({ length: COUNT }, () => {
  const [a, b, c] = [Math.random() * 2 * Math.PI, Math.random() * 2 - 1, Math.cbrt(Math.random())];
  const flat = Math.sqrt(1 - b * b);
  return { x: Math.cos(a) * flat * c, y: b * c, z: Math.sin(a) * flat * c, size: 0.6 + Math.random() * 1.5 };
});
/** Places on the digits, in the ball's own measure: -1 to 1. */
function placesOn(text: string, font: string, size: number): [number, number][] {
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const g = cv.getContext("2d", { willReadFrequently: true })!;
  g.font = `600 ${size * 0.42}px ${font}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, size / 2, size * 0.45);
  const px = g.getImageData(0, 0, size, size).data, on: [number, number][] = [];
  for (let y = 0; y < size; y += 3) for (let x = 0; x < size; x += 3) if (px[(y * size + x) * 4 + 3]! > 128) on.push([(x / size) * 2 - 1, (y / size) * 2 - 1]);
  return on;
}

function Swarm({ step, number }: { step: Step | null; number: number | null }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const now = useRef({ step, number });
  now.current = { step, number };
  const busy = step !== null;
  const was = useRef(false);
  useEffect(() => {
    if (!busy && !was.current) return;
    was.current = busy;
    const c = cv.current!, g = c.getContext("2d")!, all = points();
    const size = c.clientWidth, dpr = Math.min(2, devicePixelRatio || 1);
    c.width = c.height = size * dpr;
    let raf = 0, turn = 0, speed = 0.2, spread = 1, last = performance.now(), landed = 0, to: [number, number][] = [];
    const tick = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const { step: s, number: n } = now.current;
      if (s === null && !landed) {
        landed = t;
        const on = n === null ? [] : placesOn(String(n), getComputedStyle(c).fontFamily, 240);
        to = on.length ? all.map(() => on[(Math.random() * on.length) | 0]!) : [];
      }
      const [wantSpeed, wantSpread] = s ? PACE[s] : [0.1, 1];
      speed += (wantSpeed - speed) * dt * 2;
      spread += (wantSpread - spread) * dt * 1.6;
      turn += speed * dt;
      const p = landed ? Math.min(1, (t - landed) / 620) : 0, ease = 1 - (1 - p) ** 3, fade = landed ? 1 - Math.max(0, (t - landed - 420) / 380) : 1;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      if (fade <= 0) return;
      const [cos, sin] = [Math.cos(turn), Math.sin(turn)], r = size * 0.45;
      all.forEach((q, i) => {
        const [x, z] = [q.x * cos - q.z * sin, q.x * sin + q.z * cos], near = 1 + z * 0.28;
        let [px, py] = [x * near * spread * r, q.y * near * spread * r];
        const place = to[i];
        if (place) px += ((place[0] * size) / 2 - px) * ease, py += ((place[1] * size) / 2 - py) * ease;
        g.globalAlpha = Math.max(0, fade * Math.min(1, 0.45 + 0.4 * (z + 0.6) + ease * 0.6));
        g.fillStyle = z > 0.45 ? "#ffd3ea" : "#ff2d95";
        g.beginPath();
        g.arc(size / 2 + px, size / 2 + py, q.size * near * (size / 420), 0, 7);
        g.fill();
      });
      g.globalAlpha = 1;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [busy]);
  return <canvas ref={cv} className="orb-swarm" aria-hidden="true" />;
}

/** `children`: what stands in the glass under the number. */
export function Orb({ number, step, bad = false, children }: { number: number | null; step: Step | null; bad?: boolean; children?: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <div className={`orb ${step ? "busy" : ""} ${bad ? "no" : ""}`} data-step={step ?? "rest"}>
      <img src="/art/v4/feat-beacon.webp" width={1000} height={1239} alt="" />
      {!reduce && <Swarm step={step} number={number} />}
      <AnimatePresence mode="popLayout" initial={false}>
        {number !== null && (
          <motion.b key={number} className="orb-n" data-long={number > 99 || undefined} initial={{ opacity: 0, scale: reduce ? 1 : 0.9 }} animate={{ opacity: 1, scale: 1, transition: { delay: reduce ? 0 : 0.38, type: "spring", stiffness: 260, damping: 24 } }} exit={{ opacity: 0, scale: reduce ? 1 : 1.25, transition: { duration: 0.3 } }}>{number}</motion.b>
        )}
      </AnimatePresence>
      <div className="orb-in">{children}</div>
    </div>
  );
}
