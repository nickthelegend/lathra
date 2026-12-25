/** A round of the sealed tender (examples/tender): the visitor asks a price, two more test wallets of this browser sit on the other seats. */
import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { TENDER } from "./hosted";
import type { Terms } from "./lathra";
import { NET, SEQUENCER_URL } from "./net";
import { plain } from "./plain";
import { usePlay, type Play } from "./play";

/** Test XLM from each seat. Seat 0 has the job to give: the lowest price is paid out of its stake. */
export const STAKE = 20;
export const JOB = "Paint the hall";
export const TERMS = (me: string): Terms => ({ players: ["free", me, "free"], stake: STAKE, params: { job: JOB } });

export const priceOf = (p: Play) => (p.mine as { price: string } | null)?.price ?? null;
export const givenIn = (p: Play) => (p.heard.find((m) => m.type === "given") as unknown as { seat: number; price: string } | undefined) ?? null;
export const askedBy = (p: Play, seat: number) => p.heard.some((m) => m.type === "asked" && m.seat === seat);

/** The two other wallets, kept so that a reload in the middle of a round finds them. */
const KEPT = "lathra.tender";
interface Other { secret: string; price: string; sent: boolean }
interface Kept { id: string | null; others: Other[] }
const read = () => JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Kept | null;
const keep = (k: Kept) => sessionStorage.setItem(KEPT, JSON.stringify(k));
/** 3 to 12 XLM, in halves. */
const anyPrice = () => String(3 + (crypto.getRandomValues(new Uint32Array(1))[0] % 19) / 2);

export function useTender() {
  const play = usePlay(TENDER);
  const [bad, setBad] = useState<string | null>(null);
  const { id, end } = play.p;
  const seated = useRef<string | null>(null);
  useEffect(() => {
    const kept = read();
    if (!id || !kept || end || seated.current === id || (kept.id && kept.id !== id)) return;
    seated.current = id;
    kept.id = id;
    keep(kept);
    void (async () => {
      const there = [];
      for (const o of kept.others) there.push({ o, s: await (await connect(Keypair.fromSecret(o.secret), { server: SEQUENCER_URL, net: NET })).open(id) });
      await Promise.all(there.map(async ({ o, s }) => {
        await s.deposit();
        if (s.you !== 0 && !o.sent) {
          await s.send({ price: o.price });
          o.sent = true;
          keep(kept);
        }
        await s.settle();
      }));
    })().catch((e: Error) => seated.current === id && setBad(`A test wallet: ${plain(e.message)}`));
  }, [id, end]);
  const { start: open, again: leave } = play;
  const start = useCallback((price: string) => {
    keep({ id: null, others: [0, 1].map(() => ({ secret: Keypair.random().secret(), price: anyPrice(), sent: false })) });
    setBad(null);
    return open(TERMS, { price });
  }, [open]);
  const again = useCallback(() => (sessionStorage.removeItem(KEPT), setBad(null), leave()), [leave]);
  return { p: bad && !end && !play.p.bad ? { ...play.p, now: null, bad: { why: bad, soft: false } } : play.p, start, again };
}
