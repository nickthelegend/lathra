import perpsExample from "../lib/perps-example.ts?raw";
/** The five calls, running for real: each line of the code lights up when the network has done it. And what the demos' screens share. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Demo, Hand, Said } from "./Minis";
import { AnimatePresence, BtnLink, SPRING, motion } from "../motion/kit";
import { Back } from "./Door";
import { NET, OWN_SERVER, contractUrl, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { secs, type Call, type Play } from "../lib/play";
import type { Tx } from "../lib/lathra";
import { usePlace } from "../lib/place";
import type { Enclave } from "@lathra/sdk";
import { glow } from "../ui/cells";

type Shown = { hands: (Hand | null)[]; winner: number | null };
export const shownIn = (p: Play) => (p.heard.find((m) => m.type === "shown") as unknown as Shown | undefined) ?? null;
/** After a reload the page has forgotten it, and the app says it again at the end. */
export const handOf = (p: Play) => (p.mine as { hand: Hand } | null)?.hand ?? shownIn(p)?.hands[p.you] ?? null;
export type Row = [call: Call | null, line: React.ReactNode];
const kw = (w: string) => <span className="k">{w}</span>;
const fn = (w: string) => <span className="f">{w}</span>;
const str = (w: string | number) => <span className="s">{w}</span>;
const FIRST: Row = [null, <>{kw("const")} lathra = {kw("await")} {fn("connect")}(wallet);</>];
const LAST: Row = ["settle", <>{kw("const")} {"{ payouts }"} = {kw("await")} s.{fn("settle")}();</>];
const open = (app: string, terms: React.ReactNode): Row => ["open", <>{kw("const")} s = {kw("await")} lathra.{fn("open")}({str(`"${app}"`)}, {"{"}<br />{terms}{"});"}</>];
const middle = (message: React.ReactNode): Row[] => [
  ["on", <>s.{fn("on")}({str('"message"')}, show);</>],
  ["deposit", <>{kw("await")} s.{fn("deposit")}();</>],
  ["send", <>{kw("await")} s.{fn("send")}({"{ "}{message}{" }"});</>],
];
const lines = (app: string, players: React.ReactNode, more: React.ReactNode, message: React.ReactNode): Row[] => [FIRST, open(app, <>{"  "}players: [{players}],<br />{more}</>), ...middle(message), LAST];
const stake = (n: number) => <>{"  "}stake: {str(n)},<br /></>;
const shortApp = (address: string) => address.replace(/(@.{4}).*(.{4})$/, "$1…$2");
/** The sealed tender, from the seat of somebody who asks a price. */
export const tenderRows = (app: string, price: string): Row[] => lines(shortApp(app), <>{str('"free"')}, me, {str('"free"')}</>, <>{stake(20)}{"  "}params: {"{ "}job: {str('"Paint the hall"')}{" }"},<br /></>, <>price: {str(`"${price}"`)}</>);
/** An app somebody handed in: this page doesn't know what it takes. */
export const foreignRows = (app: string): Row[] => lines(shortApp(app), <>lathra.address, {str('"free"')}</>, stake(10), "…");

/** What a developer writes for each of the three apps (docs/SDK.md). */
export const LINES: { [D in Demo]: (said: Said) => Row[] } = {
  auction: ({ auction }) => [FIRST, open("auction", <>{"  "}players: [seller, me, {str('"free"')}],<br />{"  "}stake: {str(20)},<br /></>), middle(null)[0], ["deposit", <>{kw("await")} s.{fn("deposit")}({"{ "}bid: {str(`"${auction.bid}"`)}{" }"});</>], LAST],
  rps: ({ rps }) => lines("rps", <>me, {str('"bot"')}</>, stake(10), <>hand: {str(`"${rps.hand}"`)}</>),
  perps: ({ perps }) => perpsExample.slice(perpsExample.indexOf("const lathra")).trim()
    .replace('side: "long", size: 500', `side: "${perps.side}", size: ${perps.size}`)
    .split("\n").map((line): Row => [
      /side:|s\.send/.test(line) ? "send" : null,
      line.split(/("[^"]*"|\b(?:const|await|connect|open|deposit|send|settle|on|\d+)\b)/).map((part, i) =>
        <span key={i} className={i % 2 ? /^(const|await)$/.test(part) ? "k" : /^["0-9]/.test(part) ? "s" : "f" : undefined}>{part}</span>),
    ]),
};
/** In the first screen: the same lines, with the one that carries the player's choice lit. */
export const Snippet = ({ app, said }: { app: Demo; said: Said }) => <pre className="snip">{LINES[app](said).map(([call, line], i) => <code key={i} className={call === (app === "auction" ? "deposit" : "send") ? "lit" : ""}>{line}</code>)}</pre>;

/** The code, one row per call. A row carries its own transactions and how long it took here. */
export function Code({ p, rows }: { p: Play | null; rows: Row[] }) {
  return (
    <ol className="code5">
      {rows.map(([call, line], i) => {
        const d = call && p?.done[call];
        return (
          <li key={i} className={d ? "done" : call && p?.now === call ? "now" : ""}>
            <code>{line}</code>
            {d && (
              <span className="code-out">
                {d.txs.map((t) => <a key={t.txHash} href={txUrl(NET, t.txHash)} target="_blank" rel="noreferrer" aria-label={`${t.what}: the transaction`}>{short(t.txHash, 5, 4)}</a>)}
                <i>{secs(d.ms)}</i>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export const DOING: Record<Call, string> = { open: "Opening", on: "Listening", deposit: "Paying in", send: "Sealing", settle: "Waiting for the result" };

const SHAPE: Record<Hand, string[]> = {
  rock: ["............", "..XX.XX.XX..", ".XXXXXXXXXX.", ".XXXXXXXXXX.", ".XXXXXXXXXXX", ".XXXXXXXXXXX", ".XXXXXXXXXXX", ".XXXXXXXXXX.", "..XXXXXXXX..", "..XXXXXXXX..", "............"],
  paper: ["....XX.XX...", ".XX.XX.XX...", ".XX.XX.XX.XX", ".XX.XX.XX.XX", ".XX.XX.XX.XX", ".XXXXXXXXXXX", ".XXXXXXXXXXX", "XXXXXXXXXXXX", "XXXXXXXXXXX.", ".XXXXXXXXXX.", "..XXXXXXXX.."],
  scissors: [".XX......XX.", ".XXX....XXX.", "..XX....XX..", "..XXX..XXX..", "...XX..XX...", "...XXXXXX...", "..XXXXXXXXX.", ".XXXXXXXXXX.", ".XXXXXXXXXX.", "..XXXXXXXX..", "...XXXXXX..."],
};
/** A hand in cells. One that is still sealed is all covered. */
export const HandPic = ({ hand, flip = false }: { hand: Hand | "veiled"; flip?: boolean }) => hand === "veiled"
  ? <span className="hand7 shut" role="img" aria-label="A covered hand" />
  : <svg className={`hand7 ${flip ? "flip" : ""}`} viewBox="0 0 240 220" role="img" aria-label={cap(hand)}>{SHAPE[hand].flatMap((row, y) => [...row].map((c, x) => c === "X" && <rect key={`${x} ${y}`} x={x * 20 + 1} y={y * 20 + 1} width={18} height={18} fill={glow(120 + ((x * 47 + y * 83) % 11) * 10)} />))}</svg>;
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

const DID: Partial<Record<Tx["what"], string>> = { key: "Key registered", opened: "Session opened", deposit: "Paid in", random: "Draw checked", settled: "Paid out", refunded: "Sent back" };
/** The transactions this browser sent, each as it is confirmed. */
export const Trail = ({ p }: { p: Play }) => (
  <ul className="trail">
    <AnimatePresence initial={false}>
      {p.txs.map((t) => <motion.li key={t.txHash} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={SPRING}><a href={txUrl(NET, t.txHash)} target="_blank" rel="noreferrer">{DID[t.what]}</a></motion.li>)}
    </AnimatePresence>
  </ul>
);

/** The sealed messages in the round's signed log: the same number for everybody who looks. */
const messages = (p: Play) => p.end?.result?.log.length ?? 0;
/** The same in one line, for the demos. */
export function CountLink({ p, className }: { p: Play; className: string }) {
  // after a week Stellar's server no longer names the transaction: then the round's ticket
  if (!p.end!.txHash) return <Link className={className} to={`/explorer/session/${BigInt(`0x${p.id}`)}`}>The payout</Link>;
  return <a className={className} href={txUrl(NET, p.end!.txHash)} target="_blank" rel="noreferrer">{messages(p) ? `${messages(p)} sealed messages, 1 payout` : p.end!.refunded ? "The refund" : "The payout"}</a>;
}
/** What was sent sealed, and the one payout. */
export function Counts({ p }: { p: Play }) {
  if (!p.end?.result) return null;
  return (
    <dl className="counts">
      <div><dd>{messages(p)}</dd><dt>sealed messages</dt></div>
      <div><dd>1</dd><dt><a href={txUrl(NET, p.end.txHash)} target="_blank" rel="noreferrer">payout on Stellar</a></dt></div>
    </dl>
  );
}

/** What Stellar has of this player's bid, and nobody can read or change. */
export const Commitment = ({ p }: { p: Play }) => p.commitment && <p className="trail"><a href={p.paid ? txUrl(NET, p.paid) : contractUrl(NET, NET.provenAuction!)} target="_blank" rel="noreferrer">On Stellar<code>{short(p.commitment, 6, 6)}</code></a></p>;

/** How long something takes, while it does. */
export function Clock() {
  const t0 = useRef(performance.now());
  const [ms, set] = useState(0);
  useEffect(() => {
    let raf = requestAnimationFrame(function tick(t) {
      set(Math.max(0, t - t0.current));
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, []);
  return <span className="zk-t">{(ms / 1000).toFixed(1)} s</span>;
}

/** Seconds until drand publishes the number this session waits for. */
export function Drand({ at }: { at: number | null }) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 500);
    return () => clearInterval(t);
  }, []);
  const left = at ? Math.ceil(at - now) : 0;
  return <>{left > 0 ? `The draw comes in ${left} s` : "Checking the draw"}</>;
}

/** What Stellar has of this machine: Intel's quote, the program, the key. */
export const CheckLink = ({ machine, say = "Check it" }: { machine: Enclave; say?: string }) => <Link className="link4" to={`/explorer/attestation/${machine.quoteHash}`}>{say}</Link>;

/** Said where somebody decides to send something. `attested`: of the place this session runs at, when it runs already. */
export function Trust({ what, attested }: { what: string; attested?: boolean }) {
  const at = usePlace();
  if (at?.machine && (attested ?? at.attested)) return <><span className="c4">Attested</span><span className="t-why">Checked just now. <CheckLink machine={at.machine} say="The proof" /></span></>;
  return <><span className="c4 warn">Not attested</span><span className="t-why">{OWN_SERVER ? `You run it and could read ${what}.` : `We run it and could read ${what}.`}</span></>;
}

/** The server went quiet in the middle, or gave the session up: what happens to this player's stake. null: all is well. */
export function lost({ state: s, you, end, bad, away, lied }: Play): ReactNode {
  if (!s || end || bad) return null;
  if (!lied && (s.phase === "signed" || !(away || s.phase === "failed"))) return null;
  const back = s.endsAt && s.players[you]?.paid && <Back at={s.endsAt + PAID_BACK} stake={`${s.stake} ${s.token}`} />;
  if (lied) return <>Stellar refused the server’s result. {back}</>;
  if (s.phase === "failed") return back || "What was paid in comes back.";
  return <>The server went quiet. {back || "Trying again"}</>;
}
/** A session's time on Stellar ends two minutes after its last message, and a few seconds later this page sends the stakes back. */
const PAID_BACK = 126;

/** An app of yours: this page doesn't know its messages, so yours plays it. */
export const Live = () => (
  <div className="table5 live">
    <div className="t-you">
      <p className="t-word">It’s live</p>
      <img src="/art/v4/feat-tee.webp" width={1000} height={1239} alt="A chip whose core glows" />
      <div className="t-foot"><BtnLink className="btn4 hot" to="/docs/build#4-play">Play it</BtnLink></div>
    </div>
  </div>
);
