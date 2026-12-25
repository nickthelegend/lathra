/** The five calls, running for real: pick a hand, and each line of the code lights up when the network has done it. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { HANDS, Boil, type Demo, type Hand, type Said } from "./Minis";
import { AnimatePresence, Btn, BtnLink, EASE, SPRING, motion } from "../motion/kit";
import { Back } from "./Door";
import { NET, OWN_SERVER, contractUrl, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { secs, type Call, type Play, type usePlay } from "../lib/play";
import type { Terms, Tx } from "../lib/lathra";
import { usePlace } from "../lib/place";
import type { Enclave } from "@lathra/sdk";

type Shown = { hands: (Hand | null)[]; winner: number | null };
export const shownIn = (p: Play) => (p.heard.find((m) => m.type === "shown") as unknown as Shown | undefined) ?? null;
/** After a reload the page has forgotten it, and the app says it again at the end. */
export const handOf = (p: Play) => (p.mine as { hand: Hand } | null)?.hand ?? shownIn(p)?.hands[p.you] ?? null;
/** Ten test XLM each, against one of the server's bots. */
const STAKE = 10;
export const DUEL = (me: string): Terms => ({ players: [me, "bot"], stake: STAKE });

/** The same lines as text, to copy (docs/SDK.md). An app somebody handed in has a seat for a friend, not for a bot. */
export const codeOf = (app: string, other = "bot", message = '{ hand: "rock" }') => `import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const lathra = await connect(Keypair.random());

const s = await lathra.open("${app}", { players: [lathra.address, "${other}"], stake: 10 });
s.on("message", (m) => console.log(m));
await s.deposit();
await s.send(${message});
const { payouts, txHash } = await s.settle();
`;

type Row = [call: Call | null, line: React.ReactNode];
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
const lines = (app: string, other: string, message: React.ReactNode): Row[] => [FIRST, open(app, <>{"  "}players: [lathra.address, {str(`"${other}"`)}],<br />{"  "}stake: {str(10)},<br /></>), ...middle(message), LAST];
const rps = (hand: string) => lines("rps", "bot", <>hand: {str(`"${hand}"`)}</>);

