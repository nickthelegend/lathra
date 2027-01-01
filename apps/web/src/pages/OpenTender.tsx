import { plain } from "../lib/plain";
import { useEffect, useRef, useState } from "react";
import { TESTNET, bytesToHex, fromStroops, txUrl } from "@lathra/sdk";
import { JOB, forgetTender, savedTender, tenderDemo, type TenderDemo } from "../lib/open-tender";
import { useNow } from "../lib/useNow";
import { AnimatePresence, Btn, EASE, motion } from "../motion/kit";
import { Cells } from "../ui/cells";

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
  const again = () => { demo.current?.stop(); forgetTender(); setRun(undefined); setError(""); };
  const bids = state?.bids ?? [];
  /** who is not there yet, by name */
  const due = ["You", "Bot 1", "Bot 2"].filter((n) => !bids.some((b) => run?.names[b.bidder] === n)).slice(0, 3 - bids.length);
  return <main className="ot7" data-live={run ? true : undefined}>
    <header className="ot-top">
      <div className="ot-say">
        <div aria-live="polite">
          <motion.h1 key={run?.status} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.36, ease: EASE }}>
            {error ? (error === "Not connected" ? error : "It stopped") : run?.status ?? "All prices open at once"}
          </motion.h1>
        </div>
        {!run && <p>{JOB}</p>}
        {state && !error && <p>drand round {String(state.round)}</p>}
        {error && error !== "Not connected" && <p role="alert">{error}</p>}
      </div>
      {!run ? <div className="ot-slip">
        <label htmlFor="quick-price">Your price</label>
        <input id="quick-price" type="range" min="1" max="20" step="0.5" value={price}
          style={{ "--p": `${(Number(price) - 1) / 19 * 100}%` } as React.CSSProperties} onChange={(e) => setPrice(e.target.value)} />
        <Btn className="btn4 hot xl" onClick={() => start()}>Seal my price</Btn>
        <p className="ot-terms"><span>1 XLM deposit</span><span>3 minutes</span><span className="c4 warn">No audit</span></p>
      </div> : <div className="ot-now">
        {state && !error && !state.settled && <p className="auc-price" data-clock>{left(state.release) || left(state.close)}<small>{left(state.release) ? "s until prices open" : "s until it is paid"}</small></p>}
        {winner?.price && <p className="auc-price">{fromStroops(winner.price)}<small>XLM, the lowest</small></p>}
        {error && run.id != null && <Btn className="btn4 hot xl" onClick={() => start(true)}>{error === "Not connected" ? "Try again" : "Open and pay"}</Btn>}
        {error && run.id == null && <Btn className="btn4 hot xl" onClick={() => start()}>Try again</Btn>}
        {(state?.settled || error) && <Btn className="btn4 xl" onClick={again}>Another tender</Btn>}
      </div>}
    </header>
    <section className="quick-book" data-id={run?.id?.toString()} data-paid={run?.paid} aria-label="Prices">
      {bids.map((b) => {
        const price = run!.prices?.find((p) => p.bidder === b.bidder)?.price ?? b.price;
        const bytes = [b.u, b.v, b.w].map(bytesToHex).join("");
        const name = run!.names[b.bidder] ?? b.bidder.slice(0, 8);
        const won = state!.winner === b.bidder;
        return <details key={b.bidder} className="slip3" data-open={price != null || undefined} data-won={won || undefined}>
          <summary>
            <span className="slip3-name">{name}{won && <em>{run!.paid ? "Paid" : "Lowest"}</em>}</span>
            <AnimatePresence mode="popLayout" initial={false}>
              {price == null
                ? <motion.span key="shut" className="slip3-face" initial={{ opacity: 0, x: -60 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, y: -30 }} transition={{ duration: 0.4, ease: EASE }}><Cells hex={bytes.slice(0, 104)} cols={26} label={`${name}'s price, sealed`} /></motion.span>
                : <motion.strong key="open" initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>{fromStroops(price)}<small>XLM</small></motion.strong>}
            </AnimatePresence>
          </summary>
          <code data-sealed>{bytes}</code>
        </details>;
      })}
      {due.map((n) => <div key={n} className="slip3 due"><span className="slip3-name">{n}</span>{!run && n === "You" ? <strong>{price}<small>XLM</small></strong> : <i aria-label="No price yet" />}</div>)}
    </section>
    {!!run?.links.length && <nav className="ot-tx" aria-label="Stellar transactions">{run.links.map(({ step, hash }) =>
      <a key={hash} href={txUrl(TESTNET, hash)} target="_blank" rel="noreferrer">{step}</a>)}</nav>}
  </main>;
}
