/** /demos/tender: a school asks for 200 chairs, three companies offer. The lowest offer wins and is paid; the other companies' are never told. A sample: the school and the companies are test wallets. */
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Door } from "../components/Door";
import { Invite } from "../components/Invite";
import { Purse } from "../components/Purse";
import { CountLink, Trail, Trust, lost } from "../components/Run";
import { Switch } from "../components/Veil";
import { Verdict } from "../components/Verdict";
import type { Outcome } from "../lib/cheat";
import type { Play } from "../lib/play";
import { CHAIRS, STAKE, askedBy, givenIn, ownOthers, priceOf, steal, theft, useTender } from "../lib/tender";
import { useNow } from "../lib/useNow";
import { AnimatePresence, Btn, BtnLink, EASE, SPRING, motion } from "../motion/kit";

const MIN = 1;
type Against = "wallets" | "friend";

/** The winner and the price: the app told every player, and for anybody else they follow from the payouts. The school's stake is less by the price, the winner's is more. */
function wonBy(p: Play): { seat: number; price: string } | null {
  const told = givenIn(p);
  if (told || !p.end || p.end.refunded) return told;
  const all = p.end.payouts.map(Number), price = STAKE - all[0]!;
  return price > 0 ? { seat: all.findIndex((x) => x > STAKE), price: String(Number(price.toFixed(7))) } : null;
}

export function TenderPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { p, found, start, join, retry, again, pay } = useTender(CHAIRS, id);
  const [ask, setAsk] = useState("6.5");
  const [against, setAgainst] = useState<Against>("wallets");
  const [lie, setLie] = useState<{ now: string } | Outcome | null>(null);
  const live = p.mine !== null || p.id !== null || p.bad !== null;
  // the address names the tender, so a link brings a friend to the same one
  useEffect(() => { if (p.id && p.id !== id) nav(`/demos/tender/${p.id}`, { replace: true }); }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // nobody offered: there is nothing to look at before the stakes go back
  const none = p.heard.some((m) => m.type === "nobody") && p.until !== null;
  useEffect(() => { if (none) pay(); }, [none, pay]);
  const guest = !!id && !live;
  const go = () => void (guest ? join(id, { price: ask }) : start(ask, against === "friend"));
  const other = () => (setLie(null), again(), nav("/demos/tender"));
  const over = p.end !== null, phase = p.state?.phase, won = wonBy(p), mine = won?.seat === p.you;
  /** signed by the server and not paid yet: now is the time to cheat */
  const waits = !over && !p.bad && p.until !== null && won !== null;
  const trying = lie !== null && "now" in lie;
  const cheat = async () => {
    setLie({ now: "Asking Stellar" });
    pay(100); // the result waits for the answer
    setLie(await steal(p, (now) => setLie({ now })));
    pay(45);
  };
  if (found && found.is !== "free" && found.is !== "over" && !live) return <Door found={found} again={other} />;
  const say = p.bad ? (p.bad.soft ? "Not connected" : "It stopped")
    : over ? (p.end!.refunded ? "Everybody got their money back" : !won ? "Nobody offered" : mine ? "You got the job" : p.you > 0 && won ? "Somebody offered less" : "Lowest offer won")
    : !live ? "A school needs 200 chairs."
    : phase === "failed" ? "It stopped"
    : lost(p) ? "No answer"
    : waits ? (mine ? "Yours is the lowest" : "Somebody offered less")
    : phase === "seats" && against === "friend" ? "Waiting for your friend"
    : p.now === "open" ? "Opening the tender"
    : p.now === "deposit" || p.now === "on" ? (p.state?.players[p.you]?.paid ? "The others are paying in" : "Paying in")
    : phase === "signed" || p.now === "settle" && p.result ? "Paying the winner"
    : phase === "drawing" ? "All offers are in" : "Sealing your offer";
  const more = waits ? theft(p)?.more : undefined;
  return (
    <main className="auc7 tend" data-live={(live && !p.bad) || undefined}>
      <div className="auc-l">
        {!live && <span className="c4">Sample</span>}
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.h1 key={say} role="status" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.36, ease: EASE }}>{say}</motion.h1>
        </AnimatePresence>
        {!live && <p>The lowest offer wins.</p>}
        {(over || waits) && won && <p className="auc-price">{won.price}<small>XLM</small></p>}
        {waits && <p><Until at={p.until!} say="Paid out" then="Paying" /></p>}
        {over && <CountLink p={p} className="link4" />}
        {lost(p) && <p>{lost(p)}</p>}
        {phase === "drawing" && !over && !p.bad && <p><Until at={p.state!.randomAt! * 1000} say="Result" then="Signing it" /></p>}
        {phase === "seats" && against === "friend" && !p.bad && <Invite />}
        {live && !over && !waits && !p.bad && <Trail p={p} />}
        {p.bad && p.bad.why !== say && <p>{p.bad.why}</p>}
      </div>

      <div className="auc-r">
        {!live ? (
          <motion.div className="slip-card auc-slip" initial={false}>
            <label htmlFor="offer">Your offer</label>
            <input id="offer" type="range" min={MIN} max={STAKE} step={0.5} value={ask} style={{ "--p": `${((Number(ask) - MIN) / (STAKE - MIN)) * 100}%` } as React.CSSProperties} onChange={(e) => setAsk(e.target.value)} />
            {!guest && <Switch id="against" label="Against" value={against} onChange={setAgainst} options={[["wallets", "Test wallets"], ["friend", "A friend"]]} />}
            <Btn className="btn4 hot xl" onClick={go}>Seal my offer</Btn>
            <div className="auc-trust"><Trust what="it" attested={guest ? found?.is === "free" && !!found.attested : undefined} /></div>
            <Purse />
          </motion.div>
        ) : waits || (over && lie && !("now" in lie)) ? (
          <motion.div className="slip-card steal" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={SPRING}>
            {lie && !("now" in lie) ? <div className={`verdict ${lie.is}`} role="status"><Verdict o={lie} refusal="Cheat attempt · Refused" means="The signed payout stays the same." /></div>
              : <><h2>{mine ? `Take ${more} XLM more?` : "Take the money anyway?"}</h2>
                <Btn className="btn4 xl" disabled={trying} onClick={() => void cheat()}>{trying ? lie.now : "Try to cheat"}</Btn></>}
            {waits && <Btn className="btn4 hot xl" disabled={trying} onClick={() => pay()}>{mine ? "Get paid" : "Pay the winner"}</Btn>}
          </motion.div>
        ) : null}
        {(p.bad || over) && (
          <>
            {over && !p.end!.refunded && won && !lie && <div className="slip-card zk signed"><header><b>The result</b><span className="c4 warn">Signed, not proven</span></header><p>Our server says who was lowest.</p></div>}
            <div className="row4"><Btn className={`btn4 xl ${p.bad ? "hot" : "white"}`} onClick={p.bad?.soft ? retry : other}>{p.bad?.soft ? "Try again" : p.bad ? "Back" : "Another one"}</Btn><BtnLink className="btn4 xl" to="/build">See the code</BtnLink></div>
          </>
        )}
      </div>

      <Offers p={p} won={over || waits ? won : null} over={over || waits} draft={live ? null : ask} />
    </main>
  );
}

