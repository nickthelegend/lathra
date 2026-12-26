/** The two locks beside the secure machine: accounts that stay encrypted while the server calculates, and a result that comes with a proof. */
import { useEffect, useRef, useState } from "react";
import { Boil } from "./Minis";
import { Cell, type Say } from "./Cell";
import { AnimatePresence, Btn, BtnLink, SPRING, motion } from "../motion/kit";
import { NET, txUrl } from "../lib/net";
import { ACCOUNT } from "../lib/locks";
import { SHOWN, askEnd } from "../lib/ends";
import { KEY_MADE } from "../lib/proofKey";

const Bow = () => <svg viewBox="0 0 340 290" fill="none" aria-hidden="true"><defs><linearGradient id="bow" x1="0" x2="1"><stop offset="0" stopColor="#cfc5d5" /><stop offset=".22" stopColor="#8a7f93" /><stop offset=".5" stopColor="#3a3242" /><stop offset=".78" stopColor="#8a7f93" /><stop offset="1" stopColor="#2a2331" /></linearGradient></defs><path d="M54 290V136a116 104 0 0 1 232 0V290" stroke="url(#bow)" strokeWidth="46" /></svg>;

/** A trade goes into a real account. The numbers change on both sides, and the lock stays shut. */
export function Fhe() {
  const [n, setN] = useState<0 | 1>(0);
  const [position, cost] = [ACCOUNT.position[n], ACCOUNT.cost[n]];
  return (
    <Cell className="g-fhe" title="FHE" line="It calculates without opening your account." when="In private perps. Its key is in the same program." chip={<span className="c4">A real round, Dec 25</span>} say={n ? { word: "Still locked", good: true } : null} foot={<>
      <Btn className="btn4 hot xl" onClick={() => setN(n ? 0 : 1)}>{n ? "Before the trade" : "Add a trade"}</Btn>
      <BtnLink className="btn4 xl" to="/trade">Private perps</BtnLink>
    </>}>
      <dl className="fhe-you" aria-label="You see">
        <div><dt>Your position</dt><dd>{position[0]}<small>XLM</small></dd></div>
        <div><dt>Its cost</dt><dd>{cost[0]}<small>USDC</small></dd></div>
      </dl>
      <div className="lock5" role="img" aria-label="The same two numbers on the server: encrypted">
        <Bow />
        <div><dl><div><dt>Position</dt><dd><Boil hex={position[1]} ms={1100} /></dd></div><div><dt>Cost</dt><dd><Boil hex={cost[1]} ms={1100} /></dd></div></dl></div>
      </div>
      <p className="fhe-net">The server holds<b>{ACCOUNT.bytes.toLocaleString("en-US")}</b>bytes for each</p>
    </Cell>
  );
}

/** One cell per byte, 16 in a row. */
function Bytes16({ hex }: { hex: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = cv.current!.getContext("2d")!;
    g.clearRect(0, 0, 512, 512);
    for (let i = 0; i < hex.length / 2; i++) {
      g.fillStyle = `rgba(255,45,149,${0.14 + (parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255) * 0.86})`;
      g.fillRect((i % 16) * 32, Math.floor(i / 16) * 32, 28, 28);
    }
  }, [hex]);
  return <canvas ref={cv} width={508} height={508} aria-hidden="true" />;
}

const KEY = {
  trial: { line: "A wrong winner gets refused.", when: "In the auction." },
  A: { line: "We can’t lie.", when: "In the auction." },
  B: { line: "A wrong winner gets refused.", when: "In the auction. We made the proof’s key ourselves." },
}[KEY_MADE];
/** The seats that bid and did not win. Seat 0 sells. */
const LOST = Array.from({ length: SHOWN.players }, (_, seat) => seat).filter((seat) => seat && seat !== SHOWN.winner);
/** The proof of a real auction, and the live contract that is asked about it. */
export function Zk() {
  const [winner, setWinner] = useState(SHOWN.winner);
  const [lies, setLies] = useState(0);
  const [say, setSay] = useState<Say>(null);
  const [busy, setBusy] = useState(false);
  async function ask(who: number) {
    setWinner(who);
    setBusy(true);
    setSay({ word: "Asking Stellar" });
    const { is } = await askEnd(SHOWN.session, { ...SHOWN, winner: who });
    setSay(is === "accepted" ? { word: "True", why: "The contract pays on it.", good: true } : is === "refused" ? { word: "Refused", why: "The proof says no.", good: false } : { word: "No answer", good: false });
    setBusy(false);
  }
  const lie = winner !== SHOWN.winner;
  return (
    <Cell className="g-zk" title="Zero knowledge" line={KEY.line} when={KEY.when} say={say} chip={KEY_MADE === "trial" ? <span className="c4 warn">Trial key</span> : <a className="c4" href={txUrl(NET, SHOWN.tx)} target="_blank" rel="noreferrer">A real payout</a>} foot={<Btn className="btn4 hot xl" disabled={busy} onClick={() => (lie ? void ask(SHOWN.winner) : (setLies(lies + 1), void ask(LOST[lies % LOST.length])))}>{lie ? "The real winner" : "Name another winner"}</Btn>}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.p key={winner} className={`zk-who ${lie ? "wrong" : ""}`} initial={{ opacity: 0, y: -16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING}>Bidder {winner} won<span>{SHOWN.price} XLM</span></motion.p>
      </AnimatePresence>
      <div className="zk-proof"><Bytes16 hex={SHOWN.proof} /><p><b>{SHOWN.proof.length / 2}</b>bytes of proof.<br />No bid in it.</p></div>
    </Cell>
  );
}
