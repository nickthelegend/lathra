/** /demos/auction: one lantern, two to four sealed bids. The highest wins and pays the second highest; whose that was, and the other bids, are never told. */
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Door } from "../components/Door";
import { Invite } from "../components/Invite";
import { Boil } from "../components/Minis";
import { Purse } from "../components/Purse";
import { CountLink, Drand, Trail, Trust, lost } from "../components/Run";
import { Switch } from "../components/Veil";
import { AnimatePresence, Btn, BtnLink, EASE, SPRING, motion } from "../motion/kit";
import { usePlay, type Play } from "../lib/play";
import type { Terms } from "../lib/lathra";
import { fromStroops, toStroops } from "@lathra/sdk";

const ITEM = "The Lathra lantern";
const STAKE = 20;
const MIN = 1;
type Against = "bots" | "friend";

/** Seat 0 sells and is a bot. Then you, then whoever bids against you. */
const TERMS = { stake: STAKE, params: { item: ITEM } };
const seats = (against: Against, me: string): Terms => ({ players: against === "bots" ? ["bot", me, "bot", "bot"] : ["bot", me, "free", "bot"], ...TERMS });

/** What the page can say about this auction, from the app's own messages. */
function read(p: Play) {
  const find = (type: string) => p.heard.find((m) => m.type === type);
  const told = find("sold") as { winner: number; price: string } | undefined;
  const sold = told ?? paid(p);
  return {
    sold,
    /** the app itself said how it ended; without it there are only the payouts, which everybody may know */
    told: !!told || !!find("unsold"),
    won: !!sold && sold.winner === p.you,
    sealed: new Set(p.heard.filter((m) => m.type === "bidder").map((m) => m.seat as number)),
    bid: (p.mine as { bid: string } | null)?.bid ?? (find("taken") as { bid?: string } | undefined)?.bid ?? null,
  };
}
/** The price moves inside the stakes: the seller, seat 0, gets it on top of the stake, and the winner that much less. */
function paid(p: Play): { winner: number; price: string } | undefined {
  if (!p.end || p.end.refunded) return;
  const [seller, ...bidders] = p.end.payouts.map(toStroops);
  const stake = [seller, ...bidders].reduce((a, b) => a + b, 0n) / BigInt(bidders.length + 1);
  const winner = bidders.findIndex((x) => x < stake) + 1;
  return winner ? { winner, price: fromStroops(seller - stake) } : undefined;
}

