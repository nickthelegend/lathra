import { useEffect, useMemo, useRef, useState } from "react";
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
import { Empty, ErrorState, Ext, Loading, SetupRequired, Tray } from "../components/Ui";
import { Art, More } from "../components/Art";
import { ActionDock, Segmented } from "../components/Kit";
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

function PriceChart({ points }: { points: PricePoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const data = useMemo(() => [...points].reverse().map((p) => ({ t: Number(p.timestamp), v: priceToMicro(p.price, DECIMALS) })), [points]);
  if (data.length < 2) return <Empty title="Not enough oracle history yet" art="oracle-prism">Reflector keeps one record every 5 minutes.</Empty>;
  const W = 720, H = 260, P = 8;
  const lo = Math.min(...data.map((d) => d.v)), hi = Math.max(...data.map((d) => d.v));
  const pad = Math.max(1, (hi - lo) * 0.12);
  const y = (v: number) => P + (H - 2 * P) * (1 - (v - (lo - pad)) / (hi - lo + 2 * pad));
  const x = (i: number) => (i / (data.length - 1)) * W;
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.v).toFixed(1)}`).join("");
  const h = hover ?? data.length - 1;
  return (
    <div className="chart">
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
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.32" />
            <stop offset="1" stopColor="#7a2cff" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} className="grid" />)}
        <path d={`${line}L${W},${H}L0,${H}Z`} fill="url(#fill)" />
        <path d={line} fill="none" stroke="var(--accent-text)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <line x1={x(h)} x2={x(h)} y1="0" y2={H} className="cross" />
        <line x1="0" x2={W} y1={y(data[h].v)} y2={y(data[h].v)} className="cross" />
      </svg>
      <span className="chart-dot" style={{ left: `${(x(h) / W) * 100}%`, top: `${(y(data[h].v) / H) * 100}%` }} aria-hidden="true" />
      <span className={`chart-flag mono ${x(h) / W > 0.8 ? "left" : ""}`} style={{ left: `${(x(h) / W) * 100}%`, top: `${(y(data[h].v) / H) * 100}%` }} aria-hidden="true">{px(data[h].v)}</span>
      <div className="chart-read mono">
        <span>{px(data[h].v)} USD</span>
        <span className="muted">{utc(data[h].t)}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------ order ticket

function Ticket(props: { side: Side; setSide: (s: Side) => void; markMicro: number | null; enabled: boolean; blocked: string | null; onSubmit: (o: PerpOrder) => void; sent: string | null }) {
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
      <label className="field">
        <span className="label">Size</span>
        <span className="input-wrap"><input className="mono" inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value.replace(/[^0-9]/g, ""))} /><span className="unit">XLM</span></span>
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
        Seal and send {side}
      </Btn>
      {props.blocked && <p className="muted small">{props.blocked}</p>}
      <AnimatePresence mode="wait" initial={false}>
        {props.sent && <motion.p key={props.sent} className="mono small sealed" aria-live="polite" initial={{ opacity: 0, y: reduce ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={SPRING}>{props.sent}</motion.p>}
      </AnimatePresence>
    </div>
  );
}

// ------------------------------------------------------------ wallet

function Wallet({ kp }: { kp: Keypair }) {
  const [tick, setTick] = useState(0);
  const bal = useAsync(() => balances(kp.publicKey()).catch((e) => {
    if (/404|not found/i.test(String((e as Error).message))) return null;
    throw e;
  }), [tick]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; tx?: string } | null>(null);
  async function run(label: string, f: () => Promise<{ text: string; tx?: string }>) {
    setBusy(label);
    setMsg(null);
    try {
      const r = await f();
      setMsg({ ok: true, ...r });
      setTick((t) => t + 1);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }
  const b = bal.data;
  return (
    <Tray title="Your testnet wallet" art={<More name="wallet-card" size={32} float={false} alt="" />} end={<span className="chip plain">burner, this browser</span>}>
      <dl className="kv tight">
        <div className="kv-row"><dt>Address</dt><dd><a className="mono" href={accountUrl(NET, kp.publicKey())} target="_blank" rel="noreferrer">{short(kp.publicKey(), 8, 6)}</a></dd></div>
        <div className="kv-row"><dt>XLM</dt><dd className="mono">{bal.loading ? "…" : b ? Number(b.xlm).toFixed(2) : "not funded"}</dd></div>
        <div className="kv-row"><dt>USDC (margin)</dt><dd className="mono">{bal.loading ? "…" : b?.usdc != null ? Number(b.usdc).toFixed(2) : "no trustline"}</dd></div>
      </dl>
      {bal.error && <ErrorState error={bal.error} retry={() => setTick((t) => t + 1)} />}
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
    <Tray title="Open a private market" art={<More name="market-invite" size={32} float={false} alt="" />} foot={<span>Send the market link to the other trader; they deposit from their own browser.</span>}>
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
    <SetupRequired title={st.kind === "down" ? "No sequencer is reachable" : "The sequencer has no TDX quote"}>
      <p className="mono" style={{ margin: 0, color: "var(--ink)" }}>{st.reason}</p>
      <p style={{ margin: 0 }}>
        Orders are sealed to a key that exists only inside an attested Intel TDX enclave. The sequencer refuses to start a
        market anywhere else; there is no mock enclave and no dev mode, so trading opens when the sequencer runs on Phala Cloud.
      </p>
      <figure className="two-browsers" aria-label="Illustration: two traders, two browsers">
        <img src="/art/kit/av-1.png" width={44} height={44} alt="" />
        <span className="tb-line" aria-hidden="true" />
        <img src="/art/ui/setup-socket.webp" width={44} height={44} alt="" />
        <span className="tb-line" aria-hidden="true" />
        <img src="/art/kit/av-6.png" width={44} height={44} alt="" />
        <figcaption className="dim small">Illustration: two browsers, two traders, one attested enclave between them. The enclave is the missing piece.</figcaption>
      </figure>
      <p style={{ margin: 0 }}>
        Needed: a Phala Cloud account and API key, one TDX CVM running <code>deploy/phala/docker-compose.yml</code>, then
        <code> allow_measurement</code> and <code>register_enclave</code> (ed25519 + ML-DSA-65 keys) on SessionHub. The live
        parts are on this page (oracle, USDC) and in the <Link to="/explorer">explorer</Link>.
      </p>
    </SetupRequired>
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

function Tape({ batches }: { batches: BatchRecord[] }) {
  if (!batches.length) return <Empty title="No batches yet" art="empty-batches">Each batch publishes the oracle price it used, the drand round that ordered it, and its clearing price. Never sizes or sides.</Empty>;
  return (
    <div className="table-scroll">
      <table>
        <thead><tr><th>Batch</th><th>Oracle mark</th><th>Oracle time</th><th>drand round</th><th>Clearing price</th><th>Funding</th><th>Liquidated</th><th>State root</th></tr></thead>
        <tbody>
          {batches.map((b) => (
            <tr key={b.batch}>
              <td className="mono">#{b.batch}</td>
              <td className="mono">{px(b.mark_micro)}</td>
              <td className="mono">{utc(b.mark.timestamp)}</td>
              <td className="mono">{b.drand_round}</td>
              <td className="mono">{b.cleared ? px(b.clearing_price!) : <span className="muted">no cross</span>}</td>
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

function Position({ a, mark }: { a: AccountMsg | null; mark: number | null }) {
  if (!a)
    return (
      <div className="table-scroll">
        <table className="t empty-table">
          <thead><tr><th>Market</th><th>Size</th><th>Entry</th><th>Mark</th><th>Equity</th><th>Unrealized PnL</th><th>Cash</th></tr></thead>
          <tbody><tr><td colSpan={7}><Empty title="No open position" art="empty-position">Your position, margin and PnL appear here, decrypted by the enclave for you alone.</Empty></td></tr></tbody>
        </table>
      </div>
    );
  const m = a.markMicro ?? mark;
  const entry = a.position ? Math.abs(a.cost / a.position) : null;
  const eq = m != null ? a.cash + a.position * m - a.cost : null;
  return (
    <dl className="kv">
      <div className="kv-row"><dt>Position</dt><dd className="mono">{a.position === 0 ? "flat" : `${a.position > 0 ? "LONG" : "SHORT"} ${Math.abs(a.position)} XLM`}</dd></div>
      <div className="kv-row"><dt>Average entry</dt><dd className="mono">{entry ? `${px(entry)} USD` : "—"}</dd></div>
      <div className="kv-row"><dt>Equity at mark</dt><dd className="mono">{eq != null ? `${usd(eq)} USDC` : "—"}</dd></div>
      <div className="kv-row"><dt>Unrealized PnL</dt><dd className="mono">{eq != null ? `${usd(a.position * m! - a.cost)} USDC` : "—"}</dd></div>
      <div className="kv-row"><dt>Cash (margin + funding)</dt><dd className="mono">{usd(a.cash)} USDC</dd></div>
    </dl>
  );
}

function Events({ events }: { events: PrivateEvent[] }) {
  const rowIn = itemIn(useReducedMotion());
  if (!events.length) return <Empty title="No fills yet" art="empty-fills">Fills, rejections and liquidations are sent to you alone.</Empty>;
  return (
    <ul className="history">
      <AnimatePresence initial={false}>
      {events.map((e, i) => (
        <motion.li layout="position" key={events.length - i} className="mono" {...rowIn}>
          {e.type === "fill" && `Batch #${e.batch}: ${e.side} ${e.size} XLM at ${px(e.price)} (order #${e.order})`}
          {e.type === "rejected" && `Batch #${e.batch}: order #${e.order} rejected: ${e.reason}`}
          {e.type === "expired" && `Batch #${e.batch}: market order #${e.order} expired with ${e.unfilled} XLM unfilled`}
          {e.type === "liquidated" && `Batch #${e.batch}: LIQUIDATED ${Math.abs(e.size)} XLM at ${px(e.mark)}`}
          {e.type === "deleveraged" && `Batch #${e.batch}: auto-deleveraged ${Math.abs(e.size)} XLM at ${px(e.mark)}`}
        </motion.li>
      ))}
      </AnimatePresence>
    </ul>
  );
}

