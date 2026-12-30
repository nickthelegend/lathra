import { plain } from "../lib/plain";
import { useEffect, useState, type ReactNode, type Ref } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { V2Name } from "../components/Art";
import { Curtain, Switch } from "../components/Veil";
import { Walk, type Leg } from "../components/Walk";
import { AnimatePresence, Btn, BtnA, BtnLink, CountUp, EASE, SPRING, motion } from "../motion/kit";
import { NET, OWN_SERVER, accountUrl, txUrl } from "../lib/net";
import { STAKE, STEPS, busyOf, isBot, TOO_DEAR, useBalances, useBurner, useOpenCost, usePrices, useRefund, useRound, useVenue, type Opening, type Price, type Refund, type Round } from "../lib/round";
import type { Room, Where } from "../lib/place";
import { ATTESTED, PRACTICE, recentSessions } from "../lib/sessions";
import { roundTime, type SequencerStatus } from "@lathra/sdk";
import { clock, money, px, shares, short, signed, wait } from "../lib/format";
import { why } from "../lib/why";
import { useAsync } from "../lib/useAsync";
import { useNow } from "../lib/useNow";
import { waits } from "../lib/waits";
import { CheckLink } from "../components/Run";
import { useBehind } from "../components/Behind";
import { Terminal, plot } from "./Terminal";

/** At rest the curtain stands parted around the public price, wide enough that no pleat runs behind it. */
const REST = matchMedia("(max-width: 860px)").matches ? 0.42 : 0.46;

/** While a round starts, the steps stand between its halves: on a wide page they fit, elsewhere it opens further. */
const WALK = matchMedia("(min-width: 1280px)").matches ? REST : REST < 0.45 ? 0.86 : 0.7;