/** Seconds until something comes by itself: the result, or the payout while the visitor may still look at it. */
function Until({ at, say, then }: { at: number; say: string; then: string }) {
  const left = Math.ceil((at - useNow(500)) / 1000);
  return <>{left > 0 ? `${say} in ${left} s` : then}</>;
}

/** The companies side by side: your offer is a number, the winner's too, and every other stays covered. `draft`: nobody has offered yet, and this is what yours would be. */
function Offers({ p, won, over, draft }: { p: Play; won: { seat: number; price: string } | null; over: boolean; draft: string | null }) {
  /** whoever only looks, or comes when the server has forgotten it: all there is to know is what was paid out */
  const looks = !p.state && !!p.end;
  const players = p.state?.players ?? (p.end?.payouts ?? [null, null, null, null]).map((_, seat) => ({ address: null, you: looks ? p.you > 0 && seat === p.you : seat === 1, bot: false, paid: false, done: false }));
  const ours = ownOthers(CHAIRS);
  let n = 0;
  return (
    <ul className="bids">
      {players.map((x, seat) => {
        if (seat === 0) return null;
        const name = x.you ? "You" : looks ? `Company ${seat}` : !x.address || ours.includes(x.address) ? `Wallet ${++n}` : p.you > 0 ? "Friend" : `Company ${seat}`;
        const shut = askedBy(p, seat) || over, top = won?.seat === seat, price = top ? won.price : x.you ? draft ?? priceOf(p) : null;
        return (
          <li key={seat} className={`${x.you && price ? "you" : ""} ${shut ? "shut" : ""} ${top ? "top" : ""}`} style={{ "--h": price ? Number(price) / STAKE : undefined } as React.CSSProperties}>
            <span>{name}{top && <b>Won</b>}</span>
            {price ? <strong>{price}<small>XLM</small></strong> : <><i aria-label={shut ? "A sealed offer" : "No offer yet"} />{over && <em>Never told</em>}</>}
          </li>
        );
      })}
    </ul>
  );
}
