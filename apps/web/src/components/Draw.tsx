/** A number that drand hasn't made yet when it is asked for, checked by a contract on Stellar; then the same one with one bit of its round changed. */
import { useState } from "react";
import { LathraError, fetchRound, roundAt, roundTime, type DrandRound } from "@lathra/sdk";
import { silent, type Say } from "./Cell";
import { AnimatePresence, Btn, TapLink, motion } from "../motion/kit";
import { readBeacon } from "../lib/net";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const no = (round: number) => `drand no. ${round.toLocaleString("en-US")}`;

/** drand makes a number every three seconds. This waits for one that is still two away. */
async function coming(tell: (round: number) => void): Promise<DrandRound> {
  const here = roundAt(Math.floor(Date.now() / 1000)), there = (await fetchRound("latest")).round;
  const right = Math.abs(here - there) < 4; // this computer's clock
  const round = (right ? here : there) + 2;
  tell(round);
  await wait(right ? Math.max(0, roundTime(round) * 1000 - Date.now()) + 300 : 3_000);
  for (let tries = 0; ; tries++) {
    try {
      return await fetchRound(round);
    } catch (e) {
      if (tries === 5) throw e;
      await wait(700);
    }
  }
}

export function useDraw() {
  const [round, setRound] = useState<DrandRound | null>(null);
  const [say, setSay] = useState<Say>(null);
  const [busy, setBusy] = useState(false);
  async function check(r: DrandRound) {
    setSay({ word: "Asking Stellar" });
    try {
      await (await readBeacon()).verifyRound(r);
      setRound(r);
      setSay({ word: "Checked", good: true });
    } catch (e) {
      setSay(e instanceof LathraError && e.code === "InvalidSignature" ? { word: "Refused", why: "One bit was wrong.", good: false } : silent(e));
    }
  }
  async function draw() {
    setBusy(true);
    setRound(null);
    setSay({ word: "Not drawn yet" });
    const r = await coming((n) => setSay({ word: "Not drawn yet", why: no(n) })).catch(() => null);
    if (r) await check(r);
    else setSay({ word: "No answer", why: "drand did not answer.", good: false });
    setBusy(false);
  }
  async function cheat() {
    setBusy(true);
    await check({ ...round!, round: round!.round ^ 1 });
    setBusy(false);
  }
  return { round, say, busy, draw, cheat };
}

export function Draw({ round, say, busy, cheat }: ReturnType<typeof useDraw>) {
  const roll = round ? Number(BigInt(`0x${round.randomness}`) % 100n) + 1 : null;
  return (
    <div className="num5-stage">
      <div className="h5-side src">
        <h3>You write</h3>
        <pre className="snip">
          <code><span className="k">const</span> round = <span className="f">futureRound</span>(30);</code>
          <code><span className="k">const</span> {"{ result: id }"} = <span className="k">await</span></code>
          <code>{"  "}beacon.<span className="f">commit</span>(me, round, tag);</code>
          <code className="gap"><i>{"// 30 seconds later"}</i></code>
          <code><span className="k">await</span> beacon.<span className="f">submit</span>(Number(round));</code>
          <code><span className="k">await</span> beacon.<span className="f">reveal</span>(id);</code>
        </pre>
      </div>
      <div className={`ball5 ${busy ? "busy" : ""}`}>
        <img src="/art/v4/feat-beacon.webp" width={1000} height={1239} alt="A glass ball with points of pink light" />
        <AnimatePresence mode="popLayout">{roll !== null && <motion.b key={round!.round} className="roll" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 300, damping: 22 }}>{roll}</motion.b>}</AnimatePresence>
      </div>
      <div className="h5-side net">
        <h3>Stellar checks it</h3>
        <div className={`said5 ${say?.good === true ? "ok" : say?.good === false ? "no" : ""}`}>
          <div role="status">
            <b>{say?.word ?? "Nobody can pick it."}</b>
            {say?.why ? <span>{say.why}</span> : round && <TapLink className="link4" to="/explorer?tab=beacon">{no(round.round)}</TapLink>}
          </div>
          {round && <Btn className="btn4" disabled={busy} onClick={() => void cheat()}>Change one bit</Btn>}
        </div>
      </div>
    </div>
  );
}
