/** /demos/auction: one lantern, two to four sealed bids, one column each. Yours is as high as your bid, the others stay covered. The highest wins and pays the second highest; the other bids are never told. Its contract pays only on a proof. */
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Door } from "../components/Door";
import { Invite } from "../components/Invite";
import { Purse } from "../components/Purse";
import { Clock, Commitment, CountLink, Trust, lost } from "../components/Run";
import { ProofPanel } from "../components/ProofPanel";
import { Switch } from "../components/Veil";
import { AnimatePresence, Btn, BtnLink, EASE, motion } from "../motion/kit";
import { usePlay, type Play } from "../lib/play";
import type { Terms } from "../lib/lathra";
import { losingBid } from "../lib/names";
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
  const proven = p.end?.proven;
  const sold = proven ? (proven.winner ? proven : undefined) : (told ?? paid(p));
  return {
    sold,
    /** the app itself said how it ended; without it there are only the payouts, which everybody may know */
    told: !!told || !!proven || !!find("unsold"),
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
  const { p, found, start, join, retry, again } = usePlay("auction", TERMS, id);
  const [bid, setBid] = useState("12");
  const [against, setAgainst] = useState<Against>("bots");
  const a = read(p);
  const live = p.mine !== null || p.id !== null || p.bad !== null;
  // the address names the auction, so a link brings a friend to the same one
  useEffect(() => { if (p.id && p.id !== id) nav(`/demos/auction/${p.id}`, { replace: true }); }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const guest = !!id && !live;
  const go = () => void (guest ? join(id, { bid }) : start((me) => seats(against, me), { bid }));
  const over = p.end !== null;
  const phase = p.state?.phase;
  // the server makes the proof, and Stellar's contract says yes to it
  const proving = !p.lied && (phase === "drawing" || (phase === "signed" && !p.proof));
  const waitsForFriend = phase === "seats";
  const other = () => (again(), nav("/demos/auction"));
  if (found && found.is !== "free" && found.is !== "over" && !live) return <Door found={found} again={other} />;
  const say = p.bad ? (p.bad.soft ? "Not connected" : "It stopped")
    : over ? (p.end!.refunded ? "Everybody got their money back" : a.won ? "It’s yours" : a.sold ? p.you > 0 ? "Sold, not to you" : "Sold" : a.told ? "Nobody bought it" : "It’s over")
    : !live ? "One lantern. Sealed bids."
    : phase === "failed" || p.lied ? "It stopped"
    : lost(p) ? "No answer"
    : waitsForFriend ? "Waiting for your friend"
    : p.now === "open" ? "Opening the auction"
    : p.now === "deposit" ? p.state?.players[p.you]?.paid ? "The others are paying in" : "Paying in 20 XLM"
    : proving ? "Proving"
    : phase === "signed" ? "Paying everybody" : "All bids are in";
  return (
    <main className={`auc7 ${over && a.won ? "won" : ""}`} data-live={(live && !p.bad) || undefined}>
      <div className="auc-l">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.h1 key={say} role="status" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.36, ease: EASE }}>{say}</motion.h1>
        </AnimatePresence>
        {!live && <p>Pays the second highest bid.</p>}
        {over && a.sold && <><p className="auc-price">{a.sold.price}<small>XLM</small></p><p>{!a.told ? "What the winner pays." : Number(a.sold.price) > 0 ? "The second highest bid." : "Nobody else bid."}</p></>}
        {over && !p.end!.refunded && !a.sold && !a.told && <p>Everybody got the whole stake back.</p>}
        {over && !p.end!.proven && <CountLink p={p} className="link4" />}
        {lost(p) && <p>{lost(p)}</p>}
        {live && !over && !p.bad && proving && <p><Clock /></p>}
        {live && !over && !p.bad && !waitsForFriend && <Commitment p={p} />}
        {waitsForFriend && <Invite />}
        {p.bad && p.bad.why !== say && <p>{p.bad.why}</p>}
      </div>

      <div className="auc-r">
        {!live ? (
          <motion.div className="slip-card auc-slip" initial={false} exit={{ opacity: 0 }}>
            <dl className="lot7"><div><dt>Each pays in</dt><dd>{STAKE} XLM</dd></div><div><dt>Result</dt><dd>Zero-knowledge proof</dd></div></dl>
            <label htmlFor="bid">Your bid</label>
            <input id="bid" type="range" min={MIN} max={STAKE} step={0.5} value={bid} style={{ "--p": `${((Number(bid) - MIN) / (STAKE - MIN)) * 100}%` } as React.CSSProperties} onChange={(e) => setBid(e.target.value)} />
            {!guest && <Switch id="against" label="Against" value={against} onChange={setAgainst} options={[["bots", "Two bots"], ["friend", "A friend"]]} />}
            <Btn className="btn4 hot xl" onClick={go}>Seal my bid</Btn>
            <div className="auc-trust"><Trust what="it" attested={guest ? found?.is === "free" && !!found.attested : undefined} /></div>
            <Purse />
          </motion.div>
        ) : (p.bad || over) && <>
          {p.end?.proven && p.id && <ProofPanel id={p.id} proven={p.end.proven} txHash={p.end.txHash} stake={String(STAKE)} names={namesIn(p)} />}
          <div className="row4"><Btn className={`btn4 xl ${p.bad ? "hot" : "white"}`} onClick={p.bad?.soft ? retry : other}>{p.bad?.soft ? "Try again" : p.bad ? "Back" : "Another one"}</Btn><BtnLink className="btn4 xl" to="/build">See the code</BtnLink></div>
        </>}
      </div>

      <Bids p={p} a={a} over={over} draft={live ? null : { bid, names: ["", "You", guest ? "Somebody" : against === "friend" ? "Friend" : "Bot 1", against === "friend" || guest ? "Bot" : "Bot 2"] }} />
    </main>
  );
}

