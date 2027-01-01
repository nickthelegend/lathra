import { Cells } from "../ui/cells";

/** Hex values as rows of cells. The same code always draws the same picture. `tall`: with the digits, two lines to a value. */
export function Bytes({ hex, tall = false }: { hex: string[]; tall?: boolean }) {
  return <span className={`by4 ${tall ? "tall" : ""}`} aria-hidden="true">{hex.map((h, r) => <span key={r}><Cells hex={h} cols={tall ? 24 : Math.min(48, h.length / 2)} plain={!tall} label="" /></span>)}</span>;
}