function Seen() {
  return (
    <div className="prose small">
      <div className="seen-head">
        <More name="seen-veil" size={64} />
        <p>What leaves your browser when you trade, and who can read it:</p>
      </div>
      <ul>
        <li><b>The order</b> (side, size, limit, leverage) is sealed in the browser to the enclave's X25519 order key: X25519 + HKDF-SHA256 + ChaCha20-Poly1305, bound to this market and your address. The network, the host and the cloud see only <code>{"{eph, nonce, ct}"}</code>.</li>
        <li><b>The order key</b> is committed in the TDX quote's report_data[32..64]; the ed25519 and ML-DSA-65 settlement keys in report_data[0..32], checked by SessionHub on chain.</li>
        <li><b>Your account</b> (position, cost, cash) lives as tfhe-rs FheInt64 ciphertexts inside the enclave (EXPERIMENTAL); the enclave decrypts it for your authenticated socket only.</li>
        <li><b>Public per batch:</b> oracle price and time, the drand round, whether it cleared and at what price, funding, which traders were liquidated.</li>
        <li><b>On settle</b> everyone sees each trader's payout: that is the moment sizes and PnL become public, as a sum.</li>
      </ul>
    </div>
  );
}

// ------------------------------------------------------------ sealed book (middle column, where a public book would be)

