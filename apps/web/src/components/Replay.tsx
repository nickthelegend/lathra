/**
 * The last round on encrypted accounts that we played ourselves, for everybody who comes while the only place is taken. Everything on it
 * is what the server sent to our own player then (apps/house/src/record.ts), at the time it came. Never a stranger's round.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Recording } from "../../../house/src/recording";
import { BtnA, BtnLink } from "../motion/kit";
import { NET, txUrl } from "../lib/net";
import { everywhere } from "../lib/place";
import { clock, money, shares } from "../lib/format";
import { useAsync } from "../lib/useAsync";
import { Time } from "../lib/useNow";
import { Live } from "./Behind";
import { Switch, orderText } from "./Veil";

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
    data ? <Tape key={data.sessionId} r={data} /> : (
      <main className="desk7 none">
        {data === undefined && !error ? <h1 className="sr">The last encrypted round</h1> : (
          <div className="front-in">
            <h1 className="say">{error ? "The round did not load." : "No round is recorded yet."}</h1>
            <div className="row4">{error && <button type="button" className="btn4 hot xl" onClick={reload}>Try again</button>}<BtnLink className="btn4 xl" to="/trade/encrypted">Back</BtnLink></div>
          </div>
        )}
      </main>
    )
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
      <main className="desk7 last7 enc">
        <header className="strip7">
          <h1>The last encrypted round</h1>
          <p>{day(r.playedAt)} UTC</p><span className="c4">Ours, against our bot</span>
        </header>
        <Live key={turn} recorded seen={seen} calculating={calculating} bot order={at >= 0 ? orderText(r.order) : undefined} mine={{ position: a?.position ?? 0, cost: a?.cost ?? 0, cash: a?.cash ?? Number(r.stake) / 10 }} paying={over ? `Paid ${paid.map(money).join(" and ")} USDC` : at >= r.signed && "Paying out"} />
        <footer className="tape7" aria-label="The recording">
          <p><b>{clock(Math.max(0, at) / 1000)}</b><span>of {clock(r.paid / 1000)}</span></p>
          <i><i style={{ scale: `${Math.max(0, at) / r.paid} 1` }} /></i>
          <Switch id="speed5" label="Speed" value={speed} onChange={(v) => (go(now()), setSpeed(v))} options={SPEEDS} />
          {over && <button type="button" className="btn4" onClick={() => (go(-2000), setTurn(turn + 1))}>Again</button>}
          <BtnA className="btn4" href={txUrl(NET, r.tx.payout)} target="_blank" rel="noreferrer">Paid on Stellar</BtnA>
          <BtnLink className="btn4 hot" to="/trade/encrypted">Play one</BtnLink>
        </footer>
      </main>
    </Time.Provider>
  );
}
