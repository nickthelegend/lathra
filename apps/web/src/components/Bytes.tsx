/** Hex values as rows of light: one bar per byte, as tall as the byte. The same code always draws the same picture. */
export function Bytes({ hex, tall = false }: { hex: string[]; tall?: boolean }) {
  return (
    <span className={`by4 ${tall ? "tall" : ""}`} aria-hidden="true">
      {hex.map((h, r) => (
        <span key={r}>{(h.match(/../g) ?? []).map((b, i) => <i key={i} style={{ height: `${10 + (parseInt(b, 16) / 255) * 90}%`, animationDelay: `${i * 8 + r * 60}ms` }} />)}</span>
      ))}
    </span>
  );
}
