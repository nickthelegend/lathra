/** The two waits of a round, step by step: what is done has a tick and its transaction, what is not has neither. */
import type { V2Name } from "./Art";
import { NET, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { AnimatePresence, SPRING, motion, useReducedMotion } from "../motion/kit";

export interface Leg {
  say: string;
  done: boolean;
  /** its transaction, once this browser knows it */
  tx?: string | null;
  /** until when it lasts, if that is known: 0:12 */
  left?: string;
}

export function Walk({ say, art, legs }: { say: string; art: V2Name; legs: Leg[] }) {
  const reduce = useReducedMotion();
  const now = legs.findIndex((l) => !l.done);
  return (
    <section className="walk">
      <div className="walk-obj" aria-hidden="true">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.img key={art} src={`/art/v4/${art}.webp`} width={1000} height={1239} alt="" initial={reduce ? { opacity: 0 } : { opacity: 0, y: 50, scale: 0.86 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={SPRING} />
        </AnimatePresence>
      </div>
      <div className="walk-r">
        <p className="say" role="status">{say}</p>
        {legs.length > 0 && (
          <ol>
            {legs.map((l, i) => (
              <li key={l.say} className={l.done ? "done" : i === now ? "now" : ""}>
                <i aria-hidden="true">{l.done && <svg viewBox="0 0 24 24"><motion.path d="M6 12.5l4 4 8-9" initial={{ pathLength: reduce ? 1 : 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.3 }} /></svg>}</i>
                <span>{l.say}{l.done && <span className="sr">, done</span>}</span>
                {l.tx && <a href={txUrl(NET, l.tx)} target="_blank" rel="noreferrer" aria-label={`${l.say}: the transaction`}>{short(l.tx, 6, 4)}</a>}
                {!l.done && l.left && <b>{l.left}</b>}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
