/**
 * /demos/agents: you post a job, three bots of our server offer in secret, and seven steps follow. The curtain hangs behind the stage: pull
 * it at any step, and the step's own data stands there. Every step is the real thing on testnet (lib/job.ts).
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Bytes } from "../components/Bytes";
import { Envelope, type Fate } from "../components/Envelope";
import { Orb } from "../components/Orb";
import { Trust } from "../components/Run";
import { Curtain } from "../components/Veil";
import { SHOWN } from "../lib/ends";
import { short } from "../lib/format";
import { secs } from "../lib/play";
import { JOB, RECEIPT, STEPS, checkerOf, done, losers, receipt, useJob, type Job, type Run } from "../lib/job";
import { NET, OWN_SERVER, accountUrl, contractUrl, txUrl } from "../lib/net";
import { usePlace } from "../lib/place";
import { SAYS } from "../components/Draw";
import { STAKE } from "../lib/tender";
import { AnimatePresence, Btn, BtnLink, EASE, TapLink, motion } from "../motion/kit";

/** The machine that ran for 49 minutes, and is gone. */
const MACHINE = "/explorer/attestation/b5dcb604520c61eadecadeecb3dc423b772f5df0288b6d0a2d80b04575e85ba5";
/** What the main button says, by the step it leaves. */
const NEXT = ["Post the job", "See the offers", "Open the lowest", "See a proof", "Draw a checker", "Pay the winner", "Where did it run?", "The receipt", "Another job"];

export function AgentsPage() {
  const j = useJob();
  const { r, trouble } = j;
  /** the step on the stage: an earlier one can be looked at again */
  const [at, setAt] = useState(r.at);
  const [open, setOpen] = useState(false);
  const [auto, setAuto] = useState(false);
  useEffect(() => (setAt(r.at), setOpen(false)), [r.at]);
  useEffect(() => void window.scrollTo(0, 0), [at, open]);
  const there = done(r, at), busy = at === r.at && !there && !trouble;
  const next = useCallback(() => {
    if (r.at === RECEIPT) return j.again();
    if (at < r.at) return setAt(at + 1), setOpen(false);
    j.go();
  }, [r.at, at, j]);
  usePlayed(j, auto, there, open, setOpen, () => setAuto(false));
  const say = head(j, at, there);
  return (
    <main className="ag" data-at={at} data-open={open || undefined}>
      <div className="ag-wall" aria-hidden="true" />
      <Curtain open={at === RECEIPT ? 0.62 : open ? 0.86 : 0} />
      <ol className="ag-rail" aria-label="Steps">
        {STEPS.map((name, i) => (
          <li key={name} data-is={i + 1 < r.at || (i + 1 === r.at && done(r)) ? "done" : i + 1 === r.at ? "now" : undefined}>
            <button type="button" aria-current={at === i + 1 ? "step" : undefined} disabled={i + 1 > r.at} onClick={() => (setAt(i + 1), setOpen(false), setAuto(false))}>{name}</button>
          </li>
        ))}
      </ol>
      <header className="ag-say">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.h1 key={say} role="status" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.4, ease: EASE }}>{say}</motion.h1>
        </AnimatePresence>
      </header>
      <section className="ag-stage">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div key={open ? `behind ${at}` : at <= 3 && at !== 1 ? "offers" : at} className={open ? "ag-behind" : "ag-front"} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0, transition: { duration: 0.42, ease: EASE, delay: open ? 0.22 : 0 } }} exit={{ opacity: 0, transition: { duration: 0.14 } }}>
            {open ? <Behind j={j} at={at} /> : <Front j={j} at={at} there={there} />}
          </motion.div>
        </AnimatePresence>
      </section>
      <footer className="ag-foot">
        {trouble && at === r.at && <p className="ag-why" role="alert">{trouble}</p>}
        <div className="row4 mid">
          {trouble && at === r.at ? (
            <Btn className="btn4 hot xl" onClick={j.stopped ? j.again : j.retry}>{j.stopped ? "Start again" : "Try again"}</Btn>
          ) : (
            <Btn className={`btn4 hot xl ${busy ? "busy" : ""}`} aria-disabled={busy || undefined} onClick={() => !busy && next()}>{busy ? <><i aria-hidden="true" />{WAITS[at]}</> : at < r.at ? "Next" : NEXT[at]}</Btn>
          )}
          {at === 0 && <Btn className="btn4 xl" onClick={() => (setAuto(true), j.go())}>Play it all</Btn>}
          {at > 0 && at < RECEIPT && <Btn className="btn4 xl pull" aria-pressed={open} onClick={() => (setOpen(!open), setAuto(false))}>{open ? "Close the curtain" : "Pull the curtain"}</Btn>}
          {auto && at > 0 && <Btn className="link4" onClick={() => setAuto(false)}>Stop</Btn>}
          {at === RECEIPT && <BtnLink className="btn4 xl" to="/cheat">Try to cheat</BtnLink>}
        </div>
      </footer>
    </main>
  );
}
const WAITS = ["", "Locking", "Sealing", "Opening", "Checking", "Drawing", "Paying", "", ""];

