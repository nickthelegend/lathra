import { plain } from "../lib/plain";
/** One state, one object, one line, one way out: empty, setup, error, missing. */
import type { ReactNode } from "react";
import { Btn } from "../motion/kit";
import { Obj } from "./Art";

export function Blank({ art, title, chip, line, children, alert = false }: { art: "att-none" | "error" | "session-missing" | "setup"; title: string; chip?: string; line?: ReactNode; children?: ReactNode; alert?: boolean }) {
  return (
    <div className="blank4" role={alert ? "alert" : "status"}>
      <img src={`/art/v4/${art}.webp`} width={1000} height={1239} alt="" />
      {chip && <span className="c4 warn">{chip}</span>}
      <h2>{title}</h2>
      {line && <p>{line}</p>}
      {children && <div className="row4 mid">{children}</div>}
    </div>
  );
}

/** A read from Stellar failed. The node's own words stay one tap away. */
export function Unread({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <Blank art="error" title="Not connected" alert>
      <Btn className="btn4 hot xl" onClick={retry}>Try again</Btn>
      <details className="why4"><summary>Why</summary><code>{plain(error.message)}</code></details>
    </Blank>
  );
}

export function Wait({ label = "Reading Stellar" }: { label?: string }) {
  return <div className="blank4 wait4" role="status" aria-label={label}><Obj name="loading" size={200} alt="" eager /></div>;
}
