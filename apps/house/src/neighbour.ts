/**
 * Something else runs on the same computer and must not be slowed down by encrypted accounts. It sends an event stream with one event for
 * every tick, whose `id` is the second it is due (LATHRA_NEIGHBOUR, deploy/practice). This listens to it like anybody could, and says when
 * ticks come late or not at all. Then no new round starts on encrypted accounts until they have come in time again for a while. A round
 * that is on goes on: it runs at the lowest priority there is.
 */
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import type { Busy } from "./gate.js";

export interface NeighbourOptions {
  url: string;
  signal: AbortSignal;
  say?: (line: string) => void;
  /** a tick that arrives so long after its second is late, in ms. Measured there: 0.8 s as a rule, 1.3 s at most */
  late?: number;
  /** so long all ticks have to be in time before the next round, in ms */
  rest?: number;
}

/** How long to wait for the first tick, or for the second when nobody knows yet how far apart they are. */
const PATIENCE = 30_000;

/** Null while everything is in time. */
export function neighbour({ url, signal, say = () => undefined, late = 3000, rest = 5 * 60_000 }: NeighbourOptions): () => Busy | null {
  /** the last tick and how far apart they are, in ms */
  let last = 0, apart = 0;
  /** when this one has to be here */
  let due = Date.now() + PATIENCE;
  /** no round before that */
  let until = due, bad = false;
  const trouble = (what: string) => {
    if (!bad) say(`neighbour: ${what}. No new rounds on encrypted accounts`);
    bad = true;
    until = Date.now() + rest;
  };
  /** `fresh`: it came just now. The first one on a new line may be older */
  const tick = (at: number, fresh: boolean) => {
    if (last && at > last) apart = at - last;
    last = Math.max(last, at);
    due = Math.max(Date.now(), last) + (apart || PATIENCE) + late;
    if (!fresh) return;
    const after = Date.now() - at;
    if (after > late) return trouble(`a tick came ${(after / 1000).toFixed(1)} s after its time`);
    if (!bad) until = 0;
    else if (Date.now() > until) say("neighbour: in time again"), (bad = false);
  };
  const listen = async () => {
    const answer = await fetch(url, { signal, headers: { accept: "text/event-stream" } });
    if (!answer.ok || !answer.body) throw new Error(`HTTP ${answer.status}`);
    let fresh = false;
    for await (const l of createInterface({ input: Readable.fromWeb(answer.body as never) })) {
      const id = /^id: ?(\d{9,11})$/.exec(l);
      if (id) tick(Number(id[1]) * 1000, fresh), (fresh = true);
    }
    throw new Error("its line ended");
  };
  void (async () => {
    while (!signal.aborted) {
      // a line may end and be there again at once; whether a tick is missing is seen below
      await listen().catch((e: Error) => !signal.aborted && !last && trouble(`no answer (${e.message})`));
      await new Promise((r) => setTimeout(r, 1000));
    }
  })();
  // one that is missing says nothing, so somebody has to look
  const id = setInterval(() => Date.now() > due && trouble("a tick is missing"), 500);
  signal.addEventListener("abort", () => clearInterval(id));
  return () => {
    const left = until - Date.now();
    return left > 0 ? { why: bad ? "The server is needed for something else." : "The server has just started.", freeIn: Math.max(5, Math.ceil(left / 1000)) } : null;
  };
}