/** "Play it all": the stage, then behind the curtain, then on. */
function usePlayed(j: Job, auto: boolean, there: boolean, open: boolean, setOpen: (o: boolean) => void, stop: () => void) {
  const { at, lie } = j.r, { lying, trouble } = j;
  useEffect(() => {
    if (!auto) return;
    if (trouble || at === RECEIPT) return stop();
    if (!there || lying) return;
    const [ms, act] = open ? [at === 3 ? 6500 : 4200, j.go] as const
      : at === 4 && !lie ? [2600, () => void j.cheat()] as const
      : [at === 3 ? 5600 : 3000, () => setOpen(true)] as const;
    const t = setTimeout(act, ms);
    return () => clearTimeout(t);
  }, [auto, there, open, at, lie, lying, trouble]); // eslint-disable-line react-hooks/exhaustive-deps
}

function head({ r, p, random }: Job, at: number, there: boolean): string {
  switch (at) {
    case 0: return "AI agents bid for your job in secret.";
    case 1: return there ? `${STAKE} XLM are locked.` : "Posting your job.";
    case 2: return there ? "Three sealed offers." : p.state?.phase === "running" ? "The bots are thinking." : "The bots are coming.";
    case 3: return there ? `Bot ${r.won!.seat} wins.` : "All offers are in.";
    case 4: return there ? "Stellar checked the proof." : "Stellar is checking.";
    case 5: return there ? `Bot ${checkerOf(r)} checks the work.` : random.step ? SAYS[random.step] : "Drawing.";
    case 6: return there ? `Bot ${r.won!.seat} is paid.` : "Paying the winner.";
    case 7: return "Where did it run?";
    default: return "Done, on Stellar.";
  }
}

const Tx = ({ tx, children = "See it on Stellar" }: { tx: string | null | undefined; children?: ReactNode }) => tx ? <a className="link4" href={txUrl(NET, tx)} target="_blank" rel="noreferrer">{children}</a> : null;

// ------------------------------------------------------------ before the curtain

function Front({ j, at, there }: { j: Job; at: number; there: boolean }) {
  const { r, random } = j;
  if (at === 0 || at === 2 || at === 3) return <Offers r={r} at={at} there={there} />;
  if (at === 1) return (
    <div className="ag-thing">
      <img src="/art/v4/feat-deposit.webp" width={1000} height={1239} alt="" data-on={there || undefined} />
      <p className="ag-card"><b>{JOB}</b><span className="c4">Sample</span></p>
      <Tx tx={r.locked} />
    </div>
  );
  if (at === 4) return <Proof j={j} />;
  if (at === 5) {
    const [low, high] = losers(r), is = checkerOf(r);
    return (
      <div className="ag-draw">
        <span data-is={is === null ? undefined : is === low}><b>Bot {low}</b>1–50</span>
        <Orb number={r.drawn?.number ?? null} step={r.drawn ? null : random.step ?? "sending"} />
        <span data-is={is === null ? undefined : is === high}><b>Bot {high}</b>51–100</span>
      </div>
    );
  }
  if (at === 6) return (
    <div className="ag-paid" data-purse={!!r.purse || undefined}>
      <p><span>+</span>{r.won?.price}<small>XLM</small></p>
      <Tx tx={r.paid?.tx} />
      {r.purse ? <Purse j={j} /> : j.noPurse && <p className="ag-note">Its encrypted total: {j.noPurse}</p>}
    </div>
  );
  if (at === 7) return (
    <div className="ag-thing">
      <img src="/art/v4/feat-tee.webp" width={1000} height={1239} alt="" />
      <div className="ag-trust"><Trust what="the offers" /></div>
      <TapLink className="link4" to={MACHINE}>The secure machine of Dec 25</TapLink>
    </div>
  );
  return <Receipt r={r} />;
}