/** Who sits where. After a week, or for somebody who only looks, there are only seats. */
function namesIn(p: Play): string[] {
  const players = p.state?.players ?? p.end!.payouts.map((_, seat) => ({ you: seat === p.you, bot: false, address: null }));
  const bots = players.filter((x, seat) => seat > 0 && x.bot).length;
  let n = 0;
  return players.map((x, seat) => (seat === 0 ? "The seller" : x.you ? "You" : x.bot ? (bots > 1 ? `Bot ${++n}` : "Bot") : x.address ? "Friend" : p.state ? "Free seat" : `Bidder ${seat}`));
}

/** Everybody who bids, side by side: your bid is a number, theirs stay covered for good. `draft`: nobody has bid yet, and this is what yours would be. */
function Bids({ p, a, over, draft }: { p: Play; a: ReturnType<typeof read>; over: boolean; draft: { bid: string; names: string[] } | null }) {
  const players = p.state?.players ?? (p.end ? p.end.payouts.map((_, seat) => ({ address: null, you: p.you > 0 && seat === p.you, bot: false, paid: true, done: true }))
    : (draft?.names ?? ["", "You", "", ""]).map((_, seat) => ({ address: null, you: seat === 1, bot: seat !== 1, paid: false, done: false })));
  const names = p.state || p.end ? namesIn(p) : draft?.names ?? ["", "You", "", ""];
  const bid = draft?.bid ?? a.bid;
  const losing = (x: { paid: boolean }, seat: number) => seat > 0 && seat !== a.sold?.winner && (x.paid || a.sealed.has(seat));
  const mine = players.some((x, seat) => x.you && losing(x, seat)) ? a.bid : null;
  return (
    <ul className="bids">
      {players.map((x, seat) => {
        if (seat === 0) return null;
        const shut = x.paid || a.sealed.has(seat); // the commitment is on Stellar with the stake
        const top = over && a.sold?.winner === seat;
        return (
          <li key={seat} className={`${x.you && bid ? "you" : ""} ${shut ? "shut" : ""} ${top ? "top" : ""}`} style={{ "--h": x.you && bid ? Number(bid) / STAKE : undefined } as React.CSSProperties}>
            <span>{names[seat]}{top && <b>Won</b>}</span>
            {x.you && bid ? <strong>{bid}<small>XLM</small></strong> : <><i aria-label={shut ? "A sealed bid" : "No bid yet"} />{over && shut && <em>{!a.sold || top ? "Never shown" : losingBid(a.sold.price, players.filter(losing).length, mine)}</em>}</>}
          </li>
        );
      })}
    </ul>
  );
}