/** `room`: the one in the address. Without it the best there is. */
export function Trade({ room }: { room?: Room }) {
  const { marketId } = useParams();
  const nav = useNavigate();
  const kp = useBurner();
  const { venue, ask, where } = useVenue(marketId, room);
  const { bal, refresh } = useBalances(kp.publicKey());
  const prices = usePrices();
  const round = useRound(venue, ask, kp, marketId, refresh);
  const at = venue.kind === "ready" ? venue.at : null;
  const opening = useOpenCost((round.phase === "idle" || round.phase === "lost") && venue.kind === "ready" ? venue.status : null, kp.publicKey(), bal);
  const refund = useRefund(kp, round.phase !== "idle" && round.phase !== "lost", refresh, venue.kind === "ready");
  const status = venue.kind === "ready" ? venue.status : null;
  const freeAt = venue.kind === "ready" ? venue.freeAt : null;
  const mark = round.batch?.record.mark_micro ?? prices.at(-1)?.micro ?? null;
  const { phase } = round;
  const live = phase === "trading" || phase === "closing";
  // the next round is where this one was
  const again = () => nav(at?.room === "encrypted" ? ROOMS.encrypted : "/trade");
  const resting = phase === "idle" && !refund;
  const behind = useBehind(status);
  // behind the curtain the round is watched to its end; only what needs an answer comes in front
  const watched = behind.on && phase === "closing" && !round.error;
  // the curtain parts a little more with every transaction that lands, and all the way when trading starts
  const open = phase === "trading" || phase === "paid" || watched ? 1 : phase === "starting" ? WALK + 0.01 * (round.step ?? 0) : phase === "waiting" ? WALK + 0.03 : phase === "idle" || phase === "join" || phase === "unsure" || phase === "watching" ? REST : 0;

  // the price went over the limit after the page had read it: read it again, so the screen says so too
  const { check } = opening;
  useEffect(() => {
    if (round.error?.startsWith(TOO_DEAR)) check();
  }, [round.error, check]);

  return (
    <main className={`tr ${watched ? "watched" : ""}`} data-phase={phase}>
      <h1 className="sr">Trade XLM-PERP</h1>
      {live ? <Terminal round={round} mark={mark} prices={prices} status={status!} behind={behind} />
        : phase === "paid" ? <Paid round={round} again={again} />
        : null}
      <Curtain open={open} className="full" />
      {status?.venue === "practice" && <p className="unattested"><b>Not attested</b> <span>Other traders can't see your order. {OWN_SERVER ? "You" : "We"}, who run this server, can.</span></p>}
      {at?.attested && <p className="unattested ok"><b>Attested</b> <span>Only the secure machine reads your order.</span> <CheckLink machine={at.machine!} /></p>}
      {at && status?.venue !== "practice" && !at.attested && <p className="unattested"><b>Not attested</b> <span>{at.machine ? "A rehearsal, without a secure machine." : "This machine's proof does not hold."}</span></p>}

      {resting && where && <Rooms where={where} room={room ?? where.places[0].room} />}
      <div className="tr-front" data-phase={phase}>
        {phase === "idle" && !refund && !opening.cost?.over && <PriceLine prices={prices} />}
        <AnimatePresence mode="popLayout" initial={false}>
          {(phase === "idle" || phase === "lost") && refund && <Front key="refund"><Stopped {...refund} alive={phase === "idle"} opening={opening} onNew={status?.house && !freeAt ? () => round.start(status.house!) : undefined} /></Front>}
          {phase === "idle" && !refund && opening.cost?.over && (
            <Front key="dear">
              <p className="say dear">{TOO_DEAR}</p>
              <Fee opening={opening} />
              <Btn className="btn4 hot xl" onClick={opening.check} disabled={opening.checking}>Check again</Btn>
              <PastRound />
            </Front>
          )}
          {resting && !opening.cost?.over && freeAt && (
            <Front key="busy">
              <p className="say" role="status">{plain(busyOf(status!)?.why ?? "")}</p>
              <FreeAt at={freeAt} />
              {room === "encrypted" && where?.recording && <BtnLink className="btn4 hot xl" to={LAST}>The last encrypted round</BtnLink>}
            </Front>
          )}
          {resting && room === "encrypted" && venue.kind !== "ready" && venue.kind !== "loading" && (
            <Front key="none">
              <p className="say" role="status">No live round right now.</p>
              {where?.recording && <BtnLink className="btn4 hot xl" to={LAST}>The last encrypted round</BtnLink>}
            </Front>
          )}
          {resting && !(room === "encrypted" && venue.kind !== "ready" && venue.kind !== "loading") && !opening.cost?.over && !freeAt && (
            <Front key="idle">
              <p className="big-price"><small>XLM</small>{mark ? <span>${px(mark)}</span> : <span className="skeleton" aria-label="Loading price" />}</p>
              {status?.house ? <Open opening={opening} onClick={() => round.start(status.house!)}>Start a round</Open> : venue.kind !== "loading" && <Watch setup={venue.kind !== "ready"} />}
              {status?.house && <p className="fee4 whole"><span>100 test USDC.</span>{" "}<span>{waits(status).slow ? perMatch(status) : "Starts in about a minute."}</span></p>}
              {status?.house && <Fee opening={opening} />}
              {room === "encrypted" && where?.recording && <Link className="link4" to={LAST}>The last encrypted round</Link>}
              {venue.kind === "offline" && <p className="fee4" role="status">Not connected. <button type="button" className="link4" onClick={() => window.location.reload()}>Try again</button></p>}
              {status && room !== "encrypted" && <Friend me={kp.publicKey()} onStart={round.start} solo={!status.house} ready={(status.venue === "practice" || !!at?.machine) && (!status.house || !!opening.cost)} />}
            </Front>
          )}
          {(phase === "starting" || phase === "waiting") && (
            <Front key="steps">
              <Starting round={round} status={status} />
              {round.away && <p className="fee4" role="status">{AWAY}</p>}
              {phase === "waiting" && round.state && !round.state.traders.some((t) => isBot(status, t)) && !round.state.deposited.every(Boolean) && <Copy text={location.href} label="Copy invite link" className="btn4 white xl" />}
            </Front>
          )}
          {phase === "unsure" && (
            <Front key="unsure">
              <p className="say" role="status">Testnet stopped answering.</p>
              <p className="fee4">Your payment may have gone through. Checking.</p>
              <a className="btn4 xl" href={txUrl(NET, round.unsure!.hash)} target="_blank" rel="noreferrer">On chain</a>
            </Front>
          )}
          {phase === "join" && <Front key="join"><p className="say">A trader is waiting.</p><Btn className="btn4 hot xl" onClick={round.join} disabled={status?.venue !== "practice" && !at?.machine}>Join with 100 USDC</Btn></Front>}
          {phase === "closing" && !watched && (
            <Front key="closing" after={0.65}>
              <Closing round={round} status={status} />
              {round.error && round.state?.settlement && <Btn className="btn4 hot" onClick={round.retryPay}>Try again</Btn>}
            </Front>
          )}
          {phase === "lost" && refund === null && <Front key="lost"><p className="say" role="status">{round.state ? "This round has ended." : "Not found"}</p><Btn className="btn4 hot xl" onClick={again}>Another one</Btn></Front>}
          {phase === "watching" && <Front key="watching"><p className="say" role="status">Already running</p><Btn className="btn4 hot xl" onClick={again}>Another one</Btn></Front>}
        </AnimatePresence>
      </div>

      {live && round.away && !round.error && <div className="oops" role="status"><span>{AWAY}</span></div>}
      {(phase === "idle" || phase === "lost") && (
        <footer className="tr-foot">
          <span className="chips"><span className="c4">Test money</span>{status?.house && !opening.cost?.over && <span className="c4">Against a bot</span>}</span>
          <Wallet address={kp.publicKey()} usdc={bal?.usdc ?? null} />
        </footer>
      )}
      <AnimatePresence>
        {round.error && (
          <motion.div key="err" className="oops" role="alert" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING}>
            <span>{round.error}</span><button type="button" aria-label="Dismiss" onClick={round.clearError}>×</button>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}

/** On encrypted accounts, from the server's own measurement. */
const perMatch = (status: SequencerStatus) => (status.accounts?.matchMs ? `One match takes about ${wait(status.accounts.matchMs)} here.` : "One match takes a while here.");

const ROOMS: Record<Room, string> = { machine: "/trade", quick: "/trade/quick", encrypted: "/trade/encrypted" };
const NAMES: Record<Room, string> = { machine: "Attested", quick: "Quick", encrypted: "Encrypted" };
const LAST = "/trade/encrypted/last";
/** Which server to play on, if there is more than one. */
function Rooms({ where, room }: { where: Where; room: Room }) {
  const nav = useNavigate();
  if (where.rooms.length < 2) return null;
  return <Switch id="rooms" label="Where to play" className="rooms4" value={room} onChange={(r) => nav(r === where.rooms[0] ? "/trade" : ROOMS[r])} options={where.rooms.map((r) => [r, NAMES[r]] as const)} />;
}

/** In a round, when the server cannot be reached. The stake is on Stellar, not there. */
const AWAY = "Connection lost. Trying again.";
/** While Friendbot's money for a fee this wallet cannot pay is on its way. */
const TOPPING = "Getting more test XLM";
const xlm = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 1 : 0 });

/** How long a full venue takes at most until somebody's round is over. */
function FreeAt({ at }: { at: number }) {
  return <p className="big-price"><small>Free within</small><span>{clock(Math.max(0, at - useNow() / 1000))}</span></p>;
}

/** `after`: wait that many seconds, so the words come when the curtain has met and never stand on the order book. */
function Front({ children, after = 0, ref }: { children: ReactNode; after?: number; ref?: Ref<HTMLDivElement> }) {
  return <motion.div ref={ref} className="front-in" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.28, ease: EASE, delay: after }}>{children}</motion.div>;
}