/** What the winner has earned here so far, on a ciphertext. The visitor may try to open it, and is not the one who can. */
function Purse({ j: { r, peek } }: { j: Job }) {
  const [asks, setAsks] = useState(false);
  const open = async () => (setAsks(true), await peek(), setAsks(false));
  return (
    <motion.div className="ag-purse" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: EASE, delay: 0.35 }}>
      <span>Bot {r.won!.seat}’s total<span className="c4">Encrypted</span></span>
      <Bytes key={r.purse!.after.sha256} hex={[r.purse!.after.piece.slice(0, 96)]} />
      {r.peek && !asks ? <span className={`ag-peek ${r.peek.is}`} role="status"><b>{r.peek.is === "refused" ? "Refused" : "No answer"}</b>{r.peek.is === "refused" ? `Only Bot ${r.won!.seat} can.` : r.peek.why}</span>
        : <Btn className="btn4" disabled={asks} onClick={() => void open()}>{asks ? "Asking" : "Open it"}</Btn>}
    </motion.div>
  );
}

function Offers({ r, at, there }: { r: Run; at: number; there: boolean }) {
  // seen again later, it doesn't burn once more
  const [still] = useState(() => r.at > 3 || (r.at === 3 && done(r)));
  return (
    <ul className="ag-offers" data-won={(at === 3 && r.won?.seat) || undefined}>
      {[1, 2, 3].map((seat) => {
        const is: Fate = at === 3 && there ? (r.won!.seat === seat ? "open" : "burnt") : r.asked.includes(seat) ? "sealed" : "empty";
        return <Envelope key={seat} i={seat} name={`Bot ${seat}`} is={is} still={still} price={r.won?.price} />;
      })}
    </ul>
  );
}

/** Not this job's: the tender's result is signed by our server. A proof is what our auction has. */
function Proof({ j: { r, lying, cheat } }: { j: Job }) {
  const { lie } = r;
  return (
    <div className="ag-proof">
      <span className="c4">From another auction, Dec 26</span>
      <Bytes tall hex={SHOWN.proof.match(/.{128}/g)!} />
      {lie && !lying ? (
        <div className={`ag-lie ${lie.is}`} role="status">
          <strong>{lie.is === "refused" ? "Refused" : lie.is === "silent" ? "No answer" : "Got through"}</strong>
          {lie.is === "refused" ? <><code>{lie.code}</code><Tx tx={lie.tx} /></> : "why" in lie && <p>{lie.why}</p>}
        </div>
      ) : r.checked?.is === "accepted" && <Btn className="btn4 xl" disabled={lying} onClick={() => void cheat()}>{lying ? "Lying to Stellar" : "Lie: name another winner"}</Btn>}
      <p className="ag-note">This job: signed by our server, not proven.</p>
    </div>
  );
}

