import { plain } from "../lib/plain";
/** One state, one line, one way out: empty, setup, error, missing. */
import type { ReactNode } from "react";
import { Btn } from "../motion/kit";

export function Blank({ title, chip, line, children, alert = false }: { title: string; chip?: string; line?: ReactNode; children?: ReactNode; alert?: boolean }) {
  return (
    <div className="blank4" role={alert ? "alert" : "status"}>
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
    <Blank title="Not connected" alert>
      <Btn className="btn4 hot xl" onClick={retry}>Try again</Btn>
      <details className="why4"><summary>Why</summary><code>{plain(error.message)}</code></details>
    </Blank>
  );
}

export function Wait({ label = "Reading Stellar" }: { label?: string }) {
  return <div className="blank4 wait4" role="status" aria-label={label}><i aria-hidden="true" /></div>;
}
