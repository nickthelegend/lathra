/** /build: the code on the left, the same code running for real on the right, and under it who got to see what. */
import { useState } from "react";
import { CODE, Code, Table, handOf } from "../components/Run";
import { Reveal } from "../motion/kit";
import { NET, txUrl } from "../lib/net";
import { usePlay, type Play } from "../lib/play";
import { short } from "../lib/format";
import { INSTALL } from "../lib/lathra";

export function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="copy5" onClick={() => void navigator.clipboard.writeText(text).then(() => (setDone(true), setTimeout(() => setDone(false), 1600)))}>{done ? "Copied" : label}</button>;
}

export function Build() {
  const play = usePlay("rps");
  return (
    <main className="land build5">
      <h1 className="sr">Build with Lathra</h1>
      <div className="five-in">
        <div className="b5-code">
          <div className="b5-bar"><code>{INSTALL}</code><Copy text={INSTALL} /></div>
          <Code p={play.p} />
          <div className="b5-bar low"><Copy text={CODE} label="Copy the code" /><a className="link4" href="/docs/sdk">All of the SDK</a></div>
        </div>
        <Table {...play} net={false} />
      </div>
      <Lanes p={play.p} />
    </main>
  );
}

/** Two columns that fill as the calls return: what only you know, and what everybody else gets of the same moment. */
function Lanes({ p }: { p: Play }) {
  const tx = (what: string) => [...(p.done.deposit?.txs ?? []), ...(p.done.settle?.txs ?? [])].filter((t) => t.what === what).map((t) => <a key={t.txHash} href={txUrl(NET, t.txHash)} target="_blank" rel="noreferrer">{short(t.txHash, 8, 6)}</a>);
  const rows: { call: string; you: React.ReactNode; all: React.ReactNode }[] = [];
  if (p.done.open) rows.push({ call: "open", you: `Session ${p.id}`, all: "Nothing. It costs nothing." });
  if (p.done.deposit) rows.push({ call: "deposit", you: "10 XLM in", all: <>{tx("opened")}{tx("deposit")}</> });
  if (p.sealed) rows.push({ call: "send", you: JSON.stringify(p.mine), all: <span className="hx">{p.sealed.ct.slice(0, 132)}…</span> });
  p.heard.filter((m) => m.type === "played").forEach((m) => rows.push({ call: "on", you: JSON.stringify(m), all: "The same" }));
  p.heard.filter((m) => m.type === "shown").forEach((m) => rows.push({ call: "on", you: JSON.stringify(m), all: "The players hear it" }));
  if (p.end) rows.push({ call: "settle", you: `${p.end.you} XLM back`, all: <>{tx("settled").length ? tx("settled") : tx("refunded")}</> });
  return (
    <section className="lanes">
      <header><span /><h2>Only you</h2><h2>Everybody else</h2></header>
      {rows.length === 0 ? <p>{handOf(p) ? "Running" : "Pick a hand, and it fills."}</p> : rows.map((r, i) => (
        <Reveal key={i} className="lane"><b>{r.call}</b><code>{r.you}</code><div>{r.all}</div></Reveal>
      ))}
    </section>
  );
}
