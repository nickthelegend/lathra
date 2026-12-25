/** The room behind the curtain: chart, hidden book, ticket and account. */
import { useEffect, useMemo, useState } from "react";
import { MAX_LEVERAGE, liquidationPrice, type BatchRecord, type OperatorView, type OrderKind, type PerpOrder, type PrivateEvent, type RestingOrder, type SequencerStatus, type Side } from "@lathra/sdk";
import { Behind, Clock, type BehindView } from "../components/Behind";
import { Cipher, Curtain, Switch, orderText } from "../components/Veil";
import { AnimatePresence, Btn, SPRING, motion, useReducedMotion } from "../motion/kit";
import { STAKE, isBot, type Price, type Round } from "../lib/round";
import { waits } from "../lib/waits";
import { ago, clock, money, px, short, signed } from "../lib/format";
import { useNow } from "../lib/useNow";

const MARGIN = Number(STAKE) / 1e7;

export function Terminal({ round, mark, prices, status, behind }: { round: Round; mark: number | null; prices: Price[]; status: SequencerStatus; behind: BehindView }) {
  const [sheet, setSheet] = useState<Side | null>(null);
  const [panel, setPanel] = useState<"history" | "details" | null>(null);
  const a = round.account;
  const entry = a?.position ? Math.abs(a.cost / a.position) : null;
  const pnl = a && mark ? (a.position * mark - a.cost) / 1e6 : 0;
  const equity = a ? a.cash / 1e6 + pnl : MARGIN;
  const t = useTicket(mark, equity, round.phase === "trading");
  const close = () => setPanel(null);
  const open = (side: Side) => (t.setSide(side), setSheet(side));
  return (
    <div className={`term4 ${behind.on ? "with5" : ""}`}>
      {behind.can && behind.phone && <Switch id="tab5" label="What to look at" className="tab5" value={behind.on ? "server" : "chart"} onChange={(v) => behind.set(v === "server")} options={[["chart", "Chart"], ["server", <>Server{round.calculating && <i />}</>]]} />}
      {behind.on && (
        <section className="you5" aria-label="What you see">
          <header><h2>You see</h2>{!!a?.position && <b className={pnl >= 0 ? "up" : "down"}>{signed(pnl)}</b>}</header>
          <Own k="Position" v={Math.abs(a?.position ?? 0).toLocaleString("en-US")} unit={a?.position ? (a.position > 0 ? "XLM long" : "XLM short") : "XLM"} side={a?.position ? (a.position > 0 ? "long" : "short") : undefined} />
          <Own k="Cost" v={money(Math.abs(a?.cost ?? 0) / 1e6)} unit="USDC" />
          <Own k="Cash" v={money(a ? a.cash / 1e6 : MARGIN)} unit="USDC" />
        </section>
      )}
      <section className="ch4" aria-label="Price">
        <header><b className="pair">XLM</b><span className="ch-price">${mark ? px(mark) : "…"}</span><NextPrice at={Math.max(prices.at(-1)?.t ?? 0, Number(round.batch?.record.mark.timestamp ?? 0))} /><button type="button" className="link4 end" onClick={() => setPanel("history")}>History</button></header>
        <Chart prices={prices} mark={mark} entry={entry} side={a && a.position < 0 ? "short" : "long"} />
      </section>
      {behind.on ? <Behind seen={round.seen} calculating={round.calculating} paying={round.state?.phase === "settlement-signed" && { say: "Paying out", sub: "on Stellar" }} bot={status.venue === "practice" && others(round).every((t) => isBot(status, t))} about={status.accounts?.matchMs ?? null} close={() => behind.set(false)} /> : <Book round={round} status={status} watch={behind.can && !behind.phone ? () => behind.set(true) : undefined} />}
      <Ticket t={t} round={round} open={!!sheet} close={() => (setSheet(null), close())} details={() => setPanel(panel === "details" ? null : "details")} detailed={panel === "details"} />
      <section className="pos4" aria-label="Your account">
        {!behind.on && <Stat k="Balance" v={`${money(equity)} USDC`} />}
        {behind.on ? null : a?.position ? (
          <>
            <Stat k={a.position > 0 ? "Long" : "Short"} v={`${Math.abs(a.position).toLocaleString("en-US")} XLM`} />
            <Stat k="Entry" v={px(entry!)} />
            <Stat k="Profit" v={signed(pnl)} tone={pnl >= 0 ? "up" : "down"} />
          </>
        ) : <span className="flat4">No position</span>}
        <div className="row4 end">
          {!!a?.position && <Btn className="btn4" disabled={round.phase !== "trading" || round.waits} onClick={() => round.order({ side: a.position > 0 ? "short" : "long", kind: "market", size: Math.abs(a.position), leverage: MAX_LEVERAGE })}>Close</Btn>}
          <Btn className="btn4 white" disabled={round.phase !== "trading"} onClick={round.cashOut}>{round.phase === "trading" ? "Cash out" : round.calculating && !round.state?.settlement ? "Waits for this match" : "Paying out"}</Btn>
        </div>
      </section>
      {sheet && <button type="button" className="shade4" aria-label="Close the order" onClick={() => (setSheet(null), close())} />}
      <div className="thumb4">
        <button type="button" className="long" onClick={() => open("long")}>Long</button>
        <button type="button" className="short" onClick={() => open("short")}>Short</button>
      </div>
      <AnimatePresence>
        {panel === "history" && <History key="h" events={round.events} batches={round.state?.batches ?? []} close={close} />}
        {panel === "details" && <Details key="d" t={t} round={round} mark={mark} equity={equity} prices={prices} close={close} />}
      </AnimatePresence>
      <Wiped events={round.events} />
    </div>
  );
}

