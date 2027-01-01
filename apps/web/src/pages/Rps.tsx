/** /demos/rps: two sealed hands, opened at once. Rock, paper, scissors are also the three waits: open, pay in, seal. */
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Door } from "../components/Door";
import { Invite } from "../components/Invite";
import { HANDS, type Hand } from "../components/Minis";
import { Purse } from "../components/Purse";
import { CountLink, Drand, HandPic, Trail, Trust, handOf, lost, shownIn } from "../components/Run";
import { Switch } from "../components/Veil";
import { AnimatePresence, Btn, BtnLink, EASE, SPRING, motion } from "../motion/kit";
import { usePlay } from "../lib/play";

const STAKE = 10;
const TERMS = { stake: STAKE };
const BEATS: Record<Hand, Hand> = { rock: "scissors", paper: "rock", scissors: "paper" };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function Rps() {
  const { id } = useParams();
  const nav = useNavigate();
  const { p, found, start, join, retry, again } = usePlay("rps", TERMS, id);
  const [against, setAgainst] = useState<"bot" | "friend">("bot");
  useEffect(() => { if (p.id && p.id !== id) nav(`/demos/rps/${p.id}`, { replace: true }); }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const hand = handOf(p), shown = shownIn(p), over = p.end !== null;
  const live = p.mine !== null || p.id !== null || p.bad !== null;
  const guest = !!id && !live;
  const other = p.state?.players[1 - p.you];
  const them = other && !other.bot ? "Your friend" : "The bot";
  const theirs = over ? shown?.hands[1 - p.you] ?? null : null;
  const pick = (h: Hand) => void (guest ? join(id, { hand: h }) : start((me) => ({ players: [me, against === "bot" ? "bot" : "free"], ...TERMS }), { hand: h }));
  const waits = p.state?.phase === "seats";
  const another = () => (again(), nav("/demos/rps"));
  /** the seat that took it all; null: nobody did. Everybody may know that, the hands only the two players */
  const winner = !p.end || p.end.refunded ? null : shown ? shown.winner : p.end.payouts[0] === p.end.payouts[1] ? null : Number(p.end.payouts[0]) > 0 ? 0 : 1;
  if (found && found.is !== "free" && found.is !== "over" && !live) return <Door found={found} again={another} />;

  const [big, small]: [string, React.ReactNode] = p.bad ? [p.bad.soft ? "Not connected" : "It stopped", p.bad.why === "Not connected" ? "" : p.bad.why]
    : !live ? ["Pick a hand", ""]
    : over ? result()
    : lost(p) ? [p.state?.phase === "failed" ? "It stopped" : "No answer", lost(p)]
    : waits ? ["Waiting", "Send your friend the link."]
    : p.now === "deposit" ? ["Paper…", p.state?.players[p.you]?.paid ? `${them} is paying in` : `Paying in ${STAKE} XLM`]
    : p.now === "send" ? ["Scissors…", "Sealing your hand"]
    : p.state?.phase === "drawing" ? ["Wait for it…", <Drand key="d" at={p.state.randomAt} />]
    : p.now === "settle" ? p.state?.phase === "signed" ? ["Shoot!", "Paying out"] : ["Scissors…", `${them} is choosing`]
    : ["Rock…", "Opening the table"];
  function result(): [string, string] {
    if (p.end!.refunded) return ["Sent back", "Every stake went back."];
    if (winner === null) return [theirs ? `Two ${theirs === "scissors" ? "scissors" : `${theirs}s`}` : "A draw", "Both stakes returned."];
    const won = winner === p.you;
    const all = `${p.end!.payouts[winner]} XLM`;
    if (p.you < 0) return ["It’s over", `The winner takes ${all}`];
    if (!shown || !hand) return won ? ["You won", `You take ${all}`] : ["You lost", `The other side takes ${all}`];
    const line = theirs ? `${cap(BEATS[hand!] === theirs ? hand! : theirs)} beats ${BEATS[hand!] === theirs ? theirs : hand!}` : `${them} never played`;
    return [line, won ? `You take ${2 * STAKE} XLM` : `${them} takes ${2 * STAKE} XLM`];
  }
  return (
    <main className={`rps7 ${over && p.you >= 0 ? (winner === p.you ? "won" : winner === null ? "" : "lost") : ""}`} data-live={live ? true : undefined}>
      <div className="rps-say" role="status">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.h1 key={big} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.3, ease: EASE }}>{big}</motion.h1>
        </AnimatePresence>
        {small && <p>{small}</p>}
      </div>
      {!live ? (
        <div className="rps-pick">{HANDS.map((h) => <button key={h} type="button" onClick={() => pick(h)}><HandPic hand={h} /><b>{cap(h)}</b></button>)}</div>
      ) : (
        <div className={`rps-duel ${p.now && !over ? "shaking" : ""}`}>
          <motion.div className="mine" initial={{ x: "-30%" }} animate={{ x: 0 }} transition={SPRING}><b>{p.you < 0 ? "Left" : "You"}</b><HandPic hand={hand ?? "veiled"} /></motion.div>
          <motion.div initial={{ x: "30%" }} animate={{ x: 0 }} transition={SPRING}><b>{p.you < 0 ? "Right" : other && !other.bot ? "Friend" : "Bot"}</b><HandPic hand={theirs ?? "veiled"} flip /></motion.div>
        </div>
      )}
      <div className="rps-foot">
        {p.bad || over ? (
          <div className="row4 mid">
            <Btn className={`btn4 xl ${p.bad ? "hot" : "white"}`} onClick={p.bad?.soft ? retry : another}>{p.bad?.soft ? "Try again" : p.bad ? "Back" : found?.is === "over" ? "Another one" : "Again"}</Btn>
            {over ? <CountLink p={p} className="btn4 xl" /> : <BtnLink className="btn4 xl" to="/build">See the code</BtnLink>}
          </div>
        ) : live ? (waits ? <Invite /> : <Trail p={p} />) : (
          <>
            {!guest && <Switch id="rps-against" label="Against" value={against} onChange={setAgainst} options={[["bot", "A bot"], ["friend", "A friend"]]} />}
            <span className="c4">10 test XLM each</span>
            <div className="rps-trust"><Trust what="it" attested={guest ? found?.is === "free" && !!found.attested : undefined} /></div>
            <Purse />
          </>
        )}
      </div>
    </main>
  );
}