// ------------------------------------------------------------ before and after a round

/** The liquidated round of Dec 22 (docs/PROOF.md): what a round leaves on Stellar, for when a new one cannot be opened. */
const PAST = {
  id: "15896274022484011017",
  deposits: ["60171d961079b15611ea3d76fb584a28c19b930800f26cb0965c95a4f41d1cda", "000de88455741782d7be6450d92d0f21b3a3523871a823ae35ba4b2c6fefb1d5"],
  payout: "3e1d4a68fdb3a893250d9e9990c61118e8fdae358b8c65bec5a44b321f455fc7",
};
function PastRound() {
  const { data } = useAsync(async () => (await PRACTICE.connect()).getSession(BigInt(PAST.id)));
  const tx = (hash: string, text: string) => <a href={txUrl(NET, hash)} target="_blank" rel="noreferrer">{text}</a>;
  return (
    <section className="past4" aria-label="A past round, already paid">
      <Link to={`/explorer/session/${PAST.id}`}><b>Past round</b><small>{data ? new Date(data.openedAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "\u00a0"}</small></Link>
      <p><small>Paid</small>{data ? <b>{shares(data.payouts).map(money).join(" / ")} <em>USDC</em></b> : <b className="skeleton" aria-label="Reading it from Stellar" />}</p>
      <nav aria-label="On Stellar">{tx(PAST.deposits[0], "Deposit 1")}{tx(PAST.deposits[1], "Deposit 2")}{tx(PAST.payout, "Payout")}</nav>
    </section>
  );
}

/** The last hours of Reflector XLM/USD as one thread between the two halves of the curtain. */
function PriceLine({ prices }: { prices: Price[] }) {
  if (prices.length < 2) return null;
  const { line, end } = plot(prices, 1000, 200, 0.12);
  return (
    <div className="thread" aria-hidden="true">
      <svg viewBox="0 0 1000 200" preserveAspectRatio="none"><path d={line} vectorEffect="non-scaling-stroke" /></svg>
      <i style={{ top: `${end / 2}%` }} />
    </div>
  );
}

/** From Start to the first match. Each tick is something that happened, with its transaction on Stellar. */
function Starting({ round: { phase, step, state, mine, trail, topping }, status }: { round: Round; status: SequencerStatus | null }) {
  const now = useNow() / 1000;
  if (phase === "waiting" && !state) return <Walk say="Finding your round" art="session-missing" legs={[]} />;
  const others = state ? state.traders.filter((_, i) => i !== mine) : [];
  const bot = state ? others.every((t) => isBot(status, t)) : !!status?.house;
  const inn = (t: string) => !!trail.deposits[t] || !!state?.deposited[state.traders.indexOf(t)];
  const me = state && inn(state.traders[mine]);
  // after a reload the deposit may still be on its way
  const at = phase === "starting" ? step ?? 0 : me || step === 3 ? 3 : 2;
  const them = others.length > 0 && others.every(inn);
  const due = state && them ? roundTime(state.beaconRound) - now : 0;
  const legs: Leg[] = [
    { say: "Test USDC", done: at > 0 || !!trail.usdc, tx: trail.usdc },
    { say: "Round opened", done: at > 1 || !!trail.opened, tx: trail.opened },
    { say: "Your 100 USDC", done: at > 2, tx: state ? trail.deposits[state.traders[mine]] : null },
    ...(others.length ? others : [""]).map((t, i): Leg => ({ say: `${isBot(status, t) || (!t && bot) ? "Bot" : "Friend"}${others.length > 1 ? ` ${i + 1}` : ""}'s 100 USDC`, done: !!t && inn(t), tx: trail.deposits[t] })),
    // drand publishes it at a time everybody knows; then the bot, or this page, puts it on Stellar
    { say: "Random number", done: !!trail.beacon, tx: trail.beacon, left: due > 0 ? clock(due) : undefined },
  ];
  const [say, art]: [string, V2Name] = at === 0 ? [STEPS[0], "feat-order"] : at === 1 ? [STEPS[1], "session-missing"] : at === 2 ? [STEPS[2], "feat-deposit"]
    : them ? ["Waiting for the random number", "feat-beacon"] : [bot ? "The bot pays in" : "Waiting for the other side", "seen-veil"];
  return <Walk say={topping ? TOPPING : say} art={art} legs={legs} />;
}

/** From Cash out to the money. */
function Closing({ round: { state, mine, trail, topping, unanswered, calculating }, status }: { round: Round; status: SequencerStatus | null }) {
  const now = useNow();
  if (!state) return null;
  const { settlement, settleVotes, traders, tradingEndsAt } = state;
  const over = state.phase !== "trading" || settleVotes.every(Boolean);
  const bot = traders.every((t, i) => i === mine || isBot(status, t));
  const legs: Leg[] = [
    // when the time runs out, a round ends without everybody asking for it
    ...(over && !settleVotes.every(Boolean) ? [{ say: "Trading time is over", done: true }]
      : [{ say: "You cash out", done: true }, { say: bot ? "Bot agrees" : "The others agree", done: over }]),
    { say: "Random number", done: !!trail.beacon, tx: trail.beacon },
    { say: "Two signatures", done: !!settlement },
    { say: "Payout", done: false },
  ];
  // the match that runs is finished first: it may still change what is paid
  const [say, art]: [string, V2Name] = calculating && !settlement ? [`Calculating, ${clock((now - calculating.since) / 1000)}${calculating.about ? ` of about ${clock(calculating.about / 1000)}` : ""}`, "feat-pq"]
    : !over ? [unanswered && tradingEndsAt ? `Paid when the round ends, in ${clock(Math.max(0, tradingEndsAt - now / 1000))}` : bot ? "Asking the bot" : "Waiting for the other trader", "seen-veil"]
    : !settlement ? ["Closing the round", "feat-pq"]
    : !trail.beacon ? ["Paying out on Stellar", "feat-beacon"]
    : ["Paying out on Stellar", "feat-settle"];
  return <Walk say={topping ? TOPPING : say} art={art} legs={legs} />;
}

/** No venue on this computer: show the last round that really settled instead of a dead end. */
function Watch({ setup }: { setup: boolean }) {
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    void recentSessions(20).then((l) => setLast(String(l.find((x) => x.session.status === "settled" && (x.hub === PRACTICE || x.hub === ATTESTED))?.session.id ?? "")));
  }, []);
  return (
    <div className="row4">
      {last && <BtnLink className="btn4 hot xl" to={`/explorer/session/${last}`}>Watch the last round</BtnLink>}
      <BtnLink className={`btn4 xl ${last ? "" : "hot"}`} to="/docs/run">{setup ? "Run it yourself" : "Docs"}</BtnLink>
    </div>
  );
}

