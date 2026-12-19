import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Buffer } from "buffer";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Keypair } from "@stellar/stellar-sdk";
import {
  PriceFeed,
  SequencerClient,
  SequencerError,
  SessionHub,
  balances,
  buyTestUsdc,
  friendbot,
  keypairSigner,
  priceToMicro,
  type AccountMsg,
  type BatchRecord,
  type MarketState,
  type OrderKind,
  type PerpOrder,
  type PricePoint,
  type PrivateEvent,
  type SequencerStatus,
  type ServerMsg,
  type Side,
} from "@lathra/sdk";
import { ErrorState, Ext, Loading, StateCard, Tray } from "../components/Ui";
import { Obj } from "../components/Art";
import { ActionDock, Segmented } from "../components/Kit";
import type { Async } from "../lib/useAsync";
import { NET, SEQUENCER_URL, accountUrl, contractUrl, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { ago, short, utc } from "../lib/format";
import { AnimatePresence, Btn, EASE, Indicator, SPRING, TapButton, motion, useGroupId, usePulse, useReducedMotion } from "../motion/kit";

/** Rows that arrive (fills, open orders) slide in; rows that leave fade out. No offset under reduced motion. */
const itemIn = (reduce: boolean | null) => ({
  initial: { opacity: 0, y: reduce ? 0 : 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, transition: { duration: 0.12 } },
  transition: { duration: 0.2, ease: EASE },
});

const seq = new SequencerClient(SEQUENCER_URL);
const DECIMALS = 14;
const usd = (micro: number, digits = 2) =>
  (micro / 1e6).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const px = (micro: number) => (micro / 1e6).toFixed(5);

let feedP: Promise<PriceFeed> | null = null;
const feed = () => (feedP ??= PriceFeed.connect(NET));

/** A testnet burner key kept in this browser only (two browsers = two traders). */
function useBurner() {
  const [kp] = useState(() => {
    const saved = localStorage.getItem("lathra.burner");
    if (saved) return Keypair.fromSecret(saved);
    const k = Keypair.random();
    localStorage.setItem("lathra.burner", k.secret());
    return k;
  });
  return kp;
}

type SeqState = { kind: "loading" } | { kind: "ready"; s: SequencerStatus } | { kind: "setup"; reason: string } | { kind: "down"; reason: string };

function useSequencer(): SeqState {
  const [st, setSt] = useState<SeqState>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    seq
      .status()
      .then((s) => live && setSt(s.ready ? { kind: "ready", s } : { kind: "setup", reason: s.reason ?? "not attested" }))
      .catch((e: SequencerError) => live && setSt({ kind: "down", reason: e.message }));
    return () => {
      live = false;
    };
  }, []);
  return st;
}

// ------------------------------------------------------------ chart

/** Price with its decimals faded after the 4th (w131 take). */
function Px({ micro, big }: { micro: number; big?: boolean }) {
  const t = px(micro);
  return <span className={big ? "px big" : "px"}>{t.slice(0, -1)}<span className="faded">{t.slice(-1)}</span></span>;
}

const hhmm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);

function PriceChart({ points }: { points: PricePoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const data = useMemo(() => [...points].reverse().map((p) => ({ t: Number(p.timestamp), v: priceToMicro(p.price, DECIMALS) })), [points]);
  if (data.length < 2) return <StateCard kind="empty" art="feat-oracle" title="Not enough oracle history yet">Reflector keeps one record every 5 minutes; the chart draws from the second one.</StateCard>;
  const W = 1000, H = 400;
  const lo = Math.min(...data.map((d) => d.v)), hi = Math.max(...data.map((d) => d.v));
  const pad = Math.max(1, (hi - lo) * 0.18);
  const y0 = lo - pad, y1 = hi + pad;
  const y = (v: number) => H * (1 - (v - y0) / (y1 - y0));
  const x = (i: number) => (i / (data.length - 1)) * W;
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.v).toFixed(1)}`).join("");
  const h = hover ?? data.length - 1;
  const lastV = data[data.length - 1].v;
  const ticks = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * (i + 0.5)) / 5);
  const xt = [0, Math.round((data.length - 1) / 3), Math.round(((data.length - 1) * 2) / 3), data.length - 1];
  const o = data[0].v, c = lastV;
  return (
    <>
      <div className="toolbar" aria-label="Chart settings">
        <span className="tf on">5m</span>
        <span className="dim">Reflector XLM/USD · {data.length} records</span>
        <span className="ohlc" aria-label="Range of the shown records">
          <span>O <b>{px(o)}</b></span><span>H <b>{px(hi)}</b></span><span>L <b>{px(lo)}</b></span><span>C <b className={c >= o ? "up" : "down"}>{px(c)}</b></span>
        </span>
      </div>
      <div className="chart">
        <div className="chart-plot">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Reflector XLM/USD, ${data.length} records from ${utc(data[0].t)} to ${utc(data[data.length - 1].t)}`}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              setHover(Math.max(0, Math.min(data.length - 1, Math.round(((e.clientX - r.left) / r.width) * (data.length - 1)))));
            }}
          >
            <defs>
              <linearGradient id="fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="var(--accent)" stopOpacity="0.28" />
                <stop offset="1" stopColor="#7a2cff" stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((v) => <line key={v} x1="0" x2={W} y1={y(v)} y2={y(v)} className="grid" />)}
            {xt.map((i) => <line key={`x${i}`} x1={x(i)} x2={x(i)} y1="0" y2={H} className="grid" />)}
            <path d={`${line}L${W},${H}L0,${H}Z`} fill="url(#fill)" />
            <path d={line} fill="none" stroke="var(--accent-hi)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <line x1="0" x2={W} y1={y(lastV)} y2={y(lastV)} className="last" />
            {hover != null && <line x1={x(h)} x2={x(h)} y1="0" y2={H} className="cross" />}
            {hover != null && <line x1="0" x2={W} y1={y(data[h].v)} y2={y(data[h].v)} className="cross" />}
          </svg>
          <span className="chart-dot" style={{ left: `${(x(h) / W) * 100}%`, top: `${(y(data[h].v) / H) * 100}%` }} aria-hidden="true" />
          {hover != null && (
            <span className="chart-tip" style={{ left: `${Math.min(88, Math.max(12, (x(h) / W) * 100))}%`, top: `${(y(data[h].v) / H) * 100}%` }} aria-hidden="true">
              <b>{px(data[h].v)}</b><span className="dim">{utc(data[h].t).slice(5, 16)}</span>
            </span>
          )}
        </div>
        <div className="chart-y" aria-hidden="true">
          {ticks.map((v) => <span key={v} style={{ top: `${(y(v) / H) * 100}%` }}>{px(v)}</span>)}
          <span className="flag" style={{ top: `${(y(lastV) / H) * 100}%` }}>{px(lastV)}</span>
        </div>
        <div className="chart-x" aria-hidden="true">
          {xt.map((i) => <span key={i} style={{ left: `${Math.min(94, Math.max(6, (x(i) / W) * 100))}%` }}>{hhmm(data[i].t)}</span>)}
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------ order ticket

