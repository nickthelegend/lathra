import { SOURCE } from "../components/Chrome";
import { plain } from "../lib/plain";
/**
 * /build: your page's five calls, your app's three functions and the place to hand it in on the left, the same calls running for real on
 * the right, and under them who got to see what.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Code, Live, foreignRows, tenderRows } from "../components/Run";
import { Copy } from "../components/Copy";
import { Asking } from "../components/Tender";
import { Switch } from "../components/Veil";
import { Btn, BtnLink, Reveal, TapLink } from "../motion/kit";
import { NET, txUrl } from "../lib/net";
import type { Play } from "../lib/play";
import { STAKE, givenIn, priceOf, useTender } from "../lib/tender";
import { short } from "../lib/format";
import { DEPLOY, PAGE_INSTALL, RULES, RULES_INSTALL, roundOf } from "../lib/guide";
import { TENDER, forget, handIn, keptApp, type Hosted } from "../lib/hosted";

/** The five calls as text, for an app of somebody's own. */
const callsOf = (app: string) => `import { connect } from "@lathra/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const lathra = await connect(Keypair.random());

const s = await lathra.open("${app}", { players: [lathra.address, "free"], stake: 10 });
s.on("message", (m) => console.log(m));
await s.deposit();
await s.send({ /* what your app takes */ });
const { payouts, txHash } = await s.settle();
`;

/** One place for the file. What came of it is the address, in the lines that open it. */
function Drop({ onApp }: { onApp: (app: Hosted) => void }) {
  const [now, setNow] = useState<"wait" | "busy" | "over">("wait");
  const [bad, setBad] = useState<string | null>(null);
  const [retryFile, setRetryFile] = useState<File | null>(null);
  const take = (file: File | null) => {
    setRetryFile(file);
    setNow("busy");
    setBad(null);
    handIn(file).then(onApp, (e: Error) => (setBad(plain(e.message)), setNow("wait")));
  };
  return (
    <div className={`drop5 ${now}`} onDragOver={(e) => (e.preventDefault(), now === "wait" && setNow("over"))} onDragLeave={() => now === "over" && setNow("wait")} onDrop={(e) => (e.preventDefault(), now !== "busy" && e.dataTransfer.files[0] ? take(e.dataTransfer.files[0]) : setNow("wait"))}>
      <label>
        <input type="file" accept=".wasm" className="sr" disabled={now === "busy"} onChange={(e) => (e.target.files?.[0] && take(e.target.files[0]), (e.target.value = ""))} />
        <span role="status">{now === "busy" ? "One moment" : "Drop your app.wasm"}</span>
      </label>
      {bad && <p className="t-why" role="alert">{bad}</p>}
      <Btn className="btn4 hot xl" disabled={now === "busy"} onClick={() => take(bad === "Not connected" ? retryFile : null)}>{bad === "Not connected" ? "Try again" : "Try our example"}</Btn>
    </div>
  );
}

/** One real call of each, out of docs/SDK.md. */
const TOOLS = [
  ["FHE", "await fhe.add(salary, bonus)", "/fhe"],
  ["Secure machine", "await hub.checkAttestation(quote)", "/docs/sdk#check-an-attestation"],
  ["Zero-knowledge", "await auction.check(id, { winner, price, proof })", "/docs/zk"],
  ["Time lock", "await sealBid(wallet, tender, price, deposit)", "/docs/time-lock"],
  ["Random numbers", "await lathra.random({ min: 1, max: 100 })", "/docs/vrf"],
] as const;

/** An address in a command is written short. Copy takes all of it. */
const brief = (command: string) => command.replace(/https:\/\/\S+(?=\/)/, "…");

