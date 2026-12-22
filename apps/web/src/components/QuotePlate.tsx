/** A TDX quote drawn byte by byte: position is the offset, colour is the part, brightness is the value. Tap a byte to flip a bit in it. */
import { useEffect, useMemo, useRef, useState } from "react";

export type Part = "report" | "signature" | "signer" | "certificates" | "padding";
export const PARTS: Record<Exclude<Part, "padding">, string> = { report: "Machine", signature: "Signature", signer: "Signer", certificates: "Certificates" };
const RGB: Record<Part, [number, number, number]> = { report: [255, 45, 149], signature: [255, 246, 251], signer: [138, 74, 255], certificates: [214, 122, 196], padding: [92, 74, 104] };

const find = (b: Uint8Array, text: string, from = 0) => {
  const t = new TextEncoder().encode(text);
  outer: for (let i = from; i <= b.length - t.length; i++) {
    for (let j = 0; j < t.length; j++) if (b[i + j] !== t[j]) continue outer;
    return i;
  }
  return -1;
};

/** Where each part of a v4 or v5 TDX quote ends. Bytes no signature covers (lengths, fill) are "padding". */
export function layout(b: Uint8Array): (at: number) => Part {
  const v5 = b[0] === 5;
  const report = v5 ? 54 + new DataView(b.buffer, b.byteOffset).getUint32(50, true) : 632;
  const pem = find(b, "-----BEGIN");
  let end = pem;
  for (let i = pem; i >= 0; i = find(b, "-----END CERTIFICATE-----", i + 1)) end = i;
  end += "-----END CERTIFICATE-----".length;
  return (at) =>
    at < report ? "report" : at < report + 4 ? "padding" : at < report + 132 ? "signature" : pem < 0 || at < pem ? "signer" : at < end ? "certificates" : "padding";
}

export function QuotePlate({ bytes, busy, bad, flipped, onFlip }: { bytes: Uint8Array; busy: boolean; bad: Part | null; flipped: number | null; onFlip: (at: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [over, setOver] = useState<number | null>(null);
  const part = useMemo(() => layout(bytes), [bytes]);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  // the largest cell that still fits every byte
  const grid = useMemo(() => {
    let cell = Math.min(44, Math.max(2, Math.floor(Math.sqrt((size.w * size.h) / Math.max(1, bytes.length)) * 4) / 4));
    while (cell > 2 && Math.ceil(bytes.length / Math.floor(size.w / cell)) * cell > size.h) cell -= 0.25;
    return { cell, cols: Math.max(1, Math.floor(size.w / cell)) };
  }, [size, bytes.length]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !size.w) return;
    const dpr = devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    const { cell, cols } = grid;
    const gap = cell > 6 ? 1.5 : 0.75;
    bytes.forEach((v, i) => {
      const p = part(i);
      const [r, gr, b] = bad === p ? [255, 84, 100] : RGB[p];
      const dim = bad && bad !== p ? 0.3 : 1;
      g.fillStyle = `rgba(${r},${gr},${b},${((0.1 + (v / 255) * 0.9) * dim).toFixed(3)})`;
      g.fillRect((i % cols) * cell, Math.floor(i / cols) * cell, cell - gap, cell - gap);
    });
  }, [bytes, part, bad, grid, size]);

  const spot = (i: number) => ({ left: (i % grid.cols) * grid.cell, top: Math.floor(i / grid.cols) * grid.cell, width: grid.cell, height: grid.cell });
  const at = (e: React.PointerEvent | React.MouseEvent) => {
    const r = box.current!.getBoundingClientRect();
    const i = Math.floor((e.clientY - r.top) / grid.cell) * grid.cols + Math.floor((e.clientX - r.left) / grid.cell);
    return i >= 0 && i < bytes.length && e.clientX - r.left < grid.cols * grid.cell ? i : null;
  };
  const named = over === null ? null : part(over);
  return (
    <div ref={box} className={`qp4 ${busy ? "busy" : ""}`} onPointerMove={(e) => e.pointerType === "mouse" && setOver(at(e))} onPointerLeave={() => setOver(null)} onClick={(e) => { const i = at(e); if (i !== null && !busy) onFlip(i); }}>
      <canvas ref={canvas} role="img" aria-label={`The quote's ${bytes.length.toLocaleString("en-US")} bytes`} />
      {over !== null && named && !busy && <span className="qp-spot" style={spot(over)}><b>{named === "padding" ? "Fill" : PARTS[named]}</b></span>}
      {flipped !== null && <span className="qp-spot hit" style={spot(flipped)} />}
      <span className="qp-scan" aria-hidden="true" />
    </div>
  );
}