/** What a developer writes for each of the three apps (docs/SDK.md). The perps page came first and talks to the older client. */
export const LINES: { [D in Demo]: (said: Said) => Row[] } = {
  auction: ({ auction }) => [FIRST, open("auction", <>{"  "}players: [seller, me, {str('"free"')}],<br />{"  "}stake: {str(20)},<br /></>), middle(null)[0], ["deposit", <>{kw("await")} s.{fn("deposit")}({"{ "}bid: {str(`"${auction.bid}"`)}{" }"});</>], LAST],
  rps: (said) => rps(said.rps.hand),
  perps: ({ perps }) => [
    [null, <>{kw("const")} seq = {kw("new")} {fn("SequencerClient")}(url);</>],
    ["open", <>{kw("const")} m = {kw("await")} seq.{fn("createMarket")}(<br />{"  "}[me, bot], stake, wallet);</>],
    ["on", <>{kw("const")} conn = seq.{fn("connect")}(m.marketId,<br />{"  "}me, status.orderKey, sign, show);</>],
    ["send", <>conn.{fn("order")}({"{"}<br />{"  "}side: {str(`"${perps.side}"`)}, size: {str(perps.size)},<br />{"  "}kind: {str('"market"')}, leverage: {str(5)},<br />{"});"}</>],
    ["settle", <>conn.{fn("settle")}();</>],
  ],
};
/** In the first screen: the same lines, with the one that carries the player's choice lit. */
export const Snippet = ({ app, said }: { app: Demo; said: Said }) => <pre className="snip">{LINES[app](said).map(([call, line], i) => <code key={i} className={call === (app === "auction" ? "deposit" : "send") ? "lit" : ""}>{line}</code>)}</pre>;

/** The code, one row per call. A row carries its own transactions and how long it took here. `app`: one that somebody handed in. */
export function Code({ p, app }: { p: Play; app?: { address: string; example: boolean } }) {
  const hand = handOf(p) ?? "rock";
  const rows = !app ? rps(hand) : lines(app.address.replace(/(@.{8}).*(.{6})$/, "$1…$2"), "free", app.example ? <>hand: {str(`"${hand}"`)}</> : "…");
  return (
    <ol className="code5">
      {rows.map(([call, line], i) => {
        const d = call && p.done[call];
        return (
          <li key={i} className={d ? "done" : call && p.now === call ? "now" : ""}>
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

const DOING: Record<Call, string> = { open: "Opening", on: "Listening", deposit: "Paying in", send: "Sealing", settle: "Waiting for the result" };

export const HandPic = ({ hand, flip = false }: { hand: Hand | "veiled"; flip?: boolean }) => <img className={flip ? "flip" : ""} src={`/art/v5/hand-${hand}.webp`} width={1200} height={800} alt={hand === "veiled" ? "A covered hand" : `A chrome hand: ${hand}`} />;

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

/** Beside the code: the player's screen above, and under it what the network got of the same moment. */
export function Table({ p, start, again, net = true }: ReturnType<typeof usePlay> & { net?: boolean }) {
  const hand = handOf(p), shown = shownIn(p), over = p.end !== null;
  const theirs = shown?.hands[1 - p.you] ?? null;
  // at an app somebody handed in, a second test wallet of this browser sits there (lib/hosted.ts)
  const other = p.state?.players[1 - p.you]?.bot ? "The bot" : "The other side";
  const won = !over || Number(p.end!.you) === STAKE ? null : Number(p.end!.you) > STAKE;
  const waits = p.state?.phase === "drawing";
  const word = p.bad ? (p.bad.soft ? "Not connected" : "It stopped") : over ? (p.end!.refunded ? "Sent back" : won === null ? "A draw" : won ? "You win" : `${other} wins`) : p.now ? DOING[p.now] : hand ? "One moment" : "Pick a hand";
  return (
    <div className="table5">
      <div className="t-you">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p key={word} className="t-word" role="status" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: EASE }}>{word}</motion.p>
        </AnimatePresence>
        {hand ? (
          <div className="t-duel">
            <motion.div initial={{ x: "-60%", opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={SPRING}><HandPic hand={hand} /></motion.div>
            <motion.div initial={{ x: "60%", opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={SPRING}><HandPic hand={over && theirs ? theirs : "veiled"} flip /></motion.div>
          </div>
        ) : (
          <div className="t-pick">{HANDS.map((h) => <button key={h} type="button" aria-label={h} onClick={() => void start(DUEL, { hand: h })}><HandPic hand={h} /></button>)}</div>
        )}
        <div className="t-foot">
          {p.bad && <span className="t-why">{p.bad.why}</span>}
          {waits && !over && !p.bad && <span className="t-why"><Drand at={p.state!.randomAt} /></span>}
          {over && <Counts p={p} />}
          {p.bad || over ? <Btn className="btn4 hot" onClick={again}>{p.bad ? "Back" : "Again"}</Btn> : lost(p) ? <span className="t-why">{lost(p)}</span> : <Trust what="it" attested={p.attested} />}
        </div>
      </div>
      {net && (
        <div className="t-net">
          <span>The network sees</span>
          {p.sealed ? <Boil hex={p.sealed.ct.slice(0, 220)} ms={900} /> : <em>Nothing yet</em>}
        </div>
      )}
    </div>
  );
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
  <div className="table5">
    <div className="t-you">
      <p className="t-word">It’s live</p>
      <div className="t-duel"><HandPic hand="veiled" /><HandPic hand="veiled" flip /></div>
      <div className="t-foot"><BtnLink className="btn4 hot" to="/docs/build#4-play">Play it</BtnLink></div>
    </div>
  </div>
);
