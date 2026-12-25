/**
 * The last round on encrypted accounts that we played ourselves, for everybody who comes while the only place is taken. Everything on it
 * is what the server sent to our own player then (apps/house/src/record.ts), at the time it came. Never a stranger's round.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Recording } from "../../../house/src/recording";
import { BtnA, BtnLink } from "../motion/kit";
import { STAKE } from "../lib/round";
import { NET, txUrl } from "../lib/net";
import { everywhere } from "../lib/place";
import { clock, money, shares, signed } from "../lib/format";
import { useAsync } from "../lib/useAsync";
import { Time } from "../lib/useNow";
import { Own } from "../pages/Terminal";
import { Behind } from "./Behind";
import { Curtain, Switch, orderText } from "./Veil";

async function load(): Promise<Recording | null> {
  const { recording } = await everywhere();
  if (!recording) return null;
  const answer = await fetch(recording);
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  return (await answer.json()) as Recording;
}

export function LastRound() {
  const { data, error, reload } = useAsync(load);
  return (
    <main className="tr last" data-phase="trading">
      {data ? <Tape key={data.sessionId} r={data} />
        : data === undefined && !error ? <h1 className="sr">The last encrypted round</h1>
        : (
          <div className="tr-front"><div className="front-in">
            <h1 className="say">{error ? "The round did not load." : "No round is recorded yet."}</h1>
            <div className="row4 mid">{error && <button type="button" className="btn4 hot xl" onClick={reload}>Try again</button>}<BtnLink className="btn4 xl" to="/trade/encrypted">Back</BtnLink></div>
          </div></div>
        )}
      <Curtain open={data ? 1 : 0.46} className="full" />
    </main>
  );
}

/** The quicker one shows a match of almost two minutes in half a minute. Times on the screen stay the real ones. */
const SPEEDS = [["1", "1×"], ["4", "4×"]] as const;
const day = (secs: number) => new Date(secs * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });

function Tape({ r }: { r: Recording }) {
  const [speed, setSpeed] = useState<"1" | "4">("4");
  const [turn, setTurn] = useState(0);
  /** the recording's own clock: where it stood, and when that was */
  const from = useRef({ at: -2000, real: Date.now() });
  const [, look] = useState(0);
  const now = () => Math.min(r.paid, from.current.at + (Date.now() - from.current.real) * Number(speed));
  const read = useMemo(() => () => r.playedAt * 1000 + now(), [r, speed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = setInterval(() => look((n) => n + 1), 100);
    return () => clearInterval(id);
  }, []);
  const at = now(), over = at >= r.paid;
  const go = (to: number) => (from.current = { at: to, real: Date.now() });

  // what was there before the order is there from the start
  const heard = r.news.filter((n) => n.at <= Math.max(0, at)).length;
  const seen = useMemo(() => r.news.slice(0, heard).map((n) => ({ ...n, at: n.at + r.playedAt * 1000 })), [r, heard]);
  const match = seen.filter((n) => n.what === "begin" || n.what === "end").at(-1);
  const calculating = useMemo(() => (match?.what === "begin" ? { since: match.at, about: r.about } : null), [match?.at, match?.what, r.about]);
  const a = r.accounts.filter((x) => x.at <= at).at(-1);
  const paid = shares(r.payouts.map(BigInt));
  return (
    <Time.Provider value={read}>
      <div className="term4 with5 last5">
        <section className="top5">
          <h1>The last encrypted round</h1>
          <p>{day(r.playedAt)} UTC<span className="c4">Ours, against our bot</span></p>
        </section>
        <section className="you5" aria-label="What the trader saw">
          <header><h2>The trader saw</h2>{over && <b className={paid[0] >= Number(STAKE) / 1e7 ? "up" : "down"}>{signed(paid[0] - Number(r.stake) / 1e7)}</b>}</header>
          <Own k="Position" v={Math.abs(a?.position ?? 0).toLocaleString("en-US")} unit={a?.position ? (a.position > 0 ? "XLM long" : "XLM short") : "XLM"} side={a?.position ? (a.position > 0 ? "long" : "short") : undefined} />
          <Own k="Cost" v={money(Math.abs(a?.cost ?? 0) / 1e6)} unit="USDC" />
          <Own k="Cash" v={money(a ? a.cash / 1e6 : Number(r.stake) / 1e7)} unit="USDC" />
        </section>
        <Behind key={turn} recorded={orderText(r.order)} seen={seen} calculating={calculating} bot about={r.about} paying={over ? { say: "Paid", sub: `${paid.map(money).join(" and ")} USDC` } : at >= r.signed && { say: "Paying out", sub: "on Stellar" }} />
        <section className="tape5" aria-label="The recording">
          <div className="at5"><p><b>{clock(at / 1000)}</b><span>of {clock(r.paid / 1000)}</span></p><Switch id="speed5" label="Speed" value={speed} onChange={(v) => (go(now()), setSpeed(v))} options={SPEEDS} /></div>
          <i><i style={{ scale: `${Math.max(0, at) / r.paid} 1` }} /></i>
          <div className="row4">
            {over ? <button type="button" className="btn4" onClick={() => (go(-2000), setTurn(turn + 1))}>Again</button> : null}
            <BtnA className="btn4 white" href={txUrl(NET, r.tx.payout)} target="_blank" rel="noreferrer">Paid on Stellar</BtnA>
            <BtnLink className="btn4 hot" to="/trade/encrypted">Play one</BtnLink>
          </div>
        </section>
      </div>
    </Time.Provider>
  );
}
