import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { MAX_LEVERAGE, type BatchRecord, type OperatorView, type OrderKind, type PerpOrder, type PrivateEvent, type RestingOrder, type Side } from "@lathra/sdk";
import { Cipher, Curtain, Switch, orderText } from "../components/Veil";
import { AnimatePresence, Btn, BtnLink, CountUp, EASE, SPRING, motion, useReducedMotion } from "../motion/kit";
import { NET, accountUrl } from "../lib/net";
import { STAKE, STEPS, seq, useBalances, useBurner, usePrices, useRefund, useRound, useVenue, type Price, type Round } from "../lib/round";
import { ATTESTED, PRACTICE, recentSessions } from "../lib/sessions";
import { short } from "../lib/format";

const px = (micro: number) => (micro / 1e6).toFixed(5);
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n: number) => `${n < 0 ? "−" : "+"}${money(Math.abs(n))}`;

export function Trade() {
  const { marketId } = useParams();
  const nav = useNavigate();
  const kp = useBurner();
  const venue = useVenue();
  const { bal, refresh } = useBalances(kp.publicKey());
  const prices = usePrices();
  const round = useRound(venue, kp, marketId, refresh);
  const refund = useRefund(kp, round.phase !== "idle" && round.phase !== "lost", refresh);
  const status = venue.kind === "ready" ? venue.status : null;
  const mark = round.batch?.record.mark_micro ?? prices.at(-1)?.micro ?? null;
  const { phase } = round;
  const live = phase === "trading" || phase === "closing";
  // the curtain parts a little with every transaction that lands, and all the way when trading starts
  const open = phase === "trading" || phase === "paid" ? 1 : phase === "starting" ? 0.08 + 0.09 * (round.step ?? 0) : phase === "waiting" ? 0.4 : phase === "join" ? 0.16 : 0;

  return (
    <main className="tr">
      <h1 className="sr">Trade XLM-PERP</h1>
      {live ? <Terminal round={round} mark={mark} prices={prices} house={status?.house ?? null} batchSecs={status?.market.batchSecs ?? 60} />
        : phase === "paid" ? <Paid round={round} again={() => nav("/trade")} />
        : <div className="tr-core" aria-hidden="true" />}
      <Curtain open={open} className="full" />
      {status?.venue === "practice" && <p className="unattested"><b>Not attested</b> The operator can see your orders.</p>}

      <div className="tr-front" data-phase={phase}>
        {phase === "idle" && <PriceLine prices={prices} />}
        <AnimatePresence mode="wait" initial={false}>
          {phase === "idle" && (
            <Front key="idle">
              <p className="big-price"><small>XLM</small>{mark ? <span>${px(mark)}</span> : <span className="skeleton" aria-label="Loading price" />}</p>
              {status?.house ? <Btn className="btn4 hot xl" onClick={() => round.start(status.house!)}>Start a round</Btn> : venue.kind !== "loading" && <Watch setup={venue.kind !== "ready"} />}
              {status && <Friend me={kp.publicKey()} onStart={round.start} solo={!status.house} />}
            </Front>
          )}
          {(phase === "starting" || phase === "waiting") && (
            <Front key="steps">
              <Steps step={phase === "waiting" ? 3 : round.step ?? 0} />
              {phase === "waiting" && round.state && !round.state.traders.includes(status?.house ?? "") && !round.state.deposited.every(Boolean) && <Copy text={location.href} label="Copy invite link" className="btn4 white xl" />}
            </Front>
          )}
          {phase === "join" && <Front key="join"><p className="say">A trader is waiting.</p><Btn className="btn4 hot xl" onClick={round.join}>Join with 100 USDC</Btn></Front>}
          {phase === "closing" && (
            <Front key="closing">
              <p className="say" role="status">{round.state?.settlement ? "Paying out on Stellar" : round.state?.phase === "trading" && !allVoted(round) ? "Waiting for the other trader" : "Closing the round"}</p>
              {round.error && <Btn className="btn4 hot" onClick={round.retryPay}>Try again</Btn>}
            </Front>
          )}
          {phase === "lost" && <Front key="lost"><p className="say">This round has ended.</p><Btn className="btn4 hot xl" onClick={() => nav("/trade")}>New round</Btn></Front>}
        </AnimatePresence>
      </div>

      {(phase === "idle" || phase === "lost") && (
        <footer className="tr-foot">
          <span className="chips"><span className="c4">Test money</span>{status?.house && <span className="c4">vs Bot</span>}</span>
          {refund && <Refund {...refund} />}
          <Wallet address={kp.publicKey()} usdc={bal?.usdc ?? null} />
        </footer>
      )}
      <AnimatePresence>
        {round.error && (
          <motion.div key="err" className="oops" role="alert" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING}>
            <span>{round.error}</span><button type="button" aria-label="Dismiss" onClick={round.clearError}>×</button>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}

const allVoted = (r: Round) => !!r.state?.settleVotes.every(Boolean);

function Front({ children }: { children: ReactNode }) {
  return <motion.div className="front-in" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={{ duration: 0.28, ease: EASE }}>{children}</motion.div>;
}

// ------------------------------------------------------------ before and after a round

/** The last hours of Reflector XLM/USD drawn as one thread of light across the curtain. */
function PriceLine({ prices }: { prices: Price[] }) {
  if (prices.length < 2) return null;
  const { line } = plot(prices, 1000, 200, 0.12);
  return (
    <svg className="thread" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
      <path d={line} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function plot(data: Price[], W: number, H: number, padding: number) {
  const vs = data.map((d) => d.micro);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const pad = Math.max(20, (hi - lo) * padding);
  const y = (v: number) => H - ((v - lo + pad) / (hi - lo + 2 * pad)) * H;
  const x = (i: number) => (i / (data.length - 1)) * W;
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.micro).toFixed(1)}`).join("");
  return { line, x, y, lo: lo - pad, hi: hi + pad, end: y(vs.at(-1)!) };
}

function Steps({ step }: { step: number }) {
  return (
    <div className="steps" role="status">
      <AnimatePresence mode="wait" initial={false}>
        <motion.p key={step} className="say" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.2, ease: EASE }}>{STEPS[step]}</motion.p>
      </AnimatePresence>
      <div className="ticks" aria-hidden="true">{STEPS.map((s, i) => <i key={s} className={i < step ? "done" : i === step ? "now" : ""} />)}</div>
    </div>
  );
}

/** No venue on this computer: show the last round that really settled instead of a dead end. */
function Watch({ setup }: { setup: boolean }) {
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => {
    void recentSessions(20).then((l) => setLast(String(l.find((x) => x.session.status === "settled" && (x.hub === PRACTICE || x.hub === ATTESTED))?.session.id ?? "")));
  }, []);
  return (
    <div className="row4">
      {last && <BtnLink className="btn4 hot xl" to={`/explorer/session/${last}`}>Watch the last round</BtnLink>}
      <BtnLink className={`btn4 xl ${last ? "" : "hot"}`} to="/docs/run">{setup ? "Run it yourself" : "Docs"}</BtnLink>
    </div>
  );
}

function Friend({ me, onStart, solo }: { me: string; onStart: (address: string) => void; solo: boolean }) {
  const [open, setOpen] = useState(solo);
  const [who, setWho] = useState("");
  const ok = /^G[A-Z2-7]{55}$/.test(who.trim()) && who.trim() !== me;
  if (!open) return <button type="button" className="link4" onClick={() => setOpen(true)}>Play a friend</button>;
  return (
    <motion.form className="friend" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} onSubmit={(e) => { e.preventDefault(); if (ok) onStart(who.trim()); }}>
      <input aria-label="Friend's address" placeholder="Friend's address" value={who} onChange={(e) => setWho(e.target.value)} spellCheck={false} autoComplete="off" />
      <Btn className="btn4" type="submit" disabled={!ok}>Invite</Btn>
      <Copy text={me} label="Copy mine" />
    </motion.form>
  );
}

function Copy({ text, label, className = "link4" }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className={className} onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); })}>{done ? "Copied" : label}</button>;
}

function Wallet({ address, usdc }: { address: string; usdc: string | null }) {
  return (
    <a className="wallet4" href={accountUrl(NET, address)} target="_blank" rel="noreferrer" aria-label={`Your test wallet ${short(address, 4, 4)}`}>
      <b>{usdc ? `${money(Number(usdc))} USDC` : "New wallet"}</b><span>{short(address, 4, 4)}</span>
    </a>
  );
}

function Refund({ at, busy, refund, marketId }: NonNullable<ReturnType<typeof useRefund>>) {
  const ready = at * 1000 < Date.now();
  if (!ready) return <Link className="link4" to={`/trade/${marketId}`}>Back to your round</Link>;
  return <Btn className="btn4" disabled={busy} onClick={() => void refund()}>{busy ? "Refunding" : "Refund 100 USDC"}</Btn>;
}

function Paid({ round, again }: { round: Round; again: () => void }) {
  const p = round.paid!;
  const change = p.mine - Number(STAKE) / 1e7;
  return (
    <section className="paid">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ ...SPRING, delay: 0.25 }}>
        <p className="paid-l">Paid to you</p>
        <p className="paid-n"><CountUp value={p.mine} format={money} /><small>USDC</small></p>
        <p className={`paid-d ${change >= 0 ? "up" : "down"}`}>{signed(change)}</p>
        <div className="row4">
          <Btn className="btn4 hot xl" onClick={again}>Play again</Btn>
          <BtnLink className="btn4 xl" to={`/explorer/session/${p.sessionId}`}>On chain</BtnLink>
        </div>
      </motion.div>
    </section>
  );
}

// ------------------------------------------------------------ the terminal: chart, book, ticket

function Terminal({ round, mark, prices, house, batchSecs }: { round: Round; mark: number | null; prices: Price[]; house: string | null; batchSecs: number }) {
  const [sheet, setSheet] = useState<Side | null>(null);
  const [history, setHistory] = useState(false);
  const a = round.account;
  const entry = a?.position ? Math.abs(a.cost / a.position) : null;
  const pnl = a && mark ? (a.position * mark - a.cost) / 1e6 : 0;
  const equity = a ? a.cash / 1e6 + pnl : Number(STAKE) / 1e7;
  return (
    <div className="term4">
      <section className="ch4" aria-label="Price">
        <header><b className="pair">XLM</b><span className="ch-price">${mark ? px(mark) : "…"}</span><button type="button" className="link4 end" onClick={() => setHistory(true)}>History</button></header>
        <Chart prices={prices} mark={mark} entry={entry} side={a && a.position < 0 ? "short" : "long"} />
      </section>
      <Book round={round} batchSecs={batchSecs} house={house} />
      <Ticket round={round} mark={mark} equity={equity} initial={sheet ?? "long"} open={!!sheet} close={() => setSheet(null)} />
      <section className="pos4" aria-label="Your account">
        <div className="bal4"><span>Balance</span><b>{money(equity)}<small>USDC</small></b></div>
        {!!a?.position && (
          <div className="pos-row">
            <Stat k={a.position > 0 ? "Long" : "Short"} v={`${Math.abs(a.position).toLocaleString("en-US")} XLM`} />
            <Stat k="Entry" v={px(entry!)} />
            <Stat k="Profit" v={signed(pnl)} tone={pnl >= 0 ? "up" : "down"} />
          </div>
        )}
        <div className="row4">
          {!!a?.position && <Btn className="btn4" onClick={() => round.order({ side: a.position > 0 ? "short" : "long", kind: "market", size: Math.abs(a.position), leverage: MAX_LEVERAGE })}>Close</Btn>}
          <Btn className="btn4 white" onClick={round.cashOut}>Cash out</Btn>
        </div>
      </section>
      {sheet && <button type="button" className="shade4" aria-label="Close the order" onClick={() => setSheet(null)} />}
      <div className="thumb4">
        <button type="button" className="long" onClick={() => setSheet("long")}>Long</button>
        <button type="button" className="short" onClick={() => setSheet("short")}>Short</button>
      </div>
      <AnimatePresence>{history && <History key="h" events={round.events} batches={round.state?.batches ?? []} close={() => setHistory(false)} />}</AnimatePresence>
    </div>
  );
}

function Stat({ k, v, tone = "" }: { k: string; v: string; tone?: string }) {
  return <div className="st4"><span>{k}</span><b className={tone}>{v}</b></div>;
}

function Chart({ prices, mark, entry, side }: { prices: Price[]; mark: number | null; entry: number | null; side: Side }) {
  const [hover, setHover] = useState<number | null>(null);
  const data = useMemo(() => {
    const now = Math.floor(Date.now() / 1000);
    return mark && prices.length && prices.at(-1)!.micro !== mark ? [...prices, { t: now, micro: mark }] : prices;
  }, [prices, mark]);
  if (data.length < 2) return <div className="plot4 skeleton" />;
  const W = 1000, H = 400;
  const { line, x, y, lo, hi } = plot(data, W, H, 0.35);
  const i = hover ?? data.length - 1;
  const at = (v: number) => `${(y(v) / H) * 100}%`;
  const inRange = entry && entry > lo && entry < hi;
  return (
    <div className="plot4" onPointerLeave={() => setHover(null)} onPointerMove={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      setHover(Math.max(0, Math.min(data.length - 1, Math.round(((e.clientX - r.left) / r.width) * (data.length - 1)))));
    }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`XLM price, now ${px(data.at(-1)!.micro)} dollars`}>
        <defs><linearGradient id="glow4" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ff2d95" stopOpacity=".34" /><stop offset="1" stopColor="#7a2cff" stopOpacity="0" /></linearGradient></defs>
        <path d={`${line}L${W},${H}L0,${H}Z`} fill="url(#glow4)" />
        <path d={line} className="ln" vectorEffect="non-scaling-stroke" />
      </svg>
      {inRange && <span className={`en4 ${side}`} style={{ top: at(entry) }}><b>Entry</b></span>}
      <span className="dot4" style={{ left: `${(x(i) / W) * 100}%`, top: at(data[i].micro) }}>
        {hover !== null && <b>{px(data[i].micro)}<small>{new Date(data[i].t * 1000).toTimeString().slice(0, 5)}</small></b>}
      </span>
    </div>
  );
}

/** Where a public order book would be: the curtain. It parts for each match, or when you peek as the operator. */
function Book({ round, batchSecs, house }: { round: Round; batchSecs: number; house: string | null }) {
  const [peek, setPeek] = useState<OperatorView | null>(null);
  const [part, setPart] = useState(false);
  const cleared = round.batch?.record.cleared ? round.batch : null;
  const marketId = round.state!.marketId;
  useEffect(() => {
    if (!cleared) return;
    setPart(true);
    const id = setTimeout(() => setPart(false), 1900);
    return () => clearTimeout(id);
  }, [cleared]);
  const watching = !!peek;
  useEffect(() => {
    if (!watching) return;
    const id = setInterval(() => void seq.operatorView(marketId).then(setPeek, () => undefined), 2000);
    return () => clearInterval(id);
  }, [watching, marketId]);
  const mine = round.account?.openOrders.length ?? 0;
  return (
    <section className={`book4 ${peek ? "peeking" : ""}`} aria-label="Order book, hidden">
      <div className="bk-core" />
      {peek ? (
        <ul className="bk-seen">
          {[...peek.orders].reverse().sort((x, y) => Number(y.trader === round.mine) - Number(x.trader === round.mine)).slice(0, 6).map((o) => (
            <li key={o.order}><b className={o.terms.side}>{orderText(o.terms)}</b><span>{o.trader === round.mine ? "You" : peek.traders[o.trader] === house ? "Bot" : "Them"}</span></li>
          ))}
        </ul>
      ) : (
        <p className="bk-price"><small>Matched at</small>{cleared ? px(cleared.record.clearing_price!) : ""}</p>
      )}
      <Curtain open={peek ? 1 : part ? 0.62 : 0} />
      <Slip round={round} />
      <header>{peek ? <b>Operator's view</b> : <Countdown at={round.batch?.at ?? null} secs={batchSecs} />}</header>
      <footer>
        {!peek && mine > 0 && <span className="c4">{mine} hidden</span>}
        {house && <button type="button" className="link4 end" onClick={() => peek ? setPeek(null) : void seq.operatorView(marketId).then(setPeek)}>{peek ? "Hide" : "Peek"}</button>}
      </footer>
    </section>
  );
}

function Countdown({ at, secs }: { at: number | null; secs: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  const left = at ? Math.max(0, Math.ceil(secs - (now - at) / 1000)) : null;
  return <p className="count4"><small>Next match</small><b>{left ?? "…"}</b></p>;
}

/** Your order leaves the ticket in plain words and reaches the curtain as its real ciphertext. */
function Slip({ round }: { round: Round }) {
  const reduce = useReducedMotion();
  const s = round.sent;
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!s) return;
    setShow(true);
    const id = setTimeout(() => setShow(false), 2100);
    return () => clearTimeout(id);
  }, [s]);
  return (
    <AnimatePresence>
      {s && show && (
        <motion.div
          key={s.at}
          className={`slip4 ${s.order.side}`}
          initial={reduce ? { opacity: 0 } : { opacity: 0, x: 220, rotate: 3 }}
          animate={{ opacity: 1, x: 0, rotate: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.72, y: -30, filter: "blur(10px)" }}
          transition={{ type: "spring", stiffness: 220, damping: 26 }}
        >
          <Cipher from={orderText(s.order)} to={s.envelope.ct.slice(0, 96)} delay={320} ms={900} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Ticket({ round, mark, equity, initial, open, close }: { round: Round; mark: number | null; equity: number; initial: Side; open: boolean; close: () => void }) {
  const [side, setSide] = useState<Side>(initial);
  const [kind, setKind] = useState<OrderKind>("market");
  const [size, setSize] = useState(1000);
  const [lev, setLev] = useState(5);
  const [limit, setLimit] = useState("");
  // on a phone the ticket is a sheet opened by the Long or the Short button
  useEffect(() => {
    if (open) setSide(initial);
  }, [open, initial]);
  const max = Math.max(100, Math.min(50_000, Math.floor(((equity * 1e6 * lev) / (mark ?? 100_000)) * 0.95 / 10) * 10));
  const n = Math.min(size, max);
  const limitMicro = Math.round(Number(limit) * 1e6);
  const ok = !!mark && n >= 1 && (kind === "market" || limitMicro > 0) && round.phase === "trading";
  const order: PerpOrder = { side, kind, size: n, leverage: lev, ...(kind === "limit" ? { limit: limitMicro } : {}) };
  return (
    <aside className={`tk4 ${open ? "up4" : ""}`} aria-label="New order">
      <button type="button" className="tk-x" aria-label="Close" onClick={close}>×</button>
      <Switch id="tk-side" label="Side" className="side" value={side} onChange={setSide} options={[["long", "Long"], ["short", "Short"]]} />
      <div className="tk-box">
        <label htmlFor="tk-size">Size</label>
        <span className="tk-size"><input id="tk-size" inputMode="numeric" value={n.toLocaleString("en-US")} onChange={(e) => setSize(Number(e.target.value.replace(/[^0-9]/g, "")))} /><i>XLM</i></span>
        <Slide label="Size" min={10} max={max} step={10} value={n} onChange={setSize} />
      </div>
      <div className="tk-box">
        <label htmlFor="tk-lev">Leverage</label><b className="tk-lev">{lev}×</b>
        <Slide id="tk-lev" label="Leverage" min={1} max={MAX_LEVERAGE} step={1} value={lev} onChange={setLev} />
      </div>
      <div className="tk-kind">
        <Switch id="tk-kind" label="Order type" className="text" value={kind} onChange={(k) => { setKind(k); if (k === "limit" && !limit && mark) setLimit(px(mark)); }} options={[["market", "Market"], ["limit", "Limit"]]} />
        {kind === "limit" && <input className="tk-limit" inputMode="decimal" aria-label="Limit price in dollars" value={limit} onChange={(e) => setLimit(e.target.value)} />}
      </div>
      <Btn className={`btn4 xl go ${side}`} disabled={!ok} onClick={() => { round.order(order); close(); }}>{orderText(order)}</Btn>
      <Resting orders={round.account?.openOrders ?? []} cancel={round.cancel} />
    </aside>
  );
}

function Slide({ id, label, min, max, step, value, onChange }: { id?: string; label: string; min: number; max: number; step: number; value: number; onChange: (n: number) => void }) {
  return <input id={id} type="range" aria-label={label} min={min} max={max} step={step} value={value} style={{ "--p": `${((value - min) / Math.max(1, max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />;
}

function Resting({ orders, cancel }: { orders: RestingOrder[]; cancel: (id: number) => void }) {
  if (!orders.length) return null;
  return (
    <ul className="rest4" aria-label="Open orders">
      <AnimatePresence initial={false}>
        {orders.slice(0, 4).map((o) => (
          <motion.li key={o.id} layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING}>
            <span className={o.order.side}>{orderText({ ...o.order, size: o.remaining })}</span>{o.order.limit && <span>{px(o.order.limit)}</span>}
            <button type="button" aria-label={`Cancel ${orderText(o.order)}`} onClick={() => cancel(o.id)}>×</button>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}

const WHAT: Record<PrivateEvent["type"], string> = { fill: "Filled", rejected: "Too large", expired: "No match", liquidated: "Liquidated", deleveraged: "Reduced" };

function History({ events, batches, close }: { events: PrivateEvent[]; batches: BatchRecord[]; close: () => void }) {
  const [tab, setTab] = useState<"you" | "all">("you");
  const [all, setAll] = useState(false);
  const cut = <T,>(l: T[]) => (all ? l : l.slice(0, 6));
  const total = tab === "you" ? events.length : batches.length;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [close]);
  return (
    <motion.div className="hist4" role="dialog" aria-label="History" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24, transition: { duration: 0.14 } }} transition={SPRING}>
      <header><Switch id="hist" label="History" value={tab} onChange={(t) => { setTab(t); setAll(false); }} options={[["you", "Yours"], ["all", "Public"]]} /><button type="button" className="tk-x show" aria-label="Close" onClick={close}>×</button></header>
      {!total && <p className="none4">No matches yet.</p>}
      {tab === "you" && total > 0 && (
        <table><thead><tr><th>Order</th><th>Size</th><th>Price</th></tr></thead>
          <tbody>{cut(events).map((e, i) => (
            <tr key={events.length - i}>
              <td className={e.type === "fill" ? e.side : ""}>{e.type === "fill" ? (e.side === "long" ? "Long" : "Short") : WHAT[e.type]}</td>
              <td>{"size" in e ? Math.abs(e.size).toLocaleString("en-US") : e.type === "expired" ? e.unfilled.toLocaleString("en-US") : ""}</td>
              <td>{e.type === "fill" ? px(e.price) : "mark" in e ? px(e.mark) : ""}</td>
            </tr>))}
          </tbody></table>
      )}
      {tab === "all" && total > 0 && (
        <table><thead><tr><th>Batch</th><th>Oracle</th><th>Matched at</th><th>Funding</th><th>drand</th></tr></thead>
          <tbody>{cut(batches).map((b) => (
            <tr key={b.batch}><td>{b.batch}{b.liquidated.length > 0 && <span className="c4">Liquidation</span>}</td><td>{px(b.mark_micro)}</td><td>{b.cleared ? px(b.clearing_price!) : "–"}</td><td>{b.funding_rate ? (b.funding_rate / 1e6).toFixed(6) : "0"}</td><td>{b.drand_round}</td></tr>))}
          </tbody></table>
      )}
      {!all && total > 6 && <button type="button" className="link4" onClick={() => setAll(true)}>All {total}</button>}
    </motion.div>
  );
}
