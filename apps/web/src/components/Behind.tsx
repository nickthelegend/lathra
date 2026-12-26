/** Behind the curtain: what the server really holds while it calculates on encrypted accounts, next to what the trader sees.
    Everything here comes from the server as it happens (`WatchMsg`); a time on the screen is the time it took there. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { SealedNumber, SequencerStatus, WatchMsg, WatchStep } from "@lathra/sdk";
import { AnimatePresence, SPRING, motion } from "../motion/kit";
import { OWN_SERVER } from "../lib/net";
import type { Round } from "../lib/round";
import { clock, wait } from "../lib/format";
import { useNow } from "../lib/useNow";
import { Cipher } from "./Veil";

const STATIONS = ["Arrives", "Opens", "Calculates", "Signs", "Pays"] as const;
type Station = (typeof STATIONS)[number];

/** One picture in the panel below the numbers. */
interface Scene {
  id: number;
  station: Station;
  say: string;
  sub: string;
  /** bytes that belong to it */
  hex?: string;
  /** when the server began it, for a step that still runs */
  since?: number;
  /** how long it took there */
  ms?: number;
  /** what was opened */
  chip?: string;
  /** it stays at least this long, so it can be read */
  hold: number;
}

const ASKS: Record<WatchStep, string> = {
  margin: "Is the margin enough?",
  fill: "Adding your trade",
  funding: "Paying the funding",
  closing: "Liquidate?",
  equity: "What is it worth?",
};
const size = (n: number) => `${n.toLocaleString("en-US")} bytes`;
export const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The server's messages as pictures, one after the other. Of the other trader's steps it tells only if that is our bot. `your`: whoever
    looks is the trader; in a round that was recorded, nobody is. */
function scenes(seen: WatchMsg[], your = "your"): Scene[] {
  const Your = your[0].toUpperCase() + your.slice(1);
  const out: Scene[] = [];
  const add = (s: Omit<Scene, "id">) => out[out.push({ ...s, id: out.length }) - 1];
  /** the step that runs; an order may arrive in the middle of it */
  let last: Scene | null = null;
  for (const m of seen) {
    if (m.what === "arrived" && m.who === "you") add({ station: "Arrives", say: `${Your} order arrives sealed`, sub: size(m.bytes), hex: m.piece, hold: 2200 });
    else if (m.what === "opened" && m.of === "order" && m.who === "you") add({ station: "Opens", say: `The server opens ${your} order`, sub: "to match it", chip: `${your} order`, hold: 2200 });
    else if (m.what === "step") last = add({ station: "Calculates", say: m.step ? ASKS[m.step] : "Calculating for the bot", sub: "on the sealed account", since: m.at, hold: 700 });
    else if (m.what === "took" && last) last.ms = m.ms;
    else if (m.what === "opened" && m.yes !== undefined && last) (last.chip = m.yes ? "yes" : "no"), (last.hold = 1900);
    else if (m.what === "opened" && m.of === "account" && m.who === "you" && out.length) add({ station: "Calculates", say: `${Your} account is opened`, sub: your === "your" ? "for you alone" : "for its trader alone", chip: `${your} numbers`, hold: 2000 });
    else if (m.what === "opened" && m.of === "payout" && m.who === "you") add({ station: "Signs", say: "Both final amounts are opened", sub: "for the payout", chip: "both amounts", hold: 2000 });
    else if (m.what === "opened" && m.of === "position" && m.who === "you") add({ station: "Calculates", say: `${Your} position is opened`, sub: "a position is being closed", chip: `${your} position`, hold: 2000 });
    else if (m.what === "signed") add({ station: "Signs", say: "Signed twice", sub: `Ed25519, ${size(m.bytes)} · ML-DSA-65, ${size(m.pqBytes)}`, hex: m.pqSignature, hold: m.of === "payout" ? 2400 : 2000 });
  }
  // your own steps are done, and the match goes on: that is all there is to say
  const end = seen.at(-1);
  if (last?.ms !== undefined && end && (end.what === "took" || end.what === "opened") && !seen.some((m) => m.who === "other")) add({ station: "Calculates", say: "Calculating", sub: "the rest of the match", hold: 0 });
  return out;
}

/** Plays the pictures in order. One that is over makes room for the next, but not before it could be read. `behind`: how many may wait
    before it hurries. `done`: the last one has had its time too. */
function usePlay(list: Scene[], behind: number): { scene: Scene | null; done: boolean } {
  const [at, setAt] = useState(() => Math.max(0, list.length - 1));
  const [read, setRead] = useState(-1);
  const shown = useRef(Date.now());
  const i = Math.min(at, list.length - 1);
  // the first picture gets its time too, and so does the answer to a step, which comes when its picture has long been up
  const news = list.length ? `${i} ${list[i].chip}` : "";
  useEffect(() => {
    shown.current = Date.now();
    setRead(-1);
  }, [news]);
  useEffect(() => {
    if (at > list.length) setAt(Math.max(0, list.length - 1)); // a new line: the story starts again
    if (i < 0) return;
    // far behind: hurry
    const hold = list[i].hold / (list.length - i > behind ? 2 : 1);
    const id = setTimeout(() => (i + 1 < list.length ? setAt(i + 1) : setRead(i)), Math.max(0, shown.current + hold - Date.now()));
    return () => clearTimeout(id);
  }, [list, at, i, behind]);
  return { scene: list[i] ?? null, done: i === list.length - 1 && read === i };
}

const KEY = "lathra.behind";
const PHONE = matchMedia("(max-width: 860px)");
/** Is the view on? Only a server that has the window can show it. There it is on until somebody hides it; on a phone, where it takes the
    chart's place, the chart comes first. */
