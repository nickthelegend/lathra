import { plain } from "../lib/plain";
/** A tile that can be pressed: its name, one thing to look at, its buttons, and the answer beside them. */
import type { ReactNode } from "react";
import { AnimatePresence, EASE, motion } from "../motion/kit";

export type Say = { word: string; why?: string; good?: boolean } | null;

/** `line`: one short sentence. `when`: small, where the thing holds only under a condition. */
export function Cell({ className, title, line, when, chip, say, children, foot }: { className: string; title: string; line?: string; when?: string; chip?: ReactNode; say: Say; children: ReactNode; foot: ReactNode }) {
  return (
    <article className={`get5 ${className} ${say?.good === true ? "ok" : say?.good === false ? "no" : ""}`}>
      <header><h3>{title}</h3>{chip}</header>
      {line && <p className="get-line">{line}{when && <small>{when}</small>}</p>}
      <div className="get-obj">{children}</div>
      <footer>
        <AnimatePresence mode="popLayout" initial={false}>
          {say && (
            <motion.p key={say.word + (say.why ?? "")} className="get-say" role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.24, ease: EASE }}>
              <b>{say.word}</b>{say.why && <span>{say.why}</span>}
            </motion.p>
          )}
        </AnimatePresence>
        <div className="row4">{foot}</div>
      </footer>
    </article>
  );
}

export const silent = (e: unknown): Say => ({ word: "No answer", why: plain((e as Error).message).slice(0, 80), good: false });
