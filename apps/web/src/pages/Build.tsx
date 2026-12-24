/**
 * /build: your page's five calls, your app's three functions and the place to hand it in on the left, the same calls running for real on
 * the right, and under them who got to see what.
 */
import { useState } from "react";
import { Code, Live, Table, codeOf, handOf } from "../components/Run";
import { Switch } from "../components/Veil";
import { Btn, BtnLink, Reveal, TapLink } from "../motion/kit";
import { NET, txUrl } from "../lib/net";
import { usePlay, type Play } from "../lib/play";
import { short } from "../lib/format";
import { DEPLOY, PAGE_INSTALL, RULES, RULES_INSTALL } from "../lib/guide";
import { forget, handIn, keptApp, useRival, type Hosted } from "../lib/hosted";

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="copy5" onClick={() => void navigator.clipboard.writeText(text).then(() => (setDone(true), setTimeout(() => setDone(false), 1600)))}>{done ? "Copied" : label}</button>;
}

/** One place for the file. What came of it is the address, in the lines that open it. */
function Drop({ onApp }: { onApp: (app: Hosted) => void }) {
  const [now, setNow] = useState<"wait" | "busy" | "over">("wait");
  const [bad, setBad] = useState<string | null>(null);
  const take = (file: File | null) => {
    setNow("busy");
    setBad(null);
    handIn(file).then(onApp, (e: Error) => (setBad(e.message), setNow("wait")));
  };
  return (
    <div className={`drop5 ${now}`} onDragOver={(e) => (e.preventDefault(), now === "wait" && setNow("over"))} onDragLeave={() => now === "over" && setNow("wait")} onDrop={(e) => (e.preventDefault(), now !== "busy" && e.dataTransfer.files[0] ? take(e.dataTransfer.files[0]) : setNow("wait"))}>
      <label>
        <input type="file" accept=".wasm" className="sr" disabled={now === "busy"} onChange={(e) => (e.target.files?.[0] && take(e.target.files[0]), (e.target.value = ""))} />
        <span role="status">{now === "busy" ? "One moment" : "Drop your app.wasm"}</span>
      </label>
      {bad && <p className="t-why" role="alert">{bad}</p>}
      <Btn className="btn4 hot xl" disabled={now === "busy"} onClick={() => take(null)}>Try our example</Btn>
    </div>
  );
}

type Side = "page" | "rules" | "app";
export function Build() {
  const [app, setApp] = useState<Hosted | null>(keptApp);
  const [side, setSide] = useState<Side>(app ? "app" : "page");
  const [ours, theirs] = [usePlay("rps"), useRival(usePlay(app?.address ?? ""))];
  const live = side === "app" ? app : null;
  // our example is the same game as `rps`, so the same hands play it
  const play = live?.example ? theirs : ours;
  const install = side === "page" ? PAGE_INSTALL : side === "rules" ? RULES_INSTALL : app ? app.address : DEPLOY;
  const code = side === "page" ? codeOf("rps") : side === "rules" ? RULES : app && codeOf(app.address, "free", app.example ? undefined : "{ /* what your app takes */ }");
  return (
    <main className="land build5">
      <h1 className="sr">Build with Lathra</h1>
      <div className="five-in">
        <div className="b5-code">
          <div className="b5-top">
            <Switch id="b5-side" label="Code" value={side} onChange={setSide} options={[["page", "Your page"], ["rules", "Your rules"], ["app", "Deploy"]]} />
            {code && <Copy text={code} label="Copy code" />}
          </div>
          {side === "page" ? <Code p={play.p} /> : side === "rules" ? <pre className="rust" tabIndex={0} aria-label="src/lib.rs"><Rust text={RULES} /></pre> : app ? <Code p={theirs.p} app={app} /> : <Drop onApp={setApp} />}
          <div className="b5-bar"><code>{install}</code>{live && <button type="button" className="copy5" onClick={() => setApp(forget())}>Another</button>}<Copy text={install} /></div>
        </div>
        {live && !live.example ? <Live /> : <Table {...play} net={false} />}
      </div>
      {live && !live.example ? null : <Lanes p={play.p} />}
      <section className="b5-end">
        <dl aria-label="What our public server takes">
          <div><dt>Players</dt><dd>2 to 6</dd></div>
          <div><dt>Stake, XLM or USDC</dt><dd>up to 100</dd></div>
          <div><dt>Session</dt><dd>15 min</dd></div>
        </dl>
        <div className="row4">
          <BtnLink className="btn4 hot xl" to="/docs/build">Build your own app</BtnLink>
          <TapLink className="btn4 xl" to="/docs/sdk">The SDK</TapLink>
        </div>
      </section>
    </main>
  );
}

const WORDS = /(\/\/[^\n]*)|("(?:[^"\\]|\\.)*")|\b(use|const|struct|impl|for|fn|mut|let|if|else|match|return|self|Self|move|true|false)\b|\b(open|on_message|finish|main)(?=\()/g;
/** Enough colour to read Rust by: the words of the language, text, and the names of the three functions. */
function Rust({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(WORDS)) {
    out.push(text.slice(at, m.index), <span key={m.index} className={m[1] ? "c" : m[2] ? "s" : m[3] ? "k" : "f"}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  return <code>{out}{text.slice(at)}</code>;
}

interface Lane { call: string; you: React.ReactNode; all: React.ReactNode }
/** Two columns that fill as the calls return: what only you know, and what everybody else gets of the same moment. */
function Lanes({ p }: { p: Play }) {
  const txs = p.txs.length ? p.txs : [...(p.done.deposit?.txs ?? []), ...(p.done.settle?.txs ?? [])];
  const tx = (...what: string[]) => txs.filter((t) => what.includes(t.what)).map((t) => <a key={t.txHash} href={txUrl(NET, t.txHash)} target="_blank" rel="noreferrer">{short(t.txHash, 8, 6)}</a>);
  const rows: Lane[] = [];
  if (p.done.open) rows.push({ call: "open", you: `Session ${p.id}`, all: "Nothing on Stellar" });
  if (tx("opened", "deposit").length) rows.push({ call: "deposit", you: "10 XLM in", all: tx("opened", "deposit") });
  if (p.sealed) rows.push({ call: "send", you: JSON.stringify(p.mine), all: <span className="hx">{p.sealed.ct.slice(0, 120)}…</span> });
  const said = p.heard.find((m) => m.type === "shown");
  if (said) rows.push({ call: "on", you: JSON.stringify({ hands: said.hands, winner: said.winner }), all: "That something was said, not what" });
  if (p.end) rows.push({ call: "settle", you: `${p.end.you} XLM back`, all: tx("settled", "refunded") });
  return (
    <section className="lanes">
      <header><h2>You see</h2><h2>The network sees</h2></header>
      {rows.length === 0 ? <p>{handOf(p) && !p.bad ? "Running" : "Pick a hand above."}</p> : rows.map((r) => (
        <Reveal key={r.call} className="lane"><p><b>{r.call}</b><code>{r.you}</code></p><div>{r.all}</div></Reveal>
      ))}
    </section>
  );
}
