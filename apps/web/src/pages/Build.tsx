/** /build: your page's five calls and your app's three functions on the left, the same calls running for real on the right, and under them who got to see what. */
import { useState } from "react";
import { CODE, Code, Table, handOf } from "../components/Run";
import { Switch } from "../components/Veil";
import { BtnLink, Reveal, TapLink } from "../motion/kit";
import { NET, txUrl } from "../lib/net";
import { usePlay, type Play } from "../lib/play";
import { short } from "../lib/format";
import { PAGE_INSTALL, RULES, RULES_INSTALL } from "../lib/guide";

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="copy5" onClick={() => void navigator.clipboard.writeText(text).then(() => (setDone(true), setTimeout(() => setDone(false), 1600)))}>{done ? "Copied" : label}</button>;
}

type Side = "page" | "rules";
export function Build() {
  const play = usePlay("rps");
  const [side, setSide] = useState<Side>("page");
  const install = side === "page" ? PAGE_INSTALL : RULES_INSTALL;
  return (
    <main className="land build5">
      <h1 className="sr">Build with Lathra</h1>
      <div className="five-in">
        <div className="b5-code">
          <div className="b5-top">
            <Switch id="b5-side" label="Code" value={side} onChange={setSide} options={[["page", "Your page"], ["rules", "Your rules"]]} />
            <Copy text={side === "page" ? CODE : RULES} label="Copy the code" />
          </div>
          {side === "page" ? <Code p={play.p} /> : <pre className="rust" tabIndex={0} aria-label="src/main.rs"><Rust text={RULES} /></pre>}
          <div className="b5-bar"><code>{install}</code><Copy text={install} /></div>
        </div>
        <Table {...play} net={false} />
      </div>
      <Lanes p={play.p} />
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
  if (p.done.open) rows.push({ call: "open", you: `Session ${p.id}`, all: "Nothing" });
  if (tx("opened", "deposit").length) rows.push({ call: "deposit", you: "10 XLM in", all: tx("opened", "deposit") });
  if (p.sealed) rows.push({ call: "send", you: JSON.stringify(p.mine), all: <span className="hx">{p.sealed.ct.slice(0, 120)}…</span> });
  const said = p.heard.find((m) => m.type === "shown");
  if (said) rows.push({ call: "on", you: JSON.stringify({ hands: said.hands, winner: said.winner }), all: "Nothing. The two players hear it." });
  if (p.end) rows.push({ call: "settle", you: `${p.end.you} XLM back`, all: tx("settled", "refunded") });
  return (
    <section className="lanes">
      <header><span /><h2>Only you</h2><h2>The network</h2></header>
      {rows.length === 0 ? <p>{handOf(p) && !p.bad ? "Running" : "Pick a hand above."}</p> : rows.map((r) => (
        <Reveal key={r.call} className="lane"><b>{r.call}</b><code>{r.you}</code><div>{r.all}</div></Reveal>
      ))}
    </section>
  );
}