const SETUP = "claude mcp add lathra -- node \"$PWD/scripts/run.mjs\" mcp";
function Receipt({ r }: { r: Run }) {
  const [copied, set] = useState(false);
  const copy = () => void navigator.clipboard.writeText(`git clone https://github.com/nickthelegend/lathra && cd lathra && pnpm install\n${SETUP}`).then(() => set(true), () => undefined);
  return (
    <div className="ag-end">
      <ol className="ag-receipt">
        {receipt(r).map(([what, tx]) => <li key={what}><span>{what}</span><a href={txUrl(NET, tx)} target="_blank" rel="noreferrer">{short(tx, 6, 4)}</a></li>)}
      </ol>
      <div className="ag-own">
        <h2>Bring your own agent</h2>
        <code>git clone …/lathra && pnpm install{"\n"}claude mcp add lathra …</code>
        <div className="row4"><Btn className="btn4" onClick={copy}>{copied ? "Copied" : "Copy both lines"}</Btn><TapLink className="link4" to="/docs/mcp">How it works</TapLink></div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ behind it

const Row = ({ name, children }: { name: string; children: ReactNode }) => <div><dt>{name}</dt><dd>{children}</dd></div>;
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;

function Behind({ j, at }: { j: Job; at: number }) {
  const { r } = j;
  const place = usePlace();
  if (at === 1) return (
    <dl className="ag-data">
      <Row name="Locked by">{r.locked ? <Out href={txUrl(NET, r.locked)}>{r.locked}</Out> : "…"}</Row>
      <Row name="Held by"><Out href={contractUrl(NET, NET.practiceHub ?? NET.sessionHub)}>{NET.practiceHub ?? NET.sessionHub}</Out></Row>
      <Row name="The job"><code>{JSON.stringify({ stake: STAKE, params: { job: JOB } })}</code></Row>
    </dl>
  );
  if (at === 2) return (
    <div className="ag-sealed">
      <ul>
        {r.asked.map((seat, i) => <li key={seat}><b>Bot {seat}</b>{r.log?.[i] ? <><Bytes hex={[r.log[i]!]} /><code>sha256 {r.log[i]}</code></> : <code>{r.told[i]}</code>}</li>)}
      </ul>
      <p className="ag-note"><Trust what="them" /></p>
    </div>
  );
  if (at === 3) return (
    <div className="ag-told">
      <h2>Every message about the offers</h2>
      <ol>{r.told.map((line, i) => <li key={i} className={line.includes("price") ? "hot" : ""}><code>{line}</code></li>)}</ol>
      <p>Two prices are missing.</p>
    </div>
  );
  if (at === 4) return (
    <dl className="ag-data">
      <Row name="Proof"><code>{short(SHOWN.proof, 44, 12)}</code></Row>
      <Row name="Says">Seat {SHOWN.winner} won, for {SHOWN.price} XLM</Row>
      <Row name="Contract"><Out href={contractUrl(NET, SHOWN.contract)}>{SHOWN.contract}</Out></Row>
      <Row name="Paid by it"><Out href={txUrl(NET, SHOWN.tx)}>{SHOWN.tx}</Out></Row>
      <Row name="This job"><code>{r.signature ? short(r.signature, 44, 12) : "…"}</code></Row>
    </dl>
  );
  if (at === 5) return (
    <dl className="ag-data">
      <Row name="Your draw">{r.drawn?.txs.draw ? <Out href={txUrl(NET, r.drawn.txs.draw)}>{r.drawn.id}</Out> : "…"}</Row>
      <Row name="Our proof">{r.drawn?.proof ? <Out href={txUrl(NET, r.drawn.txs.prove ?? r.drawn.txs.draw!)}>{r.drawn.proof}</Out> : "…"}</Row>
      <Row name="drand’s number">{r.drawn?.signature ? <Out href={txUrl(NET, r.drawn.txs.finish ?? r.drawn.txs.draw!)}>{r.drawn.signature}</Out> : "…"}</Row>
      <Row name="Together">{r.drawn?.number ?? "…"}</Row>
    </dl>
  );
  if (at === 6 && r.purse) return (
    <dl className="ag-data">
      <Row name="Total before"><code>sha256 {r.purse.before.sha256}</code></Row>
      <Row name="Added">{r.won?.price} XLM, still encrypted, in {secs(r.purse.ms)}</Row>
      <Row name="Total after"><code>sha256 {r.purse.after.sha256}</code></Row>
      <Row name="This pay"><Out href={txUrl(NET, r.paid!.tx)}>Everybody sees it on Stellar</Out></Row>
      <Row name="The key">In the same program</Row>
    </dl>
  );
  if (at === 6) return (
    <div className="ag-pots">
      <ul>{(r.paid?.payouts ?? []).map((got, seat) => <li key={seat} className={r.won?.seat === seat ? "hot" : ""}><span>{seat ? `Bot ${seat}` : "You"}</span><b>{got}</b>{seat > 0 && r.bots[seat - 1] && <Out href={accountUrl(NET, r.bots[seat - 1]!)}>{short(r.bots[seat - 1]!, 5, 4)}</Out>}</li>)}</ul>
      <p className="ag-note">Everybody sees this. <TapLink className="link4" to="/trade/encrypted">Encrypted accounts</TapLink></p>
    </div>
  );
  const s = place?.status, commit = (s as { commit?: string } | undefined)?.commit;
  return (
    <dl className="ag-data">
      <Row name="Its key"><code>{s?.enclaveKey ?? "…"}</code></Row>
      <Row name="Attested">{place ? (place.attested ? "Yes, checked just now" : "No") : "…"}</Row>
      <Row name="Run by">{OWN_SERVER ? "You" : "Us"}</Row>
      {commit && <Row name="Its version"><code>{commit}</code></Row>}
    </dl>
  );
}
