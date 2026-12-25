/** The landing's draw: the lines a developer writes, the ball, and the three transactions as they land. The same draw goes on at /random. */
import { Orb } from "./Orb";
import { Btn, TapLink, motion } from "../motion/kit";
import { draw, dueAt, goOn, ready, useRandom, type Random } from "../lib/random";
import { PAGE_LINES } from "../lib/lines";
import { NET, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { useNow } from "../lib/useNow";

/** The one button. After a draw that got stuck it asks for the same number again. */
export function Press({ r: { server, bad, drawn: d, step } }: { r: Random }) {
  const now = useNow();
  const later = !!bad?.freeAt && bad.freeAt > now;
  if (bad && d.id && d.mine) return <Btn className="btn4 hot xl" disabled={later} onClick={() => void goOn()}>Ask again</Btn>;
  return <Btn className="btn4 hot xl" disabled={!server?.ready || later || !!step} onFocus={() => void ready()} onClick={() => void draw()}>{d.mine && !step && d.number !== null ? "Draw again" : "Draw 1 to 100"}</Btn>;
}

/** Why there is no number, in the server's own words, and when it goes on. */
export function Why({ r: { server, bad, step } }: { r: Random }) {
  const now = useNow();
  if (step) return null;
  const said = bad ?? (server && !server.ready ? { why: server.reason ?? "This server draws no numbers.", freeAt: server.freeAt } : null);
  if (!said) return null;
  const left = said.freeAt ? Math.ceil((said.freeAt - now) / 1000) : 0;
  return <p className="rn-why" role="status"><span>{said.why}</span>{left > 0 && <b>{left > 90 ? `${Math.ceil(left / 60)} min` : `${left} s`}</b>}</p>;
}

const WORDS = /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*")|\b(import|from|const|let|await)\b|\b(connect|random|draw|number)(?=\()/g;
/** Enough colour to read the lines by. */
export function Painted({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(WORDS)) {
    out.push(text.slice(at, m.index), <span key={m.index} className={m[1] ? "c" : m[2] ? "s" : m[3] ? "k" : "f"}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  return <>{out}{text.slice(at)}</>;
}

export const Tick = () => <svg viewBox="0 0 24 24"><motion.path d="M6 12.5l4 4 8-9" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.3 }} /></svg>;

/** The last line is too long for this card. */
const NARROW = PAGE_LINES.replace("} = await ", "} =\n  await ").replace("({ min", "({\n    min").split("\n");

function Foot({ r: { drawn: d, step } }: { r: Random }) {
  const now = useNow(250);
  const left = d.round ? Math.ceil((dueAt(d.round) - now) / 1000) : 0;
  if (step) return <p className="s5-foot"><b>{step === "waiting" && left > 0 ? `${left} s` : <i aria-hidden="true" />}</b></p>;
  const [say, said] = d.ms ? [`${(d.ms / 1000).toFixed(1)} s`, "It took"] : d.mine ? ["See it", ""] : ["Dec 25", "Drawn on"];
  return <TapLink className="s5-foot" to="/random" aria-label={`${said} ${say}. See the draw`.trim()}><b>{say}</b></TapLink>;
}

export function Draw() {
  const r = useRandom();
  const { drawn: d, step } = r;
  const rows = [
    { name: d.mine ? "Your draw" : "The draw", tx: d.txs.draw, done: !!d.id && step !== "sending", now: step === "sending" },
    { name: "Our proof", tx: d.txs.prove, done: !!d.proof, now: step === "proving" },
    { name: "drand’s number", tx: d.txs.finish, done: !!d.drand, now: step === "waiting" || step === "checking" },
  ];
  return (
    <>
      <div className="num5-stage">
        <div className="h5-side src">
          <h3>You write</h3>
          <pre className="snip">{NARROW.map((line, i) => <code key={i} className={step && i >= NARROW.length - 3 ? "lit" : ""}><Painted text={line || " "} /></code>)}</pre>
        </div>
        <Orb number={d.number} step={step} />
        <div className="h5-side net">
          <h3>Stellar checks it</h3>
          <ol className="s5">
            {rows.map((x) => (
              <li key={x.name} className={x.done ? "done" : x.now ? "now" : ""}>
                <i aria-hidden="true">{x.done && <Tick />}</i><span>{x.name}</span>
                {x.tx && <a href={txUrl(NET, x.tx)} target="_blank" rel="noreferrer" aria-label={`${x.name}: the transaction`}>{short(x.tx, 6, 4)}</a>}
              </li>
            ))}
          </ol>
          <Foot r={r} />
        </div>
      </div>
      <Why r={r} />
    </>
  );
}