/** The network fee of opening a round, from the network's own simulation. */
function Fee({ opening: { cost, failed } }: { opening: Opening }) {
  return <p className="fee4">{failed ? "The network fee did not load." : !cost ? "\u00a0" : cost.over ? `${xlm(cost.xlm)} XLM to open. This wallet can pay ${xlm(cost.purse)}.` : `Network fee ${xlm(cost.xlm)} XLM`}</p>;
}

/** Opens a round, but only once its fee is on the screen. */
function Open({ opening: { cost, failed, check }, className = "btn4 hot xl", onClick, children }: { opening: Opening; className?: string; onClick: () => void; children: string }) {
  if (failed) return <Btn className={className} onClick={check}>Check again</Btn>;
  return <Btn className={className} onClick={onClick} disabled={!cost || cost.over}>{children}</Btn>;
}

function Friend({ me, onStart, solo, ready }: { me: string; onStart: (address: string) => void; solo: boolean; ready: boolean }) {
  const [open, setOpen] = useState(solo);
  const [who, setWho] = useState("");
  const ok = /^G[A-Z2-7]{55}$/.test(who.trim()) && who.trim() !== me;
  if (!open) return <button type="button" className="link4" onClick={() => setOpen(true)}>Play a friend</button>;
  return (
    <motion.form className="friend" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} onSubmit={(e) => { e.preventDefault(); if (ok && ready) onStart(who.trim()); }}>
      <input aria-label="Friend's address" placeholder="Friend's address" value={who} onChange={(e) => setWho(e.target.value)} spellCheck={false} autoComplete="off" />
      <Btn className="btn4" type="submit" disabled={!ok || !ready}>Invite</Btn>
      <Copy text={me} label="Copy mine" />
    </motion.form>
  );
}