type Side = "page" | "rules" | "app";
export function Build() {
  const [app, setApp] = useState<Hosted | null>(keptApp);
  const [side, setSide] = useState<Side>(app ? "app" : "page");
  const play = useTender();
  /** Somebody's own app: this page doesn't know its messages. */
  const foreign = side === "app" && app && !app.example ? app.address : null;
  const rows = foreign ? foreignRows(foreign) : tenderRows(TENDER, priceOf(play.p) ?? "6.5");
  const install = side === "page" ? PAGE_INSTALL : side === "rules" ? RULES_INSTALL : app ? app.address : DEPLOY;
  const code = side === "rules" ? RULES : foreign ? callsOf(foreign) : side === "page" || app ? roundOf(TENDER) : null;
  return (
    <main className="build5">
      <header className="b7-top">
        <h1>One SDK</h1>
        <nav aria-label="What is in it">{TOOLS.map(([name]) => <a key={name} href="#in-it">{name}</a>)}</nav>
      </header>
      <div className="five-in">
        <div className="b5-code">
          <div className="b5-top">
            <Switch id="b5-side" label="Code" value={side} onChange={setSide} options={[["page", "Your page"], ["rules", "Your rules"], ["app", "Deploy"]]} />
            {code && <Copy text={code} label="Copy code" />}
          </div>
          {side === "rules" ? <pre className="rust" tabIndex={0} aria-label="src/lib.rs"><Rust text={RULES} /></pre> : side === "page" || app ? <Code p={foreign ? null : play.p} rows={rows} /> : <Drop onApp={setApp} />}
          <div className="b5-bar"><code>{brief(install)}</code>{side === "app" && app && <button type="button" className="copy5" onClick={() => setApp(forget())}>Another</button>}<Copy text={install} /></div>
        </div>
        {foreign ? <Live /> : <Asking {...play} net={false} />}
      </div>
      {!foreign && <Lanes p={play.p} />}
      <section className="tools7" id="in-it" aria-label="What is in the SDK">
        {TOOLS.map(([name, call, to]) => <Link key={name} to={to}><b>{name}</b><code>{call}</code><i aria-hidden="true">→</i></Link>)}
      </section>
      <section className="b5-end">
        <dl aria-label="What our public server takes">
          <div><dt>Players</dt><dd>2 to 6</dd></div>
          <div><dt>Stake, XLM or USDC</dt><dd>up to 100</dd></div>
          <div><dt>Session</dt><dd>15 min</dd></div>
        </dl>
        <div className="row4">
          <BtnLink className="btn4 hot xl" to="/docs/build">Build your own app</BtnLink>
          <TapLink className="btn4 xl" to="/docs/sdk">The SDK</TapLink>
          <a className="btn4 xl" href={SOURCE} target="_blank" rel="noreferrer">GitHub ↗</a>
        </div>
      </section>
    </main>
  );
}

const WORDS = /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*")|\b(use|const|struct|impl|for|fn|mut|let|if|else|match|return|self|Self|move|true|false)\b|\b(open|on_message|finish|main)(?=\()/g;
/** Enough colour to read Rust by: the words of the language, text, and the names of the three functions. A long line goes on below, under its own start. */
function Rust({ text }: { text: string }) {
  return <code>{text.split("\n").map((line, n) => {
    const out: React.ReactNode[] = [];
    let at = 0;
    for (const m of line.matchAll(WORDS)) {
      out.push(line.slice(at, m.index), <span key={m.index} className={m[1] ? "c" : m[2] ? "s" : m[3] ? "k" : "f"}>{m[0]}</span>);
      at = m.index + m[0].length;
    }
    return <span key={n} className="ln" style={{ "--in": line.search(/\S|$/) } as React.CSSProperties}>{out}{line.slice(at)}</span>;
  })}</code>;
}

interface Lane { call: string; you: React.ReactNode; all: React.ReactNode }
/** Two columns that fill as the calls return: what only you know, and what everybody else gets of the same moment. */
function Lanes({ p }: { p: Play }) {
  const txs = p.txs.length ? p.txs : [...(p.done.deposit?.txs ?? []), ...(p.done.settle?.txs ?? [])];
  const tx = (...what: string[]) => txs.filter((t) => what.includes(t.what)).map((t) => <a key={t.txHash} href={txUrl(NET, t.txHash)} target="_blank" rel="noreferrer">{short(t.txHash, 8, 6)}</a>);
  const rows: Lane[] = [];
  if (p.done.open) rows.push({ call: "open", you: `Session ${p.id}`, all: "Nothing on Stellar" });
  if (tx("opened", "deposit").length) rows.push({ call: "deposit", you: `${STAKE} XLM in`, all: tx("opened", "deposit") });
  if (p.sealed) rows.push({ call: "send", you: JSON.stringify(p.mine), all: "Sealed bytes of one size" });
  const given = givenIn(p);
  if (given) rows.push({ call: "on", you: JSON.stringify(given), all: "That something was said, not what" });
  if (p.end) rows.push({ call: "settle", you: `${p.end.you} XLM back`, all: tx("settled", "refunded") });
  return (
    <section className="lanes">
      <header><h2>You see</h2><h2>The network sees</h2></header>
      {rows.length === 0 ? <p>{priceOf(p) && !p.bad ? "Running" : "Seal a price above."}</p> : rows.map((r) => (
        <Reveal key={r.call} className="lane"><p><b>{r.call}</b><code>{r.you}</code></p><div>{r.all}</div></Reveal>
      ))}
    </section>
  );
}
