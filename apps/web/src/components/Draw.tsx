import { OFFLINE } from "../lib/plain";
/** The landing's draw: the lines a developer writes, the ball, and the three transactions as they land. The same draw goes on at /random. */
import { Orb } from "./Orb";
import { Btn, TapLink, motion } from "../motion/kit";
import { draw, dueAt, goOn, checkServer, useRandom, type Random, type Step } from "../lib/random";
import { PAGE_LINES } from "../lib/lines";
import { NET, accountUrl, txUrl } from "../lib/net";
import { short } from "../lib/format";
import { useNow } from "../lib/useNow";

/** The one button. After a draw that got stuck it asks for the same number again. */
export function Press({ r: { server, bad, drawn: d, step }, tells = false }: { r: Random; /** on a phone it says where the draw is, because the steps are below the window */ tells?: boolean }) {
  const now = useNow(tells && step ? 250 : 1000);
  const later = !!bad?.freeAt && bad.freeAt > now;
  if (bad && d.id && d.mine) return <Btn className="btn4 hot xl" disabled={later} onClick={() => void goOn()}>{bad.why === OFFLINE ? "Try again" : "Ask again"}</Btn>;
  if (!step && server && !server.ready && server.reason === OFFLINE)
    return <Btn className="btn4 hot xl" onClick={() => void checkServer()}>Try again</Btn>;
  // while it draws the button only says that it is off: whoever pressed it with a key keeps their place on the page
  const say = bad ? "Try again" : d.mine && !step && d.number !== null ? "Draw again" : "Draw 1 to 100";
  const left = step === "waiting" && d.round ? Math.ceil((dueAt(d.round) - now) / 1000) : 0;
  return (
    <Btn className={`btn4 hot xl ${step ? "gone" : ""}`} disabled={!step && (!server?.ready || later)} aria-disabled={!!step || undefined} aria-label={step ? say : undefined} onClick={() => !step && void draw()}>
      {tells && step ? <><span className="wide">{say}</span><span className="tight at"><i aria-hidden="true" />{ROW[step]}{left > 0 && <b>{left} s</b>}</span></> : say}
    </Btn>
  );
}

/** The names of the rows, as in the list beside the ball. */
const ROW: Record<Step, string> = { making: "Making your test wallet", sending: "Your draw", proving: "Our proof", waiting: "drand’s number", checking: "drand’s number" };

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

/** What was refused. */
export const Cross = () => <svg viewBox="0 0 24 24"><motion.path d="M7.5 7.5l9 9M16.5 7.5l-9 9" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.3 }} /></svg>;
export const Tick = () => <svg viewBox="0 0 24 24"><motion.path d="M6 12.5l4 4 8-9" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.3 }} /></svg>;

/** Where a draw is, for whoever only hears the page, and as the headline of /random. */
export const SAYS: Record<Step, string> = {
  making: "Making your test wallet.",
  sending: "We can’t hide a number we don’t like.",
  proving: "We can’t hide a number we don’t like.",
  waiting: "We don’t know it either.",
  checking: "Checking both signatures.",
};
/** The first step of whoever has no wallet yet, and nobody else's. */
export const Wallet = ({ step }: { step: Step | null }) => <>{step === "making" ? "Making your test wallet" : "Your test wallet"}</>;

/** The last line is too long for this card. */
const NARROW = PAGE_LINES.replace("} = await ", "} =\n  await ").replace("({ min", "({\n    min").split("\n");

function Foot({ r: { drawn: d, step } }: { r: Random }) {
  const now = useNow(250);
  const left = d.round ? Math.ceil((dueAt(d.round) - now) / 1000) : 0;
  if (step) return <p className="s5-foot">{step === "waiting" && left > 0 && <b>{left} s</b>}</p>;
  if (d.number === null) return <p className="s5-foot" />;
  const [say, said] = d.ms ? [`${(d.ms / 1000).toFixed(1)} s`, "It took"] : d.mine ? ["See it", ""] : ["Drawn Dec 25", ""];
  return <TapLink className="s5-foot" to="/random" aria-label={`${said} ${say}. See the draw`.trim()}><b>{say}</b></TapLink>;
}

export function Draw() {
  const r = useRandom();
  const { drawn: d, step } = r;
  const rows = [
    ...(d.wallet ? [{ name: <Wallet step={step} />, of: step === "making" ? null : d.wallet, href: accountUrl(NET, d.wallet), says: "The account", done: step !== "making", now: step === "making" }] : []),
    ...([
      [d.mine ? "Your draw" : "The draw", d.txs.draw, !!d.id && step !== "sending", step === "sending"],
      ["Our proof", d.txs.prove, !!d.proof, step === "proving"],
      ["drand’s number", d.txs.finish, !!d.drand, step === "waiting" || step === "checking"],
    ] as const).map(([name, tx, done, now]) => ({ name, of: tx, href: tx && txUrl(NET, tx), says: `${name}: the transaction`, done, now })),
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
          <p className="sr" role="status">{step ? SAYS[step] : d.mine && d.checked ? `${d.number}. Checked on Stellar.` : ""}</p>
          <ol className={`s5 ${d.wallet ? "four" : ""}`}>
            {rows.map((x) => (
              <li key={x.says} className={x.done ? "done" : x.now ? "now" : ""}>
                <i aria-hidden="true">{x.done && <Tick />}</i><span>{x.name}</span>
                {x.of && <a href={x.href!} target="_blank" rel="noreferrer" aria-label={x.says}>{short(x.of, 6, 4)}</a>}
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