export function Auction() {
  const { id } = useParams();
  const nav = useNavigate();
  const { p, found, start, join, again } = usePlay("auction", TERMS, id);
  const [bid, setBid] = useState("12");
  const [against, setAgainst] = useState<Against>("bots");
  const a = read(p);
  const live = p.mine !== null || p.id !== null || p.bad !== null;
  // the address names the auction, so a link brings a friend to the same one
  useEffect(() => { if (p.id && p.id !== id) nav(`/demos/auction/${p.id}`, { replace: true }); }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const guest = !!id && !live;
  const go = () => void (guest ? join(id, { bid }) : start((me) => seats(against, me), { bid }));
  const over = p.end !== null;
  const waitsForFriend = p.state?.phase === "seats";
  const other = () => (again(), nav("/demos/auction"));
  if (found && found.is !== "free" && found.is !== "over" && !live) return <Door found={found} again={other} />;
  const say = p.bad ? (p.bad.soft ? "Not connected" : "It stopped")
    : over ? (p.end!.refunded ? "Everybody got their money back" : a.won ? "It’s yours" : a.sold ? p.you > 0 ? "Sold, not to you" : "Sold" : a.told ? "Nobody bought it" : "It’s over")
    : !live ? "One lantern. Sealed bids."
    : p.state?.phase === "failed" ? "It stopped"
    : lost(p) ? "No answer"
    : waitsForFriend ? "Waiting for your friend"
    : p.now === "open" ? "Opening the auction"
    : p.now === "deposit" ? p.state?.players[p.you]?.paid ? "The others are paying in" : "Paying in 20 XLM"
    : p.now === "send" ? "Sealing your bid"
    : p.state?.phase === "drawing" ? "All bids are in"
    : p.state?.phase === "signed" ? "Paying everybody" : "The others are bidding";
  return (
    <main className={`auc ${over && a.won ? "won" : ""}`} data-live={(live && !p.bad) || undefined}>
      <img className="auc-bg" src="/art/v5/scene-lantern.webp" width={1536} height={1024} alt="A chrome lantern with a glowing pink core, on a plinth before a curtain" />
      <div className="auc-l">
        <AnimatePresence mode="wait" initial={false}>
          <motion.h1 key={say} role="status" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.36, ease: EASE }}>{say}</motion.h1>
        </AnimatePresence>
        {!live && <p>Highest bid wins and pays the second highest.</p>}
        {over && a.sold && <><p className="auc-price">{a.sold.price}<small>XLM</small></p><p>{!a.told ? "What the winner pays." : Number(a.sold.price) > 0 ? "The second highest bid." : "Nobody else bid."}</p></>}
        {over && !p.end!.refunded && !a.sold && !a.told && <p>Everybody got the whole stake back.</p>}
        {over && <CountLink p={p} className="link4" />}
        {lost(p) && <p>{lost(p)}</p>}
        {live && !over && !p.bad && p.state?.phase === "drawing" && <p><Drand at={p.state.randomAt} /></p>}
        {live && !over && !p.bad && !waitsForFriend && <Trail p={p} />}
        {waitsForFriend && <Invite />}
        {p.bad && <p>{p.bad.why}</p>}
      </div>

      <div className="auc-r">
        {!live ? (
          <motion.div className="slip-card auc-slip" initial={false} exit={{ opacity: 0 }}>
            <label htmlFor="bid">Your bid</label>
            <p className="slip-n">{bid}<small>XLM</small></p>
            <input id="bid" type="range" min={MIN} max={STAKE} step={0.5} value={bid} style={{ "--p": `${((Number(bid) - MIN) / (STAKE - MIN)) * 100}%` } as React.CSSProperties} onChange={(e) => setBid(e.target.value)} />
            {!guest && <Switch id="against" label="Against" value={against} onChange={setAgainst} options={[["bots", "Two bots"], ["friend", "A friend"]]} />}
            <Btn className="btn4 hot xl" onClick={go}>Seal my bid</Btn>
            <div className="auc-trust"><Trust what="it" attested={guest ? found?.is === "free" && !!found.attested : undefined} /></div>
            <Purse />
          </motion.div>
        ) : (p.bad || over) && (
          <div className="row4"><Btn className="btn4 hot xl" onClick={other}>{p.bad ? "Back" : "Another one"}</Btn><BtnLink className="btn4 xl" to="/build">See the code</BtnLink></div>
        )}
      </div>

      <AnimatePresence>{live && !p.bad && (p.state || !over) && <Bids key="bids" p={p} a={a} over={over} />}</AnimatePresence>
    </main>
  );
}

/** Everybody who bids, side by side: your bid is a number, theirs stay behind the cloth for good. */
function Bids({ p, a, over }: { p: Play; a: ReturnType<typeof read>; over: boolean }) {
  const players = p.state?.players ?? [{ address: null, you: false, bot: true, paid: false, done: false }, { address: null, you: true, bot: false, paid: false, done: false }];
  const bots = players.filter((x, i) => i > 0 && x.bot).length;
  let n = 0;
  return (
    <motion.ul className="bids" initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING}>
      {players.map((x, seat) => {
        if (seat === 0) return null;
        const name = x.you ? "You" : x.bot ? (bots > 1 ? `Bot ${++n}` : "Bot") : x.address ? "Friend" : "Free seat";
        const shut = x.you ? p.sealed !== null || a.sealed.has(seat) : a.sealed.has(seat) || x.done;
        const top = over && a.sold?.winner === seat;
        return (
          <li key={seat} className={`${x.you ? "you" : ""} ${shut ? "shut" : ""} ${top ? "top" : ""}`}>
            <span>{name}{top && <b>Won</b>}</span>
            {x.you && a.bid ? <strong>{a.bid}<small>XLM</small></strong> : <><i aria-label={shut ? "A sealed bid" : "No bid yet"} />{over && shut && <em>{!a.sold || top ? "Never shown" : `${a.sold.price} or less`}</em>}</>}
            {x.you && p.sealed && <Boil hex={p.sealed.ct.slice(0, 60)} ms={900} />}
          </li>
        );
      })}
    </motion.ul>
  );
}