function Copy({ text, label, className = "link4" }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className={className} onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? "Copied" : label}</button>;
}

function Wallet({ address, usdc }: { address: string; usdc: string | null }) {
  return (
    <a className="wallet4" href={accountUrl(NET, address)} target="_blank" rel="noreferrer" aria-label={`Your test wallet ${short(address, 4, 4)}`}>
      <b>{usdc ? `${money(Number(usdc))} USDC` : "New wallet"}</b><span>{short(address, 4, 4)}</span>
    </a>
  );
}

/** A round that never settled: its margin comes back from the contract after the timeout, by anyone's hand. */
function Stopped({ at, paid, busy, topping, error, unsure, tx, send, marketId, alive, opening, onNew }: Refund & { alive: boolean; opening: Opening; onNew?: () => void }) {
  const nav = useNavigate();
  const left = at - useNow() / 1000;
  const again = onNew && <Open opening={opening} className={tx ? "btn4 hot xl" : "link4"} onClick={onNew}>{tx ? "Start a round" : "Start a new round"}</Open>;
  if (tx) return (
    <>
      <p className="say" role="status">100 USDC is back.</p>
      <div className="row4 mid">{again}<a className="btn4 xl" href={txUrl(NET, tx)} target="_blank" rel="noreferrer">On chain</a></div>
      {onNew && <Fee opening={opening} />}
    </>
  );
  return (
    <>
      <p className="say">{left > 0 && alive ? "Your round is still open." : "Your round stopped."}</p>
      {!paid ? null
        : left > 0
        ? <p className="big-price"><small>Refund in</small><span>{clock(left)}</span></p>
        : unsure ? <a className="btn4 xl" href={txUrl(NET, unsure)} target="_blank" rel="noreferrer">On chain</a>
        : <Btn className="btn4 hot xl" disabled={busy} onClick={() => void send()}>{topping ? TOPPING : busy ? "Refunding" : "Refund 100 USDC"}</Btn>}
      {unsure && <p className="fee4" role="status">Your refund may have gone through.</p>}
      {left > 0 && alive && <Btn className="btn4 hot xl" onClick={() => nav(`/trade/${marketId}`)}>Back to it</Btn>}
      {error && <p className="c4 bad" role="alert">Refund failed. Try again.</p>}
      {again}
      {onNew && <Fee opening={opening} />}
    </>
  );
}

