/** The place for hashes, ids and contract names: a panel behind one button. */
import { useEffect, useRef, type ReactNode } from "react";
import { SPRING, motion } from "../motion/kit";

export type SheetRow = [label: string, value: ReactNode] | null;

export function Sheet({ title, rows, close, children }: { title: string; rows: SheetRow[]; close: () => void; children?: ReactNode }) {
  const x = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    x.current?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", esc);
    return () => (removeEventListener("keydown", esc), back?.focus?.({ preventScroll: true }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <motion.button type="button" tabIndex={-1} className="sheet-shade" aria-label="Close" onClick={close} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} />
      <motion.aside className="sheet4" role="dialog" aria-modal="true" aria-label={title} initial={{ opacity: 0, x: 60 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 60, transition: { duration: 0.14 } }} transition={SPRING}>
        <header><b>{title}</b><button ref={x} type="button" className="tk-x show" aria-label="Close" onClick={close}>×</button></header>
        {children}
        <dl>{rows.map((r, i) => (r ? <div key={r[0]}><dt>{r[0]}</dt><dd>{r[1]}</dd></div> : <hr key={i} />))}</dl>
      </motion.aside>
    </>
  );
}