/** Reflector writes a new price every five minutes; between two of them nothing here moves. */
const ORACLE_SECS = 300;
function NextPrice({ at }: { at: number }) {
  const left = at + ORACLE_SECS - useNow() / 1000;
  if (!at) return null;
  return <span className="ch-next">{left > 0 ? <>Next price <i>in </i><b>{clock(left)}</b></> : <>New price <b>due</b></>}</span>;
}

/** Liquidation is the one event that must not pass as a line in a list. */
function Wiped({ events }: { events: PrivateEvent[] }) {
  const last = events.find((e) => e.type === "liquidated");
  const [seen, setSeen] = useState<PrivateEvent | undefined>();
  useEffect(() => {
    if (!last) return;
    const id = setTimeout(() => setSeen(last), 4000);
    return () => clearTimeout(id);
  }, [last]);
  return (
    <AnimatePresence>
      {last && last !== seen && (
        <motion.button type="button" className="wiped4" onClick={() => setSeen(last)} role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.2 } }} transition={{ duration: 0.18 }}>
          <motion.b initial={{ scale: 1.25 }} animate={{ scale: 1 }} transition={SPRING}>Liquidated</motion.b>
          <span>Closed at ${px(last.mark)}</span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

function Stat({ k, v, tone = "" }: { k: string; v: string; tone?: string }) {
  return <div className="st4"><span>{k}</span><b className={tone}>{v}</b></div>;
}

export function plot(data: Price[], W: number, H: number, padding: number) {
  const vs = data.map((d) => d.micro);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  const pad = Math.max(20, (hi - lo) * padding);
  const y = (v: number) => H - ((v - lo + pad) / (hi - lo + 2 * pad)) * H;
  const x = (i: number) => (i / (data.length - 1)) * W;
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.micro).toFixed(1)}`).join("");
  return { line, x, y, lo: lo - pad, hi: hi + pad, end: y(vs.at(-1)!) };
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
  const marks = [0.82, 0.5, 0.18].map((f) => lo + (hi - lo) * f);
  const hours = [0.12, 0.5, 0.88].map((f) => data[Math.round((data.length - 1) * f)]);
  return (
    <div className="plot4" onPointerLeave={() => setHover(null)} onPointerMove={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      setHover(Math.max(0, Math.min(data.length - 1, Math.round(((e.clientX - r.left) / r.width) * (data.length - 1)))));
    }}>
      <svg className="fill4" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="glow4" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ff2d95" stopOpacity=".2" /><stop offset="1" stopColor="#ff2d95" stopOpacity="0" /></linearGradient></defs>
        <path d={`${line}L${W},${H}L0,${H}Z`} fill="url(#glow4)" />
      </svg>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`XLM price, now ${px(data.at(-1)!.micro)} dollars`}>
        <path d={line} className="ln" vectorEffect="non-scaling-stroke" />
      </svg>
      {marks.map((v) => <span key={v} className="gr4" style={{ top: at(v) }} aria-hidden="true">{px(v)}</span>)}
      <div className="hr4" aria-hidden="true">{hours.map((d, n) => <span key={n}>{new Date(d.t * 1000).toTimeString().slice(0, 5)}</span>)}</div>
      {inRange && <span className={`en4 ${side}`} style={{ top: at(entry) }}><b>Entry</b></span>}
      <span className="dot4" style={{ left: `${(x(i) / W) * 100}%`, top: at(data[i].micro) }}>
        {hover !== null && <b>{px(data[i].micro)}<small>{new Date(data[i].t * 1000).toTimeString().slice(0, 5)}</small></b>}
      </span>
    </div>
  );
}

const others = (round: Round) => round.state!.traders.filter((_, i) => i !== round.mine);
/** One of the account's three numbers, as its trader sees it. */
export function Own({ k, v, unit, side }: { k: string; v: string; unit: string; side?: Side }) {
  return <p className="own5"><span>{k}</span><b className={side}>{v}<small>{unit}</small></b></p>;
}

type View = "operator" | "network";

/** Where a public order book would be: the curtain, with every waiting order as a sealed slip.
    It parts for each match, or when you peek behind it. */
function Book({ round, status, watch }: { round: Round; status: SequencerStatus; watch?: () => void }) {
  const practice = status.venue === "practice";
  const [peek, setPeek] = useState<View | null>(null);
  const [part, setPart] = useState(false);
  const cleared = round.batch?.record.cleared ? round.batch : null;
  const waiting = useWaiting(round, practice);
  const filled = useRecent(round.filled, FILLED_MS);
  const room = ROWS - Number(!!filled);
  useEffect(() => {
    if (!cleared) return;
    setPart(true);
    const id = setTimeout(() => setPart(false), 1900);
    return () => clearTimeout(id);
  }, [cleared]);
  return (
    <section className={`book4 ${peek ? "peeking" : ""}`} aria-label="Order book, hidden">
      <header>
        {!peek ? waits(status).slow ? <Slow round={round} about={status.accounts?.matchMs ?? null} /> : <Countdown at={round.batch?.at ?? null} secs={status.market.batchSecs} />
          : practice ? <Switch id="peek" label="Who is looking" value={peek} onChange={setPeek} options={[["operator", "Operator"], ["network", "Network"]]} />
          : <b>Network</b>}
        <button type="button" className="btn4 sm" onClick={watch ?? (() => setPeek(peek ? null : practice ? "operator" : "network"))}>{peek ? "Hide" : "Peek"}</button>
      </header>
      <div className="bk-room">
        <div className="bk-core" />
        {!peek && <p className="bk-price"><small>Matched at</small>{cleared ? px(cleared.record.clearing_price!) : ""}</p>}
        <Curtain open={peek ? 1 : part ? 0.7 : 0} />
        {peek === "network" ? <Network round={round} /> : (
          <ul className={`bk-seen ${part && !peek ? "gone" : ""}`} aria-label="Orders waiting">
            <AnimatePresence initial={false}>
              {filled && <motion.li key={`f${filled.at}`} className="done" layout="position" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={SPRING}><span>You</span><b>Filled at {px(filled.price)}</b></motion.li>}
              {waiting.slice(0, waiting.length > room ? room - 1 : room).map((o) => (
                <motion.li key={o.id} layout="position" initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.12 } }} transition={SPRING}>
                  <span>{o.trader === round.mine ? "You" : isBot(status, o.address) ? "Bot" : "Them"}</span>
                  {peek ? (o.terms ? <b className={o.terms.side}>{orderText(o.terms)}</b> : <b>Operator only</b>) : <i className="bar4" role="img" aria-label="sealed" />}
                </motion.li>
              ))}
            </AnimatePresence>
            {waiting.length > room && <li><span>+{waiting.length - room + 1}</span></li>}
          </ul>
        )}
        <Slip round={round} />
      </div>
    </section>
  );
}

/** The order list never cuts a row off: past this many, the last one counts the rest. */
const ROWS = 5;
/** How long your fill stands in the list. The curtain is parted for the first 1.9 seconds of it. */
const FILLED_MS = 7000;
/** The thing itself for `ms` after it came, then null. */
function useRecent<T extends { at: number }>(thing: T | null, ms: number): T | null {
  const [over, setOver] = useState<T | null>(null);
  useEffect(() => {
    if (!thing) return;
    const id = setTimeout(() => setOver(thing), thing.at + ms - Date.now());
    return () => clearTimeout(id);
  }, [thing, ms]);
  return thing === over ? null : thing;
}

/** `terms`: null for another person's order, which only the operator can read */
interface Waiting { id: number; trader: number; address: string; terms: PerpOrder | null }
/** Orders waiting for the next match. The unattested venue shows what its operator reads of you and the bot; an attested one shows you only yours. */
function useWaiting(round: Round, practice: boolean): Waiting[] {
  const [seen, setSeen] = useState<OperatorView | null>(null);
  const marketId = round.state!.marketId;
  // looked at anew after each match and each order of yours too, so an order that filled does not stand there as waiting
  useEffect(() => {
    if (!practice) return;
    const look = () => void round.window().then(setSeen, () => undefined);
    look();
    const id = setInterval(look, 2000);
    return () => clearInterval(id);
  }, [practice, marketId, round.account, round.taken]);
  const mine = (t: number) => Number(t === round.mine);
  const all: Waiting[] = practice
    ? (seen?.orders ?? []).map((o) => ({ id: o.order, trader: o.trader, address: seen!.traders[o.trader], terms: o.terms && { ...o.terms, size: o.remaining } }))
    : [...(round.account?.openOrders ?? []).map((o) => ({ id: o.id, trader: o.trader, address: "", terms: { ...o.order, size: o.remaining } })), ...round.taken.map((terms, i) => ({ id: -1 - i, trader: round.mine, address: "", terms }))];
  return all.reverse().sort((x, y) => mine(y.trader) - mine(x.trader));
}

/** What anyone watching the wire and the ledger gets: the public values as they are, the rest blacked out. */
function Network({ round }: { round: Round }) {
  const s = round.state!;
  const last = s.batches.find((b) => b.cleared);
  const rows: [string, string | null][] = [
    ["Side, size", null],
    ["Limit", null],
    ["Position", null],
    ["Profit", null],
    ["Matched at", last ? px(last.clearing_price!) : "–"],
    ["Stake", `${money(MARGIN)} USDC`],
  ];
  return (
    <ul className="bk-seen net4">
      {round.sent && <li className="wire4"><Cipher from={round.sent.envelope.ct.slice(0, 44)} to={round.sent.envelope.ct.slice(0, 44)} /></li>}
      {rows.map(([k, v]) => <li key={k}><span>{k}</span>{v ? <b>{v}</b> : <i className="bar4" aria-label="hidden" style={{ width: `${34 + ((k.length * 17) % 40)}%` }} />}</li>)}
    </ul>
  );
}

/** On encrypted accounts a match itself takes a while, and only comes when there is something to match. */
function Slow({ round, about }: { round: Round; about: number | null }) {
  if (round.calculating) return <Clock calculating={round.calculating} about={about} />;
  return <p className="count4"><small>{round.taken.length ? "Your order is next" : "Ready"}</small></p>;
}

function Countdown({ at, secs }: { at: number | null; secs: number }) {
  const now = useNow(250);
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

/** The order being written. The ticket and its details drawer edit the same one. */
function useTicket(mark: number | null, equity: number, trading: boolean) {
  const [side, setSide] = useState<Side>("long");
  const [kind, setKind] = useState<OrderKind>("market");
  const [size, setSize] = useState(1000);
  const [lev, setLev] = useState(5);
  const [limit, setLimit] = useState("");
  const max = Math.max(100, Math.min(50_000, Math.floor(((equity * 1e6 * lev) / (mark ?? 100_000)) * 0.95 / 10) * 10));
  const n = Math.min(size, max);
  const limitMicro = Math.round(Number(limit) * 1e6);
  const ok = trading && !!mark && n >= 1 && (kind === "market" || limitMicro > 0);
  const order: PerpOrder = { side, kind, size: n, leverage: lev, ...(kind === "limit" ? { limit: limitMicro } : {}) };
  return {
    order, ok, max, limit, setSide, setSize, setLev, setLimit,
    setKind: (k: OrderKind) => {
      setKind(k);
      if (k === "limit" && !limit && mark) setLimit(px(mark));
    },
  };
}
type TicketState = ReturnType<typeof useTicket>;

function Ticket({ t, round, open, close, details, detailed }: { t: TicketState; round: Round; open: boolean; close: () => void; details: () => void; detailed: boolean }) {
  const { side, kind, size, leverage } = t.order;
  return (
    <aside className={`tk4 ${open ? "up4" : ""}`} aria-label="New order">
      <button type="button" className="tk-x" aria-label="Close" onClick={close}>×</button>
      <Switch id="tk-side" label="Side" className="side" value={side} onChange={t.setSide} options={[["long", "Long"], ["short", "Short"]]} />
      <div className="tk-box">
        <label htmlFor="tk-size">Size</label>
        <span className="tk-size"><input id="tk-size" inputMode="numeric" value={size.toLocaleString("en-US")} onChange={(e) => t.setSize(Number(e.target.value.replace(/[^0-9]/g, "")))} /><i>XLM</i></span>
        <Slide label="Size" min={10} max={t.max} step={10} value={size} onChange={t.setSize} />
      </div>
      <div className="tk-box">
        <label htmlFor="tk-lev">Leverage</label><b className="tk-lev">{leverage}×</b>
        <div className="tk-range">
          <Slide id="tk-lev" label="Leverage" min={1} max={MAX_LEVERAGE} step={1} value={leverage} onChange={t.setLev} />
          <span className="tk-ends" aria-hidden="true"><i>1×</i><i>{MAX_LEVERAGE}×</i></span>
        </div>
      </div>
      <div className="tk-kind">
        <Switch id="tk-kind" label="Order type" className="text" value={kind} onChange={t.setKind} options={[["market", "Market"], ["limit", "Limit"]]} />
        {kind === "limit" && <input className="tk-limit" inputMode="decimal" aria-label="Limit price in dollars" value={t.limit} onChange={(e) => t.setLimit(e.target.value)} />}
      </div>
      <div className="tk-go">
        <Btn className={`btn4 xl go ${side}`} disabled={!t.ok || round.waits} onClick={() => { round.order(t.order); close(); }}>{round.waits ? "Waits for this match" : orderText(t.order)}</Btn>
        <Btn className="btn4 more" aria-expanded={detailed} onClick={details}>Details</Btn>
      </div>
      <Resting orders={round.account?.openOrders ?? []} cancel={round.cancel} />
    </aside>
  );
}

const PRESETS = [1, 2, 5, 10];

/** Everything about this order and this round that is not needed to press the button. */
function Details({ t, round, mark, equity, prices, close }: { t: TicketState; round: Round; mark: number | null; equity: number; prices: Price[]; close: () => void }) {
  const now = useNow();
  useEscape(close);
  const { order } = t;
  const at = order.limit ?? mark ?? 0;
  const value = (order.size * at) / 1e6;
  const held = round.account?.position ?? 0;
  const next = held + (order.side === "long" ? order.size : -order.size);
  const liq = (pos: number) => {
    const p = mark && liquidationPrice(pos, equity * 1e6, mark);
    return p ? `$${px(p)}` : "None";
  };
  const vs = prices.map((p) => p.micro);
  const ends = round.state?.tradingEndsAt;
  const root = round.state?.stateRoot;
  const funding = round.batch?.record.funding_rate ?? 0;
  const rows: ([string, string] | null)[] = [
    ["Value", `$${money(value)}`],
    ["Margin", `$${money(value / order.leverage)}`],
    ["Liquidation", held ? `${liq(held)} → ${liq(next)}` : liq(next)],
    null,
    ["Open", vs.length ? px(vs[0]) : "…"],
    ["High", vs.length ? px(Math.max(...vs)) : "…"],
    ["Low", vs.length ? px(Math.min(...vs)) : "…"],
    ["Oracle", prices.length ? ago(prices.at(-1)!.t) : "…"],
    null,
    ["Funding", funding ? (funding / 1e6).toFixed(6) : "0"],
    ["Round ends", ends ? clock(ends - now / 1000) : "…"],
    ["State root", root ? short(root, 6, 6) : "…"],
  ];
  return (
    <motion.aside className="dt4" role="dialog" aria-label="Details" initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 40, transition: { duration: 0.14 } }} transition={SPRING}>
      <header><b>Details</b><button type="button" className="tk-x show" aria-label="Close" onClick={close}>×</button></header>
      <div className="pre4" role="group" aria-label="Leverage">
        {PRESETS.map((l) => <button key={l} type="button" aria-pressed={l === order.leverage} onClick={() => t.setLev(l)}>{l}×</button>)}
      </div>
      <dl>{rows.map((r, i) => (r ? <div key={r[0]}><dt>{r[0]}</dt><dd title={r[0] === "State root" ? root ?? "" : undefined}>{r[1]}</dd></div> : <hr key={i} />))}</dl>
    </motion.aside>
  );
}

function useEscape(close: () => void) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  });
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
  useEscape(close);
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
