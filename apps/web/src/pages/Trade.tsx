import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Curtain } from "../components/Veil";
import { AnimatePresence, Btn, BtnA, BtnLink, CountUp, EASE, SPRING, motion } from "../motion/kit";
import { NET, OWN_SERVER, accountUrl, txUrl } from "../lib/net";
import { STAKE, STEPS, isBot, TOO_DEAR, useAttested, useBalances, useBurner, useOpenCost, usePrices, useRefund, useRound, useVenue, type Opening, type Price, type Refund, type Round } from "../lib/round";
import { ATTESTED, PRACTICE, recentSessions } from "../lib/sessions";
import { clock, money, px, short, signed } from "../lib/format";
import { useAsync } from "../lib/useAsync";
import { useNow } from "../lib/useNow";
import { Terminal, plot } from "./Terminal";

/** At rest the curtain stands parted around the public price, wide enough that no pleat runs behind it. */
const REST = matchMedia("(max-width: 860px)").matches ? 0.42 : 0.46;

export function Trade() {
  const { marketId } = useParams();
  const nav = useNavigate();
  const kp = useBurner();
  const { venue, ask } = useVenue();
  const { bal, refresh } = useBalances(kp.publicKey());
  const prices = usePrices();
  const round = useRound(venue, ask, kp, marketId, refresh);
  const proof = useAttested(venue.kind === "ready" ? venue.status : null);
  const opening = useOpenCost((round.phase === "idle" || round.phase === "lost") && venue.kind === "ready" ? venue.status : null, kp.publicKey(), bal);
  const refund = useRefund(kp, round.phase !== "idle" && round.phase !== "lost", refresh, venue.kind === "ready" && venue.status.venue === "practice");
  const status = venue.kind === "ready" ? venue.status : null;
  const freeAt = venue.kind === "ready" ? venue.freeAt : null;
  const mark = round.batch?.record.mark_micro ?? prices.at(-1)?.micro ?? null;
  const { phase } = round;
  const live = phase === "trading" || phase === "closing";
  // the curtain parts a little more with every transaction that lands, and all the way when trading starts
  const open = phase === "trading" || phase === "paid" ? 1 : phase === "starting" ? REST + 0.03 * (round.step ?? 0) : phase === "waiting" ? REST + 0.12 : phase === "idle" || phase === "join" || phase === "unsure" ? REST : 0;

  // the price went over the limit after the page had read it: read it again, so the screen says so too
  const { check } = opening;
  useEffect(() => {
    if (round.error?.startsWith(TOO_DEAR)) check();
  }, [round.error, check]);

  return (
    <main className="tr" data-phase={phase}>
      <h1 className="sr">Trade XLM-PERP</h1>
      {live ? <Terminal round={round} mark={mark} prices={prices} status={status!} />
        : phase === "paid" ? <Paid round={round} again={() => nav("/trade")} />
        : null}
      <Curtain open={open} className="full" />
      {status?.venue === "practice" && <p className="unattested"><b>Not attested</b> <span>Other traders can't see your order. {OWN_SERVER ? "You" : "We"}, who run this server, can.</span></p>}
      {status?.venue === "attested" && (proof.ok ? <p className="unattested ok"><b>Attested</b> <span>Only the machine reads your orders.</span></p>
        : <p className="unattested" role="status">{proof.bad ? <><b>Not attested</b> <span>This machine's proof does not hold.</span></> : "Checking the machine's proof"}</p>)}

      <div className="tr-front" data-phase={phase}>
        {phase === "idle" && !refund && !opening.cost?.over && <PriceLine prices={prices} />}
        <AnimatePresence mode="wait" initial={false}>
          {(phase === "idle" || phase === "lost") && refund && <Front key="refund"><Stopped {...refund} alive={phase === "idle"} opening={opening} onNew={status?.house && !freeAt ? () => round.start(status.house!) : undefined} /></Front>}
          {phase === "idle" && !refund && opening.cost?.over && (
            <Front key="dear">
              <p className="say dear">{TOO_DEAR}</p>
              <Fee opening={opening} />
              <Btn className="btn4 hot xl" onClick={opening.check} disabled={opening.checking}>Check again</Btn>
              <PastRound />
            </Front>
          )}
          {phase === "idle" && !refund && !opening.cost?.over && freeAt && (
            <Front key="busy">
              <p className="say" role="status">{status!.busy!.why}</p>
              <FreeAt at={freeAt} />
            </Front>
          )}
          {phase === "idle" && !refund && !opening.cost?.over && !freeAt && (
            <Front key="idle">
              <p className="big-price"><small>XLM</small>{mark ? <span>${px(mark)}</span> : <span className="skeleton" aria-label="Loading price" />}</p>
              {status?.house ? <Open opening={opening} onClick={() => round.start(status.house!)}>Start a round</Open> : venue.kind !== "loading" && <Watch setup={venue.kind !== "ready"} />}
              {status?.house && <Fee opening={opening} />}
              {venue.kind === "offline" && <p className="fee4" role="status">The practice server does not answer. Trying again.</p>}
              {status && <Friend me={kp.publicKey()} onStart={round.start} solo={!status.house} ready={status.venue === "attested" ? proof.ok : !status.house || !!opening.cost} />}
            </Front>
          )}
          {(phase === "starting" || phase === "waiting") && (
            <Front key="steps">
              <Steps step={phase === "waiting" ? 3 : round.step ?? 0} topping={round.topping} />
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
          {phase === "join" && <Front key="join"><p className="say">A trader is waiting.</p><Btn className="btn4 hot xl" onClick={round.join} disabled={status?.venue === "attested" && !proof.ok}>Join with 100 USDC</Btn></Front>}
          {phase === "closing" && (
            <Front key="closing" after={0.65}>
              <p className="say" role="status">{round.topping ? TOPPING : round.state?.settlement ? "Paying out on Stellar" : round.state?.phase === "trading" && !allVoted(round) ? (round.unanswered && round.state.tradingEndsAt ? <Ends at={round.state.tradingEndsAt} /> : "Waiting for the other trader") : "Closing the round"}</p>
              {round.error && round.state?.settlement && <Btn className="btn4 hot" onClick={round.retryPay}>Try again</Btn>}
            </Front>
          )}
          {phase === "lost" && refund === null && <Front key="lost"><p className="say">This round has ended.</p><Btn className="btn4 hot xl" onClick={() => nav("/trade")}>New round</Btn></Front>}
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

/** In a round, when the server cannot be reached. The stake is on Stellar, not there. */
const AWAY = "Connection lost. Trying again.";
/** While Friendbot's money for a fee this wallet cannot pay is on its way. */
const TOPPING = "Getting more test XLM";
const xlm = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 1 : 0 });
const allVoted = (r: Round) => !!r.state?.settleVotes.every(Boolean);

/** How long a full venue takes at most until somebody's round is over. */
function FreeAt({ at }: { at: number }) {
  return <p className="big-price"><small>Free within</small><span>{clock(Math.max(0, at - useNow() / 1000))}</span></p>;
}

/** The other side does not cash out: the round pays anyway once trading is over. */
function Ends({ at }: { at: number }) {
  return <>Paid when the round ends, in {clock(Math.max(0, at - useNow() / 1000))}</>;
}

/** `after`: wait that many seconds, so the words come when the curtain has met and never stand on the order book. */
function Front({ children, after = 0 }: { children: ReactNode; after?: number }) {
  return <motion.div className="front-in" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.28, ease: EASE, delay: after }}>{children}</motion.div>;
}

// ------------------------------------------------------------ before and after a round

/** A round two people played on Dec 22 (README, proof table): what a round leaves on Stellar, for when a new one cannot be opened. */
const PAST = {
  id: "5060408499205126515",
  deposits: ["b81a2063c69cdbdad4d76445a3bce1990857621b8bbe983e333552978c376300", "000900d99184540668a71c987465ce4ca5a6292d99c7bd683d176b11c9cb267b"],
  payout: "7cfe852ff64d1bc6af1b6de6427540ea7d4e1faab2831df3c5a0b30b209228a9",
};
function PastRound() {
  const { data } = useAsync(async () => (await PRACTICE.connect()).getSession(BigInt(PAST.id)));
  const tx = (hash: string, text: string) => <a href={txUrl(NET, hash)} target="_blank" rel="noreferrer">{text}</a>;
  return (
    <section className="past4" aria-label="A past round, already paid">
      <Link to={`/explorer/session/${PAST.id}`}><b>Past round</b><small>{data ? new Date(data.openedAt * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "\u00a0"}</small></Link>
      <p><small>Paid</small>{data ? <b>{data.payouts.map((x) => money(Number(x) / 1e7)).join(" / ")} <em>USDC</em></b> : <b className="skeleton" aria-label="Reading it from Stellar" />}</p>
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

function Steps({ step, topping }: { step: number; topping: boolean }) {
  return (
    <div className="steps" role="status">
      <AnimatePresence mode="wait" initial={false}>
        <motion.p key={topping ? TOPPING : step} className="say" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.2, ease: EASE }}>{topping ? TOPPING : STEPS[step]}</motion.p>
      </AnimatePresence>
      <div className="ticks" aria-hidden="true">{STEPS.map((s, i) => <i key={s} className={i < step ? "done" : i === step ? "now" : ""} />)}</div>
    </div>
  );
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
  const change = p.mine - Number(STAKE) / 1e7;
  return (
    <section className="paid">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: 0.25 }}>
        <p className="paid-l">Paid to you</p>
        <p className="paid-n"><CountUp value={p.mine} format={money} /><small>USDC</small></p>
        <p className={`paid-d ${change >= 0 ? "up" : "down"}`}>{signed(change)}</p>
        <div className="row4">
          <Btn className="btn4 hot xl" onClick={again}>Play again</Btn>
          {p.tx ? <BtnA className="btn4 white xl" href={txUrl(NET, p.tx)} target="_blank" rel="noreferrer">Paid on Stellar</BtnA>
            : p.tx === undefined && <Btn className="btn4 xl" disabled>Finding the payment</Btn>}
        </div>
        <Link className="link4" to={`/explorer/session/${p.sessionId}`}>Your round's ticket</Link>
      </motion.div>
    </section>
  );
}
