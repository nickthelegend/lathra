/** A round of the sealed tender (examples/tender): the visitor asks a price, more test wallets of this browser sit on the other seats. */
import { connect, fromStroops, settleArgs, toStroops } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { refused, told, type Outcome } from "./cheat";
import { TENDER } from "./hosted";
import { link, type Terms } from "./lathra";
import { NET, SEQUENCER_URL } from "./net";
import { plain } from "./plain";
import { usePlay, type Play } from "./play";

/** Test XLM from each seat. Seat 0 has the job to give: the lowest price is paid out of its stake. */
export const STAKE = 20;
export const JOB = "Paint the hall";
/** What a page says a tender has. */
export interface Room {
  /** its name in this tab's memory */
  as: string;
  terms: { stake: number; params: { job: string } };
  /** seats that this browser's own test wallets take, the first one among them */
  mine: number;
  /** a signed result waits this long for the visitor */
  hold?: number;
}
const PAINT: Room = { as: TENDER, terms: { stake: STAKE, params: { job: JOB } }, mine: 2 };
/** /demos/tender. Stellar holds the stakes for two minutes after the last message, so the result can't wait longer. */
export const CHAIRS: Room = { as: "chairs", terms: { stake: STAKE, params: { job: "200 chairs for a school" } }, mine: 3, hold: 75 };

export const priceOf = (p: Play) => (p.mine as { price: string } | null)?.price ?? null;
export const givenIn = (p: Play) => (p.heard.find((m) => m.type === "given") as unknown as { seat: number; price: string } | undefined) ?? null;
export const askedBy = (p: Play, seat: number) => p.heard.some((m) => m.type === "asked" && m.seat === seat);

/** The other wallets, kept so that a reload in the middle of a round finds them. */
const KEPT = (r: Room) => (r === PAINT ? "lathra.tender" : `lathra.tender.${r.as}`);
interface Other { secret: string; price: string; sent: boolean }
interface Kept { id: string | null; others: Other[] }
const read = (r: Room) => JSON.parse(sessionStorage.getItem(KEPT(r)) ?? "null") as Kept | null;
const keep = (r: Room, k: Kept) => sessionStorage.setItem(KEPT(r), JSON.stringify(k));
/** The addresses of this browser's own test wallets in this round. */
export const ownOthers = (r: Room) => read(r)?.others.map((o) => Keypair.fromSecret(o.secret).publicKey()) ?? [];
/** 3 to 12 XLM, in halves. */
const anyPrice = () => String(3 + (crypto.getRandomValues(new Uint32Array(1))[0] % 19) / 2);

export function useTender(room: Room = PAINT, id?: string) {
  const play = usePlay(TENDER, room === PAINT ? undefined : room.terms, id, room);
  const [bad, setBad] = useState<string | null>(null);
  const { id: at, end } = play.p;
  const seated = useRef<string | null>(null);
  useEffect(() => {
    const kept = read(room);
    if (!at || !kept || end || seated.current === at || (kept.id && kept.id !== at)) return;
    seated.current = at;
    kept.id = at;
    keep(room, kept);
    void (async () => {
      const there = [];
      for (const o of kept.others) there.push({ o, s: await (await connect(Keypair.fromSecret(o.secret), { server: SEQUENCER_URL, net: NET })).open(at) });
      await Promise.all(there.map(async ({ o, s }) => {
        await s.deposit();
        if (s.you !== 0 && !o.sent) {
          await s.send({ price: o.price });
          o.sent = true;
          keep(room, kept);
        }
        // the visitor pays it out; if they are gone, one of these does
        await s.settle(room.hold ? { after: room.hold + 20 + 5 * s.you } : {});
      }));
    })().catch((e: Error) => {
      const why = plain(e.message);
      if (seated.current === at) setBad(why === "Not connected" ? why : `A test wallet: ${why}`);
    });
  }, [room, at, end]);
  const { start: open, again: leave } = play;
  /** `friend`: one of the seats stays free for whoever has the link. */
  const start = useCallback((price: string, friend = false) => {
    const mine = room.mine - Number(friend);
    keep(room, { id: null, others: Array.from({ length: mine }, () => ({ secret: Keypair.random().secret(), price: anyPrice(), sent: false })) });
    setBad(null);
    return open((me) => ({ players: ["free", me, ...Array<string>(room.mine - 1).fill("free")], ...room.terms }), { price });
  }, [open, room]);
  const again = useCallback(() => (sessionStorage.removeItem(KEPT(room)), setBad(null), leave()), [leave, room]);
  return { ...play, p: bad && !end && !play.p.bad ? { ...play.p, now: null, bad: { why: bad, soft: bad === "Not connected" } } : play.p, start, again };
}

/** What a visitor can try once the result is signed and before it is paid: the winner's money for a loser, or more of the school's for the winner. */
export function theft(p: Play): { payouts: string[]; more: string } | null {
  const all = p.result?.payouts.map(toStroops), given = givenIn(p);
  if (!all || !given) return null;
  const from = given.seat === p.you ? 0 : given.seat, stake = toStroops(p.state!.stake);
  const more = from ? toStroops(given.price) : all[0]! < stake / 4n ? all[0]! : stake / 4n;
  if (!more) return null;
  all[from]! -= more;
  all[p.you]! += more;
  return { payouts: all.map(fromStroops), more: fromStroops(more) };
}
/** Sends it, with the server's own two signatures, which are good for the true result only. */
export const steal = (p: Play, now: (what: string) => void): Promise<Outcome> => told((async () => {
  now("Asking Stellar");
  const l = await link(TENDER), { drandRound: round } = p.result!;
  // before it looks at a signature the contract wants drand's number. Whoever pays brings it, and so does whoever cheats
  if (!(await l.beacon.getRound(round))) await l.beacon.submit(round).catch(async (e: Error) => { if (!(await l.beacon.getRound(round))) throw e; });
  now("Stellar decides");
  return refused(await l.hub.refusedSettle({ ...settleArgs(p.result!), payouts: theft(p)!.payouts.map(toStroops) }, l.enclave), false);
})());
