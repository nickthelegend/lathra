import { plain } from "../lib/plain";
import { useEffect, useRef, useState } from "react";
import { TESTNET, bytesToHex, fromStroops, txUrl } from "@lathra/sdk";
import { JOB, forgetTender, savedTender, tenderDemo, type TenderDemo } from "../lib/open-tender";
import { useNow } from "../lib/useNow";
import { Btn, EASE, motion } from "../motion/kit";

export function OpenTenderPage() {
  const [price, setPrice] = useState("6.5");
  const [run, setRun] = useState<TenderDemo | undefined>(savedTender);
  const [error, setError] = useState("");
  const demo = useRef<ReturnType<typeof tenderDemo> | null>(null);
  useEffect(() => {
    const saved = savedTender();
    if (saved) {
      const d = demo.current = tenderDemo(setRun, saved);
      void d.finish().catch((e: Error) => { if (demo.current === d) setError(plain(e.message)); });
    }
    return () => { demo.current?.stop(); demo.current = null; };
  }, []);
  const now = useNow();
  const state = run?.state;
  const left = (at: bigint) => Math.max(0, Math.ceil(Number(at) - now / 1000));
  const start = (resume = false) => {
    setError("");
    if (!resume) demo.current = tenderDemo(setRun);
    void (resume ? demo.current!.finish() : demo.current!.start(price)).catch((e: Error) => setError(plain(e.message)));
  };
  const winner = state?.bids.find((b) => b.bidder === state.winner);
  return <main className="auc tend quick" data-live={run ? true : undefined}>
    <img className="auc-bg" src="/art/v6/scene-chairs.webp" width={1536} height={1024} alt="Pink school chairs before a curtain" />
    <div className="auc-l">
      <span className="c4">Stellar testnet · Test XLM</span>
      <div aria-live="polite">
        <motion.h1 key={run?.status} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.36, ease: EASE }}>
          {error ? (error === "Not connected" ? error : "It stopped") : run?.status ?? "Nobody opens it early"}
        </motion.h1>
      </div>
      {!run && <><p>{JOB} Budget 20 XLM.</p><p>Then everyone can read every price.</p></>}
      {state && !error && <>
        <p>drand round {String(state.round)}</p>
        {!state.settled && <p className="auc-price" data-clock>{left(state.release) || left(state.close)}<small>s</small></p>}
        {!state.settled && <p>{left(state.release) ? "Until prices open" : "Until settlement"}</p>}
        {winner?.price && <p className="auc-price">{fromStroops(winner.price)}<small>XLM</small></p>}
      </>}
      {error && error !== "Not connected" && <p role="alert">{error}</p>}
    </div>
    <div className="auc-r">
      {!run ? <div className="slip-card auc-slip">
        <label htmlFor="quick-price">Your price</label>
        <p className="slip-n">{price}<small>XLM</small></p>
        <input id="quick-price" type="range" min="1" max="20" step="0.5" value={price}
          style={{ "--p": `${(Number(price) - 1) / 19 * 100}%` } as React.CSSProperties} onChange={(e) => setPrice(e.target.value)} />
        <span>Two bots bid too · Takes 3 minutes</span>
        <Btn className="btn4 hot xl" onClick={() => start()}>Seal my price</Btn>
        <span>1 XLM deposit · No audit</span>
      </div> : <div className="slip-card quick-book" data-id={run.id?.toString()} data-paid={run.paid}>
        {!state?.bids.length && <p className="slip3-none">Three test wallets, one XLM deposit each</p>}
        {state?.bids.map((b, i) => {
          const price = run.prices?.find((p) => p.bidder === b.bidder)?.price ?? b.price;
          const bytes = [b.u, b.v, b.w].map(bytesToHex).join("");
          const name = run.names[b.bidder] ?? b.bidder.slice(0, 8);
          const won = state.winner === b.bidder;
          return <motion.details key={b.bidder} className="slip3" data-open={price != null || undefined} data-won={won || undefined}
            initial={{ opacity: 0, y: 26 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>
            <summary><span className="slip3-turn" style={{ transitionDelay: `${i * 140}ms` }}>
              <span className="slip3-face" aria-hidden={price != null || undefined}><i className="slip3-wax" />{name}<em>{bytes.slice(0, 10)}…</em></span>
              <span className="slip3-face is-price" aria-hidden={price == null || undefined}>{name}{won && <em>{run.paid ? "Paid" : "Lowest"}</em>}
                <strong>{price != null ? fromStroops(price) + " XLM" : ""}</strong></span>
            </span></summary>
            <code data-sealed>{bytes}</code>
          </motion.details>;
        })}
        {!!run.links.length && <details className="slip3-more"><summary>{run.links.length} Stellar transaction{run.links.length === 1 ? "" : "s"}</summary>
          <nav aria-label="Stellar transactions">{run.links.map(({ step, hash }) =>
            <a key={hash} href={txUrl(TESTNET, hash)} target="_blank" rel="noreferrer">{step} ↗</a>)}</nav></details>}
        {error && run.id != null && <Btn className="btn4 hot" onClick={() => start(true)}>{error === "Not connected" ? "Try again" : "Resume opening and payment"}</Btn>}
        {error && run.id == null && <Btn className="btn4 hot" onClick={() => start()}>Try again</Btn>}
        {(state?.settled || error) && <Btn className="btn4" onClick={() => { demo.current?.stop(); forgetTender(); setRun(undefined); setError(""); }}>Another tender</Btn>}
      </div>}
    </div>
  </main>;
}
