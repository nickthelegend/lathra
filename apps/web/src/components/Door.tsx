/** An address that leads to a session, and not to a seat in it: still looking, busy, stopped, or none at all. */
import { useNow } from "../lib/useNow";
import { clock } from "../lib/format";
import type { Found } from "../lib/find";
import { Btn } from "../motion/kit";
import { Blank, Wait } from "./Blank";

export function Door({ found, again }: { found: Exclude<Found, { is: "over" | "free" }>; again: () => void }) {
  if (found.is === "asking" || found.is === "mine") return <main className="tkp"><Wait label="Looking for it" /></main>;
  const title = found.is === "busy" ? "Already running" : found.is === "stopped" ? "It stopped" : "Not found";
  return (
    <main className="tkp">
      <Blank title={title} line={found.is === "stopped" && found.back ? found.failed ? "The refund failed. Trying again." : <Back {...found.back} /> : undefined}>
        <Btn className="btn4 hot xl" onClick={again}>Another one</Btn>
      </Blank>
    </main>
  );
}
export function Back({ at, stake }: { at: number; stake: string }) {
  const left = at - useNow() / 1000;
  return <>{left > 0 ? `Your ${stake} come back in ${clock(left)}` : `Sending your ${stake} back`}</>;
}