function SealedBook({ batches, ready }: { batches: BatchRecord[]; ready: boolean }) {
  return (
    <section className="tray book-tray" aria-label="Order book">
      <div className="tray-head">
        <h3>Order book</h3>
        <span className="end chip hot">sealed</span>
      </div>
      <div className="well book-well">
        <div className="book-cols mono" aria-hidden="true"><span>Price</span><span>Size</span><span>Total</span></div>
        <div className="book-empty">
          <img src="/art/ui/empty-book.webp" width={120} height={120} alt="A closed glass ledger with a pink lattice lock" loading="lazy" decoding="async" />
          <h4>No public book, by design</h4>
          <p>Orders are sealed to the enclave's X25519 key. Nobody sees bids or asks; each batch clears at one uniform price against the oracle.</p>
        </div>
        <div className="book-last">
          <span className="label">Last batches</span>
          {batches.length ? (
            <ul className="mono">
              {batches.slice(0, 6).map((b) => (
                <li key={b.batch}><span>#{b.batch}</span><span>{b.cleared ? px(b.clearing_price!) : "no cross"}</span></li>
              ))}
            </ul>
          ) : (
            <p className="dim small">{ready ? "No batch has run in this market yet." : "Batches run only inside an attested enclave (Setup required)."}</p>
          )}
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------ page

export function Trade() {
  const kp = useBurner();
  const { marketId } = useParams();
  const st = useSequencer();
  const hist = useAsync(async () => (await feed()).history(20), []);
  const last = hist.data?.[0] ?? null;
  const markMicro = last ? priceToMicro(last.price, DECIMALS) : null;
  const first = hist.data?.[hist.data.length - 1] ?? null;
  const change = last && first ? (Number(last.price - first.price) / Number(first.price)) * 100 : null;
  const ready = st.kind === "ready";
  const live = useMarket(kp, ready ? marketId : undefined, ready ? st.s.orderKey : undefined);
  const me = live.state?.traders.indexOf(kp.publicKey()) ?? -1;
  const [tab, setTab] = useState<"position" | "orders" | "fills" | "tape" | "seen">("position");
  const tabGroup = useGroupId("acct-tab");
  const rowIn = itemIn(useReducedMotion());
  const phasePulse = usePulse<HTMLSpanElement>(live.state?.phase);
  const [side, setSide] = useState<Side>("long");
  const ticketRef = useRef<HTMLElement>(null);
  const blocked =
    st.kind === "loading" ? "Checking the sequencer…"
    : st.kind !== "ready" ? "Trading opens when an attested enclave is running (see Market below)."
    : !marketId ? "Open or join a market first."
    : live.state?.phase !== "trading" ? `Market is ${live.state?.phase ?? "connecting"}.`
    : me < 0 ? "This burner is not a trader of this market." : null;
  const toTicket = (s: Side) => {
    setSide(s);
    ticketRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  };

  return (
    <main className="trade-page">
      <div className="mkt" role="region" aria-label="Market">
        <div className="sym">
          <img src="/art/perps.png" width={36} height={36} alt="" aria-hidden="true" />
          <div><b>XLM-PERP</b><span className="dim small">margined in USDC · up to 10x</span></div>
        </div>
        <div className="stat"><span className="label">Mark (Reflector)</span><b className="mono big">{markMicro ? px(markMicro) : hist.error ? "unavailable" : "…"}</b></div>
        <div className="stat"><span className="label">{last && first ? `${Math.round(Number(last.timestamp - first.timestamp) / 60)} min change` : "Change"}</span><b className={`mono ${change == null ? "" : change >= 0 ? "up" : "down"}`}>{change == null ? "…" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`}</b></div>
        <div className="stat"><span className="label">Oracle record</span><b className="mono">{last ? ago(Number(last.timestamp)) : "…"}</b></div>
        <div className="stat"><span className="label">Batch</span><b className="mono">every 60 s</b></div>
        <div className="stat"><span className="label">Book</span><b>sealed</b></div>
        <div className="stat end"><span className={`chip ${ready ? "ok" : st.kind === "loading" ? "plain" : "warn"}`}>{st.kind === "loading" ? "checking enclave" : ready ? "enclave attested" : "setup required"}</span></div>
      </div>

      <div className="term">
        <section className="tray chart-tray">
          <div className="tray-head tabs-lite">
            <span className="on">Chart</span>
            <span className="dim small">XLM / USD · oracle records, 5 min apart</span>
          </div>
          <div className="well">
            {hist.loading && <Loading rows={4} />}
            {hist.error && <ErrorState error={hist.error} retry={hist.reload} />}
            {hist.data && <PriceChart points={hist.data} />}
          </div>
          <div className="tray-foot">
            <span>Reflector testnet feed <Ext href={contractUrl(NET, NET.oracle)}>{short(NET.oracle, 4, 4)}</Ext>: the price SessionHub re-reads at settle.</span>
          </div>
        </section>

        <SealedBook batches={live.state?.batches ?? []} ready={ready} />

        <aside className="tray ticket-tray" ref={ticketRef} id="ticket">
          <div className="tray-head"><Art name="order-ticket" alt="" size={32} float={false} /><h3>Order</h3><span className="end chip plain">sealed to enclave</span></div>
          <div className="well">
            <Ticket side={side} setSide={setSide} markMicro={markMicro} enabled={!blocked} blocked={blocked} onSubmit={live.submit} sent={live.sent} />
          </div>
        </aside>
      </div>

      <section className="tray bottom-tabs">
        <div className="tray-head tabs" role="tablist" aria-label="Account">
          {([["position", "Positions"], ["orders", "Open orders"], ["fills", "Fills"], ["tape", "Batch tape"], ["seen", "What the network sees"]] as const).map(([k, l]) => (
            <TapButton key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{tab === k && <Indicator group={tabGroup} />}{l}</TapButton>
          ))}
        </div>
        <div className="well">
          {tab === "position" && <Position a={live.account} mark={markMicro} />}
          {tab === "orders" && (live.account?.openOrders.length ? (
            <ul className="history"><AnimatePresence initial={false}>{live.account.openOrders.map((o) => (
              <motion.li layout="position" key={o.id} className="mono" {...rowIn}>#{o.id} {o.order.side} {o.remaining}/{o.order.size} XLM {o.order.kind === "limit" ? `@ ${px(o.order.limit!)}` : "market"} {o.order.leverage}x <Btn className="btn small" onClick={() => live.cancel(o.id)}>Cancel</Btn></motion.li>
            ))}</AnimatePresence></ul>
          ) : <Empty title="No open orders" art="empty-fills">Limit orders rest inside the enclave until they cross or you cancel them.</Empty>)}
          {tab === "fills" && <Events events={live.events} />}
          {tab === "tape" && <Tape batches={live.state?.batches ?? []} />}
          {tab === "seen" && <Seen />}
        </div>
      </section>

      {live.error && <div className="banner bad" role="alert"><div className="ico">✕</div><div><h4>Sequencer</h4><p className="mono small">{live.error}</p></div></div>}

      <div className="grid-2">
        <Wallet kp={kp} />
        {st.kind === "loading" && <Tray title="Market"><Loading rows={2} /></Tray>}
        {(st.kind === "setup" || st.kind === "down") && (
          <Tray title="Market" end={<span className="chip warn">{st.kind === "down" ? "unreachable" : "not attested"}</span>} foot={<span className="mono">{SEQUENCER_URL}</span>}>
            <Unavailable st={st} />
          </Tray>
        )}
        {ready && !marketId && <OpenMarket kp={kp} />}
        {ready && marketId && (
          <Tray title={`Market ${marketId}`} end={<span ref={phasePulse} className="chip plain">{live.state?.phase ?? "connecting"}</span>}>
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