export function useBehind(status: SequencerStatus | null) {
  const [said, setSaid] = useState(() => localStorage.getItem(KEY));
  const [phone, setPhone] = useState(PHONE.matches);
  useEffect(() => {
    const look = () => setPhone(PHONE.matches);
    PHONE.addEventListener("change", look);
    return () => PHONE.removeEventListener("change", look);
  }, []);
  const set = (on: boolean) => (localStorage.setItem(KEY, on ? "on" : "off"), setSaid(on ? "on" : "off"));
  const can = !!status?.accounts?.window;
  return { can, on: can && (phone ? said === "on" : said !== "off"), phone, set };
}
export type BehindView = ReturnType<typeof useBehind>;

const NUMBERS = [["position", "Position"], ["cost", "Cost"], ["cash", "Cash"]] as const;
type Held = Record<(typeof NUMBERS)[number][0], SealedNumber>;
const held = (seen: WatchMsg[], who: "you" | "other") => (seen.filter((m) => m.what === "account" && m.who === who) as (WatchMsg & Held)[]).at(-1) ?? null;

/** Holds the last text, so the next one can be written over it. */
function Hex({ text }: { text: string }) {
  const [pair, setPair] = useState([text, text]);
  if (pair[1] !== text) setPair([pair[1], text]);
  return <Cipher from={pair[0]} to={text} ms={900} />;
}

interface BehindProps extends Pick<Round, "seen" | "calculating"> {
  /** the result is signed, and its transaction on its way or there */
  paying: false | { say: string; sub: string };
  /** the other trader is our bot, which shows its own account on the practice venue. Of a person there is nothing to show. */
  bot: boolean;
  about: number | null;
  /** it was recorded, so nobody who looks is the trader: the order it begins with */
  recorded?: string;
  close?: () => void;
}
export function Behind({ seen, calculating, paying: signed, bot, about, recorded, close }: BehindProps) {
  const list = useMemo(() => scenes(seen, recorded ? "the" : "your"), [seen, recorded]);
  const { scene, done } = usePlay(list, recorded ? 2 : 6);
  const mine = held(seen, "you"), theirs = held(seen, "other");
  // not before the last step could be read: the two signatures
  const paying = (!scene || (done && scene.station === "Signs")) && signed;
  const station: Station | null = paying ? "Pays" : scene?.station ?? null;
  return (
    <section className="bh5" aria-label="What the server holds">
      <header>
        <h2>The server {recorded ? "held" : "holds"}</h2>
        <Clock calculating={calculating} about={about} />
        {close && <button type="button" className="btn4 sm" onClick={close}>Hide</button>}
      </header>
      <ul className="bh-rows">
        {NUMBERS.map(([k, name]) => (
          <li key={k}>
            <b>{name}</b>
            <span className="bh-hex">{mine ? <><Hex text={mine[k].piece.slice(-64)} /><small>sha256 {mine[k].hash}</small></> : <i className="bar4" />}</span>
            <span className="bh-size">{mine ? <>{mine[k].bytes.toLocaleString("en-US")}<small>bytes</small></> : null}</span>
          </li>
        ))}
        {bot && (
          <li className="them">
            <b>Bot</b>
            {NUMBERS.map(([k]) => <span key={k} className="bh-hex">{theirs ? <Hex text={theirs[k].piece.slice(-22)} /> : <i className="bar4" />}</span>)}
          </li>
        )}
      </ul>
      <div className={`bh-now ${calculating ? "on" : ""}`} role="status">
        <AnimatePresence mode="popLayout" initial={false}>
          {paying ? <Panel key={paying.say} {...paying} />
            : scene ? <Panel key={scene.id} {...scene} />
            : recorded ? <Panel key="none" say={recorded} sub="is on its way" />
            : <Panel key="none" say="Send an order" sub={about ? `One match takes about ${wait(about)} here` : "and watch"} />}
        </AnimatePresence>
      </div>
      <ol className="bh-line">
        {STATIONS.map((s) => <li key={s} aria-current={s === station ? "step" : undefined}>{s}</li>)}
      </ol>
      <footer><span>{recorded ? "The" : "Your"} account stays encrypted while it calculates.</span><small>The key is on {OWN_SERVER ? "this" : "our"} server too.</small></footer>
    </section>
  );
}

function Panel({ say, sub, hex, since, ms, chip }: Partial<Scene> & { say: string; sub: string }) {
  return (
    <motion.div className="bh-scene" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={SPRING}>
      <div>
        <b>{say}</b>
        <span>{sub}{ms !== undefined ? ` · ${secs(ms)}` : since ? <> · <Running since={since} /></> : null}</span>
        {hex && <code>{hex.slice(0, 56)}</code>}
      </div>
      {chip && <motion.p className="bh-chip" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={SPRING}><small>opened</small><b className={chip.length > 3 ? "long" : ""}>{chip}</b></motion.p>}
    </motion.div>
  );
}

/** How long the step runs already. The server's own time takes its place as soon as the step is over. */
function Running({ since }: { since: number }) {
  return <>{secs(Math.max(0, useNow(100) - since))}</>;
}

/** That a match is being calculated, for how long already, and how long it takes here. */
export function Clock({ calculating, about }: { calculating: Round["calculating"]; about: number | null }) {
  const now = useNow(200);
  if (!calculating) return null;
  const ms = Math.max(0, now - calculating.since), of = calculating.about ?? about;
  return (
    <p className="bh-clock">
      <span>Calculating</span><b>{clock(ms / 1000)}</b>{of && <small>of about {wait(of)}</small>}
      {of && <i style={{ scale: `${Math.min(1, ms / of)} 1` }} />}
    </p>
  );
}