function Paid({ round, again }: { round: Round; again: () => void }) {
  const p = round.paid!;
  const onStellar = p.tx ? <BtnA className="btn4 white xl" href={txUrl(NET, p.tx)} target="_blank" rel="noreferrer">{p.refunded ? "Refund on Stellar" : "Paid on Stellar"}</BtnA>
    : p.tx === undefined && <Btn className="btn4 xl" disabled>Finding the payment</Btn>;
  // somebody else's round, or one that never ended: what everybody may know
  if (p.mine === null || p.refunded) return (
    <section className="paid">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: 0.25 }}>
        <p className="paid-l">{p.refunded ? "Sent back" : "This round is over"}</p>
        <p className="paid-n two">{p.payouts.map(money).join(" / ")}<small>USDC</small></p>
        <div className="row4"><Btn className="btn4 hot xl" onClick={again}>Another one</Btn>{onStellar}</div>
        <Link className="link4" to={`/explorer/session/${p.sessionId}`}>The round's ticket</Link>
      </motion.div>
    </section>
  );
  const change = p.mine - Number(STAKE) / 1e7;
  const marks = new Map(round.state?.batches.map((b) => [b.batch, b.mark_micro]));
  return (
    <section className="paid">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: 0.25 }}>
        <p className="paid-l">Paid to you</p>
        <p className="paid-n"><CountUp value={p.mine} format={money} /><small>USDC</small></p>
        <p className={`paid-d ${change >= 0 ? "up" : "down"}`}>{signed(change)}</p>
        {round.account && <p className="paid-w">{why({ events: round.events, mark: p.mark, marks })}</p>}
        <div className="row4">
          <Btn className="btn4 hot xl" onClick={again}>Play again</Btn>
          {onStellar}
        </div>
        <Link className="link4" to={`/explorer/session/${p.sessionId}`}>Your round's ticket</Link>
      </motion.div>
    </section>
  );
}
