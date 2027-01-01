/** What every draw on this site shares: its one button, what went wrong, and the words for each step. */
import { OFFLINE } from "../lib/plain";
import { Btn, motion } from "../motion/kit";
import { draw, dueAt, goOn, checkServer, type Random, type Step } from "../lib/random";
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