function Ticket(props: { side: Side; setSide: (s: Side) => void; markMicro: number | null; enabled: boolean; blocked: string | null; onSubmit: (o: PerpOrder) => void; sent: string | null; usdc: string | null | undefined }) {
  const { side, setSide } = props;
  const [kind, setKind] = useState<OrderKind>("market");
  const [size, setSize] = useState("250");
  const [limit, setLimit] = useState("");
  const [lev, setLev] = useState(5);
  const levGroup = useGroupId("lev");
  const reduce = useReducedMotion();
  const sz = Number(size);
  const limitMicro = Math.round(Number(limit) * 1e6);
  const ref = kind === "limit" && limitMicro > 0 ? limitMicro : props.markMicro;
  const notional = ref && sz > 0 ? sz * ref : null;
  const valid = Number.isInteger(sz) && sz >= 1 && sz <= 50_000 && (kind === "market" || limitMicro > 0);
  return (
    <div className="ticket">
      <div className="tk-chips" aria-label="Margin mode">
        <span className="tk-chip">USDC margin</span>
        <span className="tk-chip">{lev}x</span>
        <span className="tk-chip">batch auction</span>
      </div>
      <Segmented<OrderKind> label="Order type" size="sm" value={kind} onChange={setKind} options={[{ v: "market", label: "Market" }, { v: "limit", label: "Limit" }]} />
      <Segmented<Side> label="Side" tone value={side} onChange={setSide} options={[{ v: "long", label: "Buy / Long", tone: "long" }, { v: "short", label: "Sell / Short", tone: "short" }]} />
      <div className="tk-row"><span>Available to trade</span><b>{props.usdc === undefined ? "…" : props.usdc === null ? "no USDC yet" : `${Number(props.usdc).toFixed(2)} USDC`}</b></div>
      <label className="field">
        <span className="input-wrap"><span className="pre">Size</span><input className="mono" inputMode="numeric" aria-label="Size in XLM" value={size} onChange={(e) => setSize(e.target.value.replace(/[^0-9]/g, ""))} /><span className="unit">XLM</span></span>
      </label>
      {kind === "limit" && (
        <label className="field">
          <span className="label">Limit price</span>
          <span className="input-wrap"><input className="mono" inputMode="decimal" placeholder={props.markMicro ? px(props.markMicro) : "0.00000"} value={limit} onChange={(e) => setLimit(e.target.value)} /><span className="unit">USD</span></span>
        </label>
      )}
      <div className="field">
        <label className="label" htmlFor="lev">Leverage <b className="mono">{lev}x</b></label>
        <input id="lev" type="range" min={1} max={10} step={1} value={lev} onChange={(e) => setLev(Number(e.target.value))} aria-valuetext={`${lev}x`} />
        <div className="lev-chips" role="group" aria-label="Leverage presets">
          {[1, 2, 5, 10].map((l) => (
            <TapButton key={l} type="button" className={l === lev ? "on" : ""} aria-pressed={l === lev} onClick={() => setLev(l)}>{l === lev && <Indicator group={levGroup} />}{l}x</TapButton>
          ))}
        </div>
      </div>
      <dl className="kv tight fee-rows">
        <div className="kv-row"><dt>Notional</dt><dd className="mono">{notional ? `${usd(notional)} USD` : "—"}</dd></div>
        <div className="kv-row"><dt>Initial margin</dt><dd className="mono">{notional ? `${usd(notional / lev)} USDC` : "—"}</dd></div>
        <div className="kv-row"><dt>Fill price</dt><dd className="mono">batch clearing</dd></div>
      </dl>
      <Btn
        className={`btn wide ${side === "long" ? "go-long" : "go-short"}`}
        disabled={!props.enabled || !valid}
        onClick={() => props.onSubmit({ side, kind, size: sz, leverage: lev, ...(kind === "limit" ? { limit: limitMicro } : {}) })}
      >
        {props.enabled ? `Seal and send ${side}` : side === "long" ? "Long: waiting for the enclave" : "Short: waiting for the enclave"}
      </Btn>
      {props.blocked && (
        <div className="blocked" role="status">
          <Obj name="setup" size={40} alt="" />
          <span>{props.blocked}</span>
        </div>
      )}
      <AnimatePresence mode="wait" initial={false}>
        {props.sent && <motion.p key={props.sent} className="mono small sealed" aria-live="polite" initial={{ opacity: 0, y: reduce ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING}>{props.sent}</motion.p>}
      </AnimatePresence>
    </div>
  );
}

// ------------------------------------------------------------ wallet

type Bal = Async<{ xlm: string; usdc: string | null } | null>;

function useBalance(kp: Keypair) {
  const [tick, setTick] = useState(0);
  const bal = useAsync(() => balances(kp.publicKey()).catch((e) => {
    if (/404|not found/i.test(String((e as Error).message))) return null;
    throw e;
  }), [tick]);
  return { bal, refresh: () => setTick((t) => t + 1) };
}

function Wallet({ kp, bal, refresh }: { kp: Keypair; bal: Bal; refresh: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);
  async function run(label: string, f: () => Promise<{ text: string; tx?: string }>) {
    setBusy(label);
    setMsg(null);
    try {
      const r = await f();
      setMsg({ ok: true, ...r });
      refresh();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }
  const b = bal.data;
  return (
    <Tray title="Your testnet wallet" art="feat-deposit" end={<span className="chip plain">burner, this browser</span>}>
      <dl className="kv tight">
        <div className="kv-row"><dt>Address</dt><dd><a className="mono" href={accountUrl(NET, kp.publicKey())} target="_blank" rel="noreferrer">{short(kp.publicKey(), 8, 6)}</a></dd></div>
        <div className="kv-row"><dt>XLM</dt><dd className="mono">{bal.loading ? "…" : b ? Number(b.xlm).toFixed(2) : "not funded"}</dd></div>
        <div className="kv-row"><dt>USDC (margin)</dt><dd className="mono">{bal.loading ? "…" : b?.usdc != null ? Number(b.usdc).toFixed(2) : "no trustline"}</dd></div>
      </dl>
      {bal.error && <ErrorState error={bal.error} retry={refresh} />}
      <div className="row-btns">
        {!b && <Btn className="btn small" disabled={!!busy} onClick={() => run("fund", async () => { await friendbot(NET, kp.publicKey()); return { text: "Funded with 10,000 testnet XLM by friendbot." }; })}>{busy === "fund" ? "Funding…" : "Fund with friendbot"}</Btn>}
        {b && (
          <Btn className="btn small" disabled={!!busy} onClick={() => run("usdc", async () => {
            const r = await buyTestUsdc(NET, kp, "50");
            return { text: `Swapped 50 XLM for USDC on the testnet DEX. Balance ${Number(r.received).toFixed(2)} USDC.`, tx: r.txHash };
          })}>{busy === "usdc" ? "Swapping on the DEX…" : "Swap 50 XLM for test USDC"}</Btn>
        )}
      </div>
      {msg && (
        <p className={`small ${msg.ok ? "muted" : "bad-text"}`} role={msg.ok ? "status" : "alert"}>
          {msg.text} {msg.tx && <a className="mono" href={txUrl(NET, msg.tx)} target="_blank" rel="noreferrer">{short(msg.tx, 8, 6)}</a>}
        </p>
      )}
    </Tray>
  );
}

// ------------------------------------------------------------ market lifecycle (needs the attested sequencer)

function OpenMarket({ kp }: { kp: Keypair }) {
  const nav = useNavigate();
  const [other, setOther] = useState("");
  const [margin, setMargin] = useState("25");
  const [step, setStep] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function start() {
    setErr(null);
    try {
      const stake = BigInt(Math.round(Number(margin) * 1e7));
      if (stake <= 0n) throw new Error("margin must be more than 0 USDC");
      setStep("Asking the enclave for a market…");
      const m = await seq.createMarket([kp.publicKey(), other.trim()], stake);
      setStep("Opening the session on SessionHub (USDC, Reflector XLM/USD)…");
      const hub = await SessionHub.connect(NET, keypairSigner(kp, NET.passphrase));
      const opened = await hub.openSession(kp.publicKey(), {
        enclave: m.enclaveKey,
        token: m.token,
        players: m.traders,
        stake,
        beaconRound: BigInt(m.beaconRound),
        seedCommitment: m.seedCommitment,
        timeoutSecs: m.timeoutSecs,
        oracle: m.oracle,
      });
      await seq.bindSession(m.marketId, opened.result);
      setStep("Depositing your USDC margin…");
      await hub.deposit(opened.result, kp.publicKey());
      nav(`/trade/${m.marketId}`);
    } catch (e) {
      setErr((e as Error).message);
      setStep(null);
    }
  }
  return (
    <Tray title="Open a private market" art="feat-order" foot={<span>Send the market link to the other trader; they deposit from their own browser.</span>}>
      <div className="form">
        <label className="field"><span className="label">Other trader's address (their burner)</span>
          <input className="mono" value={other} onChange={(e) => setOther(e.target.value)} placeholder="G…" /></label>
        <label className="field"><span className="label">Margin per trader</span>
          <span className="input-wrap"><input className="mono" inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} /><span className="unit">USDC</span></span></label>
        <div className="row-btns">
          <Btn className="btn primary" disabled={!!step || !other.trim().startsWith("G")} onClick={start}>Open session and deposit</Btn>
          {step && <span className="muted small" role="status">{step}</span>}
        </div>
        {err && <p className="bad-text small mono" role="alert">{err}</p>}
      </div>
    </Tray>
  );
}

function Unavailable({ st }: { st: Extract<SeqState, { kind: "setup" | "down" }> }) {
  return (
    <StateCard kind="setup" art="setup" title={st.kind === "down" ? "No sequencer is reachable" : "The sequencer has no TDX quote"} role="status">
      <div className="st-err">{st.reason}</div>
      <p style={{ marginTop: 8 }}>
        Orders are sealed to a key that exists only inside an attested Intel TDX enclave. The sequencer refuses to start a
        market anywhere else: no mock enclave, no dev mode.
      </p>
      <ol className="needs">
        <li><span>1</span>A Phala Cloud account and API key<span className="chip warn">missing</span></li>
        <li><span>2</span>One TDX CVM running <code>deploy/phala/docker-compose.yml</code><span className="chip plain">waits on 1</span></li>
        <li><span>3</span><code>allow_measurement</code> + <code>register_enclave</code> on SessionHub<span className="chip plain">waits on 2</span></li>
      </ol>
      <p style={{ marginTop: 10 }}>The oracle chart, the wallet and USDC on this page are live; so is the <Link to="/explorer">explorer</Link>.</p>
    </StateCard>
  );
}

/** Deposit (each trader) and settle (anyone) are ordinary Soroban calls from this browser. */
function MarketActions({ kp, state, me }: { kp: Keypair; state: MarketState; me: number }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);
  async function run(label: string, f: (hub: SessionHub) => Promise<{ text: string; tx: string }>) {
    setBusy(label);
    setMsg(null);
    try {
      const hub = await SessionHub.connect(NET, keypairSigner(kp, NET.passphrase));
      setMsg({ ok: true, ...(await f(hub)) });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }
  const s = state.settlement;
  return (
    <div className="row-btns" style={{ marginTop: 12 }}>
      {me >= 0 && state.phase === "awaiting-deposits" && state.sessionId && !state.deposited[me] && (
        <Btn className="btn primary" disabled={!!busy} onClick={() => run("deposit", async (hub) => {
          const r = await hub.deposit(BigInt(state.sessionId!), kp.publicKey());
          return { text: "Margin deposited.", tx: r.txHash };
        })}>{busy ? "Depositing…" : `Deposit ${(Number(state.stake) / 1e7).toFixed(2)} USDC margin`}</Btn>
      )}
      {s && (
        <Btn className="btn primary" disabled={!!busy} onClick={() => run("settle", async (hub) => {
          const r = await hub.settle({
            id: BigInt(s.sessionId), payouts: s.payouts.map(BigInt), stateRoot: s.stateRoot, nonce: BigInt(s.nonce),
            deadline: BigInt(s.deadline), mark: { price: BigInt(s.mark.price), timestamp: BigInt(s.mark.timestamp) },
            signature: s.signature, pqSignature: s.pqSignature,
          });
          return { text: "Settled: SessionHub checked the TDX-attested ed25519 and ML-DSA-65 signatures and the Reflector price, then paid out.", tx: r.txHash };
        })}>{busy ? "Settling…" : "Submit the signed settlement"}</Btn>
      )}
      {msg && (
        <p className={`small ${msg.ok ? "muted" : "bad-text"}`} role={msg.ok ? "status" : "alert"}>
          {msg.text} {msg.tx && <a className="mono" href={txUrl(NET, msg.tx)} target="_blank" rel="noreferrer">{short(msg.tx, 8, 6)}</a>}
        </p>
      )}
    </div>
  );
}

// ------------------------------------------------------------ live market (two browsers)

function useMarket(kp: Keypair, marketId: string | undefined, orderKey: string | undefined) {
  const [state, setState] = useState<MarketState | null>(null);
  const [account, setAccount] = useState<AccountMsg | null>(null);
  const [events, setEvents] = useState<PrivateEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const conn = useRef<ReturnType<SequencerClient["connect"]> | null>(null);
  useEffect(() => {
    if (!marketId || !orderKey) return;
    const c = seq.connect(marketId, kp.publicKey(), orderKey, (m) => Buffer.from(kp.sign(Buffer.from(m, "utf8"))).toString("hex"), (m: ServerMsg) => {
      if (m.type === "welcome" || m.type === "state" || m.type === "settlement") setState(m.state);
      else if (m.type === "batch") setState((s) => (s ? { ...s, batches: [m.batch, ...s.batches].slice(0, 50), checkpoint: m.checkpoint } : s));
      else if (m.type === "account") {
        setAccount(m);
        if (m.events.length) setEvents((e) => [...m.events, ...e].slice(0, 100));
      } else if (m.type === "accepted") setSent(`Order #${m.order} accepted inside the enclave; it trades in the next batch.`);
      else if (m.type === "error") setError(m.message);
    });
    conn.current = c;
    return () => c.close();
  }, [kp, marketId, orderKey]);
  return {
    state, account, events, error, sent,
    submit: (o: PerpOrder) => {
      setSent("Sealing with X25519 + ChaCha20-Poly1305 and sending ciphertext…");
      conn.current?.order(o);
    },
    cancel: (id: number) => conn.current?.cancel(id),
  };
}

function EmptyRow({ cols, children }: { cols: number; children: ReactNode }) {
  return <tr className="empty-row"><td colSpan={cols}>{children}</td></tr>;
}

function Tape({ batches, ready }: { batches: BatchRecord[]; ready: boolean }) {
  return (
    <div className="table-scroll">
      <table className="t">
        <thead><tr><th>Batch</th><th className="num">Oracle mark</th><th>Oracle time</th><th>drand round</th><th className="num">Clearing price</th><th>Funding</th><th>Liquidated</th><th>State root</th></tr></thead>
        <tbody>
          {!batches.length ? (
            <EmptyRow cols={8}>
              <StateCard kind={ready ? "empty" : "setup"} art="empty-tape" title="No batches yet">
                <p>Each batch publishes the oracle price it used, the drand round that ordered it and its clearing price. Never sizes or sides.{ready ? "" : " Batches run only inside an attested enclave."}</p>
              </StateCard>
            </EmptyRow>
          ) : batches.map((b) => (
            <tr key={b.batch}>
              <td className="mono">#{b.batch}</td>
              <td className="num mono">{px(b.mark_micro)}</td>
              <td className="mono dim">{utc(b.mark.timestamp).slice(11, 19)}</td>
              <td className="mono">{b.drand_round}</td>
              <td className="num mono">{b.cleared ? px(b.clearing_price!) : <span className="dim">no cross</span>}</td>
              <td className="mono">{b.funding_rate ? `${b.funding_rate > 0 ? "longs pay" : "shorts pay"} ${Math.abs(b.funding_rate)} µUSD/XLM` : "0"}</td>
              <td className="mono">{b.liquidated.length ? b.liquidated.map((t) => `trader ${t + 1}`).join(", ") : "none"}</td>
              <td className="mono">{short(b.state_root, 8, 4)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Position({ a, mark, ready }: { a: AccountMsg | null; mark: number | null; ready: boolean }) {
  const m = a ? a.markMicro ?? mark : null;
  const entry = a?.position ? Math.abs(a.cost / a.position) : null;
  const pnl = a && m != null ? a.position * m - a.cost : null;
  const eq = a && pnl != null ? a.cash + pnl : null;
  return (
    <div className="table-scroll">
      <table className="t">
        <thead><tr><th>Market</th><th className="num">Size</th><th className="num">Entry</th><th className="num">Mark</th><th className="num">Equity</th><th className="num">Unrealized PnL</th><th className="num">Cash</th></tr></thead>
        <tbody>
          {!a || a.position === 0 ? (
            <EmptyRow cols={7}>
              <StateCard kind={ready ? "empty" : "setup"} art="empty-positions" title="No open position">
                <p>Your position, margin and PnL appear here, decrypted by the enclave for your socket alone.{a ? ` Cash: ${usd(a.cash)} USDC.` : ""}</p>
              </StateCard>
            </EmptyRow>
          ) : (
            <tr>
              <td><span className="two"><b>XLM-PERP</b><small className={a.position > 0 ? "long-text" : "short-text"}>{a.position > 0 ? "Long" : "Short"}</small></span></td>
              <td className={`num mono ${a.position > 0 ? "long-text" : "short-text"}`}>{Math.abs(a.position)} XLM</td>
              <td className="num mono">{entry ? px(entry) : "—"}</td>
              <td className="num mono">{m != null ? px(m) : "—"}</td>
              <td className="num mono">{eq != null ? `${usd(eq)} USDC` : "—"}</td>
              <td className={`num mono ${pnl == null ? "" : pnl >= 0 ? "up" : "down"}`}>{pnl != null ? `${pnl >= 0 ? "+" : ""}${usd(pnl)}` : "—"}</td>
              <td className="num mono">{usd(a.cash)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Orders({ a, ready, cancel }: { a: AccountMsg | null; ready: boolean; cancel: (id: number) => void }) {
  const rowIn = itemIn(useReducedMotion());
  return (
    <div className="table-scroll">
      <table className="t">
        <thead><tr><th>Order</th><th>Side</th><th>Type</th><th className="num">Filled / size</th><th className="num">Limit</th><th className="num">Leverage</th><th /></tr></thead>
        <tbody>
          {!a?.openOrders.length ? (
            <EmptyRow cols={7}>
              <StateCard kind={ready ? "empty" : "setup"} art="empty-orders" title="No open orders">
                <p>Limit orders rest inside the enclave until they cross or you cancel them. Nobody else can see them.</p>
              </StateCard>
            </EmptyRow>
          ) : (
            <AnimatePresence initial={false}>
              {a.openOrders.map((o) => (
                <motion.tr layout="position" key={o.id} {...rowIn}>
                  <td className="mono">#{o.id}</td>
                  <td className={o.order.side === "long" ? "long-text" : "short-text"}>{o.order.side}</td>
                  <td>{o.order.kind}</td>
                  <td className="num mono">{o.order.size - o.remaining}/{o.order.size} XLM</td>
                  <td className="num mono">{o.order.kind === "limit" ? px(o.order.limit!) : "—"}</td>
                  <td className="num mono">{o.order.leverage}x</td>
                  <td className="num"><Btn className="btn tiny" onClick={() => cancel(o.id)}>Cancel</Btn></td>
                </motion.tr>
              ))}
            </AnimatePresence>
          )}
        </tbody>
      </table>
    </div>
  );
}

function Events({ events, ready }: { events: PrivateEvent[]; ready: boolean }) {
  const rowIn = itemIn(useReducedMotion());
  return (
    <div className="table-scroll">
      <table className="t">
        <thead><tr><th>Batch</th><th>Event</th><th>Order</th><th className="num">Size</th><th className="num">Price</th></tr></thead>
        <tbody>
          {!events.length ? (
            <EmptyRow cols={5}>
              <StateCard kind={ready ? "empty" : "setup"} art="empty-fills" title="No fills yet">
                <p>Fills, rejections and liquidations are sent to you alone, over your authenticated socket.</p>
              </StateCard>
            </EmptyRow>
          ) : (
            <AnimatePresence initial={false}>
              {events.map((e, i) => (
                <motion.tr layout="position" key={events.length - i} {...rowIn}>
                  <td className="mono">#{e.batch}</td>
                  <td>
                    {e.type === "fill" && <span className={e.side === "long" ? "long-text" : "short-text"}>fill · {e.side}</span>}
                    {e.type === "rejected" && <span className="bad-text">rejected · {e.reason}</span>}
                    {e.type === "expired" && <span className="dim">expired · {e.unfilled} XLM unfilled</span>}
                    {e.type === "liquidated" && <span className="bad-text">liquidated</span>}
                    {e.type === "deleveraged" && <span className="dim">auto-deleveraged</span>}
                  </td>
                  <td className="mono">{"order" in e ? `#${e.order}` : "—"}</td>
                  <td className="num mono">{e.type === "fill" || e.type === "liquidated" || e.type === "deleveraged" ? `${Math.abs(e.size)} XLM` : "—"}</td>
                  <td className="num mono">{e.type === "fill" ? px(e.price) : e.type === "liquidated" || e.type === "deleveraged" ? px(e.mark) : "—"}</td>
                </motion.tr>
              ))}
            </AnimatePresence>
          )}
        </tbody>
      </table>
    </div>
  );
}

const SEEN: [string, string, string[]][] = [
  ["The order", "Side, size, limit and leverage are sealed in the browser to the enclave's X25519 order key (X25519 + HKDF-SHA256 + ChaCha20-Poly1305), bound to this market and your address. The network, the host and the cloud see only {eph, nonce, ct}.", ["enclave"]],
  ["The order key", "Committed in the TDX quote's report_data[32..64]; the ed25519 and ML-DSA-65 settlement keys sit in report_data[0..32], checked by SessionHub on chain.", ["everyone"]],
  ["Your account", "Position, cost and cash live as tfhe-rs FheInt64 ciphertexts inside the enclave (experimental); it decrypts them for your authenticated socket only.", ["you", "enclave"]],
  ["Each batch", "Oracle price and time, the drand round, whether it cleared and at what price, funding, and which traders were liquidated.", ["everyone"]],
  ["Settlement", "Each trader's payout. Sizes and PnL become public only here, as a sum.", ["everyone"]],
];

function Seen() {
  return (
    <>
      <div className="seen-head">
        <Obj name="seen-veil" size={72} alt="" />
        <p>What leaves your browser when you trade, and who can read it.</p>
      </div>
      <div className="table-scroll">
        <table className="t seen-table">
          <thead><tr><th>What</th><th>How it travels</th><th>Readable by</th></tr></thead>
          <tbody>
            {SEEN.map(([what, how, who]) => (
              <tr key={what}>
                <td>{what}</td>
                <td>{how}</td>
                <td><span className="who">{who.map((w) => <span key={w} className={`chip ${w === "everyone" ? "plain" : "hot"}`}>{w}</span>)}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ------------------------------------------------------------ sealed book (middle column, where a public book would be)

const ROWS = Array.from({ length: 9 });

/** Hyperliquid's book column, sealed: the ladder is there but carries no numbers (w41 hatch); the spread row is the real oracle mark. */
function SealedBook({ batches, ready, markMicro }: { batches: BatchRecord[]; ready: boolean; markMicro: number | null }) {
  const [tab, setTab] = useState<"book" | "batches">("book");
  return (
    <section className="tray book-tray" aria-label="Order book">
      <div className="panel-tabs" role="tablist" aria-label="Book">
        <button role="tab" aria-selected={tab === "book"} className={tab === "book" ? "on" : ""} onClick={() => setTab("book")}>Order book</button>
        <button role="tab" aria-selected={tab === "batches"} className={tab === "batches" ? "on" : ""} onClick={() => setTab("batches")}>Batches</button>
        <span className="end"><span className="chip hot">sealed</span></span>
      </div>
      {tab === "book" ? (
        <div className="book">
          <div className="book-cols" aria-hidden="true"><span>Price</span><span>Size</span><span>Total</span></div>
          <div className="ladder asks" aria-hidden="true">{ROWS.map((_, i) => <i key={i} style={{ ["--w" as string]: "100%" }} />)}</div>
          <div className="spread" role="status" aria-label="Oracle mark price">
            <b className="mono">{markMicro ? <Px micro={markMicro} /> : "…"}</b>
            <span>oracle mark · no spread shown</span>
          </div>
          <div className="ladder bids" aria-hidden="true">{ROWS.map((_, i) => <i key={i} style={{ ["--w" as string]: "100%" }} />)}</div>
          <div className="book-seal">
            <Obj name="feat-order" size={44} alt="" />
            <span><b>No public book, by design</b>Orders are sealed to the enclave. Each batch clears at one uniform price against the oracle.</span>
          </div>
        </div>
      ) : batches.length ? (
        <ul className="batch-list">
          {batches.slice(0, 14).map((b) => (
            <li key={b.batch}><span>#{b.batch}</span><span>{b.cleared ? px(b.clearing_price!) : <span className="dim">no cross</span>}</span></li>
          ))}
        </ul>
      ) : (
        <StateCard kind={ready ? "empty" : "setup"} art="loading" title="No batch yet" center>
          <p>{ready ? "No batch has run in this market yet." : "Batches run only inside an attested enclave."}</p>
        </StateCard>
      )}
    </section>
  );
}

// ------------------------------------------------------------ page

export function Trade() {
  const kp = useBurner();
  const { marketId } = useParams();
  const st = useSequencer();
  const hist = useAsync(async () => (await feed()).history(20), []);
  const { bal, refresh } = useBalance(kp);
  const last = hist.data?.[0] ?? null;
  const markMicro = last ? priceToMicro(last.price, DECIMALS) : null;
  const first = hist.data?.[hist.data.length - 1] ?? null;
  const change = last && first ? (Number(last.price - first.price) / Number(first.price)) * 100 : null;
  const ready = st.kind === "ready";
  const live = useMarket(kp, ready ? marketId : undefined, ready ? st.s.orderKey : undefined);
  const me = live.state?.traders.indexOf(kp.publicKey()) ?? -1;
  const [tab, setTab] = useState<"position" | "orders" | "fills" | "tape" | "seen">("position");
  const tabGroup = useGroupId("acct-tab");
  const phasePulse = usePulse<HTMLSpanElement>(live.state?.phase);
  const [side, setSide] = useState<Side>("long");
  const ticketRef = useRef<HTMLElement>(null);
  const blocked =
    st.kind === "loading" ? "Checking the sequencer…"
    : st.kind !== "ready" ? "Trading opens when an attested enclave is running. See Market below."
    : !marketId ? "Open or join a market first."
    : live.state?.phase !== "trading" ? `Market is ${live.state?.phase ?? "connecting"}.`
    : me < 0 ? "This burner is not a trader of this market." : null;
  const toTicket = (s: Side) => {
    setSide(s);
    ticketRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  };
  const counts = { position: live.account?.position ? 1 : 0, orders: live.account?.openOrders.length ?? 0, fills: live.events.length, tape: live.state?.batches.length ?? 0 };

  return (
    <main className="trade-page">
      <div className="mkt" role="region" aria-label="Market">
        <div className="sym">
          <Obj name="head-trade" size={36} alt="" eager />
          <div><b>XLM-PERP <span className="chip hot">10x</span></b><span className="dim small">margined in USDC</span></div>
        </div>
        <div className="stat price"><span className="label" title="Reflector XLM/USD, the price SessionHub re-reads at settle">Mark</span><b className={change == null ? "" : change >= 0 ? "up" : "down"}>{markMicro ? <Px micro={markMicro} big /> : hist.error ? "unavailable" : "…"}</b></div>
        <div className="stat"><span className="label">{last && first ? `${Math.round(Number(last.timestamp - first.timestamp) / 60)}m change` : "Change"}</span><b className={change == null ? "" : change >= 0 ? "up" : "down"}>{change == null ? "…" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`}</b></div>
        <div className="stat"><span className="label">Oracle record</span><b>{last ? ago(Number(last.timestamp)) : "…"}</b></div>
        <div className="stat"><span className="label">Batch</span><b>every 60 s</b></div>
        <div className="stat"><span className="label">Book</span><b>sealed</b></div>
        <div className="stat"><span className="label">Settles on</span><b>Stellar testnet</b></div>
        <div className="end"><span className={`chip ${ready ? "ok" : st.kind === "loading" ? "plain" : "warn"}`}>{st.kind === "loading" ? "checking enclave" : ready ? "enclave attested" : "setup required"}</span></div>
      </div>

      <div className="term">
        <section className="tray chart-tray" aria-label="Price chart">
          <div className="panel-tabs">
            <span className="on">Chart</span>
            <span className="end dim small">XLM / USD oracle</span>
          </div>
          {hist.loading && <Loading rows={6} />}
          {hist.error && <ErrorState error={hist.error} retry={hist.reload} title="Could not read the Reflector feed" />}
          {hist.data && <PriceChart points={hist.data} />}
          <div className="chart-foot">
            <span>Reflector testnet feed</span>
            <Ext href={contractUrl(NET, NET.oracle)} className="mono">{short(NET.oracle, 4, 4)}</Ext>
            <span className="cf-long">the price SessionHub re-reads at settle</span>
          </div>
        </section>

        <SealedBook batches={live.state?.batches ?? []} ready={ready} markMicro={markMicro} />

        <aside className="tray ticket-tray" ref={ticketRef} id="ticket" aria-label="Order ticket">
          <div className="panel-tabs"><span className="on">Order</span><span className="end"><span className="chip plain">sealed to enclave</span></span></div>
          <Ticket side={side} setSide={setSide} markMicro={markMicro} enabled={!blocked} blocked={blocked} onSubmit={live.submit} sent={live.sent} usdc={bal.loading ? undefined : bal.data ? bal.data.usdc : null} />
        </aside>
      </div>

      <section className="tray acct" aria-label="Account">
        <div className="tabbar" role="tablist" aria-label="Account">
          {([["position", "Positions"], ["orders", "Open orders"], ["fills", "Fills"], ["tape", "Batch tape"], ["seen", "What the network sees"]] as const).map(([k, l]) => (
            <TapButton key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
              {tab === k && <Indicator group={tabGroup} />}{l}{k !== "seen" && <span className="n">{counts[k]}</span>}
            </TapButton>
          ))}
        </div>
        <div className="acct-body" role="tabpanel">
          {tab === "position" && <Position a={live.account} mark={markMicro} ready={ready} />}
          {tab === "orders" && <Orders a={live.account} ready={ready} cancel={live.cancel} />}
          {tab === "fills" && <Events events={live.events} ready={ready} />}
          {tab === "tape" && <Tape batches={live.state?.batches ?? []} ready={ready} />}
          {tab === "seen" && <Seen />}
        </div>
      </section>

      {live.error && <div className="banner bad" role="alert"><div className="ico">✕</div><div><h4>Sequencer</h4><p className="mono small">{live.error}</p></div></div>}

      <div className="lower">
        <Wallet kp={kp} bal={bal} refresh={refresh} />
        {st.kind === "loading" && <Tray title="Market" art="setup"><Loading rows={2} /></Tray>}
        {(st.kind === "setup" || st.kind === "down") && (
          <Tray title="Market" art="setup" end={<span className="chip warn">{st.kind === "down" ? "unreachable" : "not attested"}</span>} foot={<span className="mono">{SEQUENCER_URL}</span>} flush>
            <Unavailable st={st} />
          </Tray>
        )}
        {ready && !marketId && <OpenMarket kp={kp} />}
        {ready && marketId && (
          <Tray title={`Market ${marketId}`} art="feat-order" end={<span ref={phasePulse} className="chip plain">{live.state?.phase ?? "connecting"}</span>}>
            {live.state ? (
              <dl className="kv tight">
                <div className="kv-row"><dt>Session</dt><dd>{live.state.sessionId ? <Link className="mono" to={`/explorer/session/${live.state.sessionId}`}>#{live.state.sessionId}</Link> : "not opened"}</dd></div>
                <div className="kv-row"><dt>Deposits</dt><dd className="mono">{live.state.deposited.filter(Boolean).length}/{live.state.traders.length}</dd></div>
                <div className="kv-row"><dt>You</dt><dd className="mono">{me >= 0 ? `trader ${me + 1}` : "watching"}</dd></div>
                <div className="kv-row"><dt>Trading ends</dt><dd className="mono">{live.state.tradingEndsAt ? utc(live.state.tradingEndsAt) : "—"}</dd></div>
                <div className="kv-row"><dt>State root</dt><dd className="mono">{live.state.stateRoot ? short(live.state.stateRoot, 10, 6) : "—"}</dd></div>
              </dl>
            ) : <Loading rows={3} />}
            {live.state && <MarketActions kp={kp} state={live.state} me={me} />}
          </Tray>
        )}
      </div>

      <ActionDock label="Quick order">
        <div className="dock-mark"><span className="label">Mark</span><b className="mono">{markMicro ? px(markMicro) : "…"}</b></div>
        <TapButton className="dock-btn long" onClick={() => toTicket("long")}>Long</TapButton>
        <TapButton className="dock-btn short" onClick={() => toTicket("short")}>Short</TapButton>
      </ActionDock>
    </main>
  );
}
