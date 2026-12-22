import { useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { fetchRound, parseTdxQuote, verifyRound, type Attestation, type TdxQuoteInfo } from "@lathra/sdk";
import { Cells, Empty, ErrorState, Ext, Fresh, Loading, StateCard, Tray } from "../components/Ui";
import { NET, RETIRED, RUNS, contractUrl, deployment, isQuoteHash, readBeacon, readHub, readRetiredHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { ATTESTED, PRACTICE, isSessionId, recentSessions, sessionName } from "../lib/sessions";
import { ago, bytesOf, short, utc, xlm, tokenName } from "../lib/format";
import { AttestationView } from "./AttestationView";
import { Obj } from "../components/Art";
import { BeaconOrbit, Reveal } from "../components/Kit";
import { AnimatePresence, Btn, BtnLink, CountUp, Indicator, motion, Reveal as RowIn, SPRING, useGroupId, useReducedMotion } from "../motion/kit";

const Bolt = () => (
  <span className="op-ico" aria-hidden="true">
    <svg viewBox="0 0 16 16" width="13" height="13"><path d="M9 1L3 9h4l-1 6 6-8H8l1-6z" fill="currentColor" /></svg>
  </span>
);

/** Etherscan-style search: a session number or a 64-hex quote hash goes straight to its page. */
function Search() {
  const nav = useNavigate();
  const [v, setV] = useState("");
  const [msg, setMsg] = useState("");
  function go(e: FormEvent) {
    e.preventDefault();
    const s = v.trim().replace(/^#/, "").replace(/^0x/i, "");
    if (isSessionId(s)) return nav(`/explorer/session/${s}`);
    if (isQuoteHash(s)) return nav(`/explorer/attestation/${s.toLowerCase()}`);
    setMsg("Enter a session number or a 64-character quote hash.");
  }
  return (
    <form onSubmit={go} role="search">
      <div className="ex-search">
        <label className="sr" htmlFor="ex-q">Search sessions and attestations</label>
        <input id="ex-q" value={v} onChange={(e) => { setV(e.target.value); setMsg(""); }} placeholder="Session # or quote hash" spellCheck={false} autoComplete="off" aria-describedby={msg ? "ex-msg" : undefined} />
        <Btn className="btn primary" type="submit">Search</Btn>
      </div>
      {msg && <p className="ex-msg" id="ex-msg" role="alert">{msg}</p>}
    </form>
  );
}

function useSummary() {
  return useAsync(async () => {
    const [hub, beacon] = await Promise.all([readHub(), readBeacon()]);
    const [sessions, latest, atts, encl] = await Promise.all([Promise.all([ATTESTED, PRACTICE].map(async (h) => (await h.connect()).sessionCount())).then((n) => n[0] + n[1]), beacon.latest(), hub.listAttestations(), hub.listEnclaves()]);
    return { sessions: Number(sessions), latest: latest.toString(), atts: atts.length, encl: encl.length };
  });
}

/** Recorded txs over time (w56 uptime strip): real counts from testnet-runs.jsonl, bucketed so the strip has ~32 bars. */
function useBuckets() {
  return useMemo(() => {
    const ts = RUNS.map((r) => new Date(r.at).getTime()).sort((a, b) => a - b);
    if (!ts.length) return { bars: [] as { t: number; n: number }[], max: 0, step: 0 };
    const span = Math.max(1, ts[ts.length - 1] - ts[0]);
    const step = Math.max(60_000, Math.ceil(span / 32 / 300_000) * 300_000);
    const start = Math.floor(ts[0] / step) * step;
    const bars = Array.from({ length: Math.floor((ts[ts.length - 1] - start) / step) + 1 }, (_, i) => ({ t: start + i * step, n: 0 }));
    for (const t of ts) bars[Math.floor((t - start) / step)].n++;
    return { bars, max: Math.max(...bars.map((b) => b.n)), step };
  }, []);
}
const hm = (t: number) => new Date(t).toISOString().slice(11, 16);

function Summary({ q }: { q: ReturnType<typeof useSummary> }) {
  const d = q.data;
  const { bars, max, step } = useBuckets();
  return (
    <div className="summary">
      <Reveal className="sum-card">
        <div className="sum-head"><Obj name="head-explorer" size={32} alt="" /><h3>SessionHub v3</h3><Fresh at={q.at} loading={q.loading} /></div>
        {q.error ? <ErrorState error={q.error} retry={q.reload} /> : (
          <div className="sum-counts">
            {([["Sessions", d?.sessions], ["Attestations", d?.atts], ["Enclaves", d?.encl]] as const).map(([k, n]) => (
              <div key={k} className="cell-stat">
                <span className="label">{k}</span>
                <b className="mono">{q.loading ? <span className="skeleton inline" aria-label="Loading" /> : <CountUp value={n ?? 0} />}</b>
                {!q.loading && <Cells n={Math.min(n ?? 0, 24)} of={Math.max(12, Math.min(24, n ?? 0))} label={`${n} ${k.toLowerCase()}`} />}
              </div>
            ))}
          </div>
        )}
        <dl className="sum-kv">
          <div><dt>Contract</dt><dd><Ext href={contractUrl(NET, NET.sessionHub)}><span className="mono">{short(NET.sessionHub, 6, 6)}</span></Ext></dd></div>
          <div><dt>Deployed</dt><dd className="mono">{deployment.sessionHub.deployedAt.slice(0, 16).replace("T", " ")} UTC</dd></div>
          <div><dt>Enclave state</dt><dd>{d && d.encl === 0 ? <span className="chip warn">setup required</span> : d ? <span className="chip ok">{d.encl} active</span> : "…"}</dd></div>
        </dl>
      </Reveal>
      <Reveal className="sum-card orbit-card" delay={80}>
        <div className="sum-head"><Obj name="feat-beacon" size={32} alt="" /><h3>Beacon</h3><span className="chip plain">quicknet · 3 s</span></div>
        <BeaconOrbit round={d?.latest} loading={q.loading} error={!!q.error} size={180} caption="latest round on chain" />
        <p className="dim small">Checked with a BLS12-381 pairing inside the contract.</p>
      </Reveal>
      <Reveal className="sum-card" delay={160}>
        <div className="sum-head"><Obj name="head-session" size={32} alt="" /><h3>Recorded transactions</h3><span className="chip plain">testnet-runs.jsonl</span></div>
        <div className="bars-legend"><b className="mono"><CountUp value={RUNS.length} /></b><span className="dim small">txs sent by this repo's deploy script, tests and relayer</span></div>
        <div>
          <div className="bars" role="img" aria-label={`Transactions per ${step / 60000} minutes, up to ${max} in one slot`}>
            {bars.map((b) => <i key={b.t} className={b.n ? "on" : ""} style={{ height: `${Math.max(5, (b.n / (max || 1)) * 100)}%` }} title={`${hm(b.t)} UTC · ${b.n} tx`} />)}
          </div>
          <div className="bars-axis"><span>{bars.length ? new Date(bars[0].t).toISOString().slice(0, 16).replace("T", " ") : ""}</span><span>per {step / 60000} min, UTC</span><span>{bars.length ? hm(bars[bars.length - 1].t) : ""}</span></div>
        </div>
      </Reveal>
    </div>
  );
}

/** The one earlier attestation lives on a retired hub; read it live and say so. */
function useRetiredAttestations() {
  return useAsync(async () => {
    const out: { hub: (typeof RETIRED)[number]; att: Attestation }[] = [];
    for (const h of RETIRED) {
      try {
        const list = await (await readRetiredHub(h.contract)).listAttestations();
        list.forEach((att) => out.push({ hub: h, att }));
      } catch {
        /* an older ABI without the reader: skip that hub */
      }
    }
    return out;
  });
}

function Attestations() {
  const nav = useNavigate();
  const q = useAsync(async () => {
    const hub = await readHub();
    const list = await hub.listAttestations();
    const allowed = await Promise.all(list.map((a) => hub.isMeasurementAllowed(a.measurement)));
    return list.map((a, i) => ({ a, allowed: allowed[i] }));
  });
  const old = useRetiredAttestations();
  return (
    <>
      {q.loading ? <Loading /> : q.error ? <ErrorState error={q.error} retry={q.reload} /> : !q.data?.length ? (
        <StateCard kind="empty" art="att-none" tag="None on v2" title="No attestation recorded on SessionHub v3 yet" action={<BtnLink className="btn small primary" to="/explorer/verify">Verify a quote</BtnLink>}>
          <p>
            A record is written when a quote passes <code>verify_quote</code> or <code>register_enclave</code> in a transaction.
            Checking a quote on this site is a simulation, so it records nothing. The repo's one recorded check ran against the
            v1 hub before v2 was deployed; it is listed below, read live from that contract.
          </p>
        </StateCard>
      ) : (
        <div className="table-scroll">
          <table className="t">
            <thead><tr><th>Quote hash</th><th>TDX</th><th>FMSPC</th><th>Measurement</th><th>Allowlisted</th><th>Verified</th></tr></thead>
            <tbody>
              {q.data.map(({ a, allowed }, ri) => (
                <RowIn as="tr" i={ri} key={a.quoteHash} className="link" onClick={() => nav(`/explorer/attestation/${a.quoteHash}`)}>
                  <td><Link className="id" to={`/explorer/attestation/${a.quoteHash}`}>{short(a.quoteHash, 10, 6)}</Link></td>
                  <td className="mono">v{a.version}</td>
                  <td className="mono">{a.fmspc}</td>
                  <td className="mono">{short(a.measurement, 8, 4)}</td>
                  <td>{allowed.allowed ? <span className="chip ok">yes</span> : <span className="chip plain">no</span>}</td>
                  <td className="dim">{ago(a.verifiedAt)}</td>
                </RowIn>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {old.data && old.data.length > 0 && (
        <div className="retired">
          <div className="tray-head"><h3>On retired hubs</h3><span className="count">{old.data.length}</span><span className="end"><span className="chip line">read live · not used for settle</span></span></div>
          <div className="table-scroll">
            <table className="t">
              <thead><tr><th>Quote hash</th><th>Hub</th><th>FMSPC</th><th>Ledger</th><th>Verified (UTC)</th></tr></thead>
              <tbody>
                {old.data.map(({ hub, att }) => (
                  <tr key={hub.contract + att.quoteHash} className="link" onClick={() => nav(`/explorer/attestation/${att.quoteHash}`)}>
                    <td><Link className="id" to={`/explorer/attestation/${att.quoteHash}`}>{short(att.quoteHash, 10, 6)}</Link></td>
                    <td><span className="two"><span>SessionHub {hub.version}</span><small className="mono">{short(hub.contract, 6, 4)}</small></span></td>
                    <td className="mono">{att.fmspc}</td>
                    <td className="mono">{att.ledger}</td>
                    <td className="mono dim">{utc(att.verifiedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

function Enclaves() {
  const q = useAsync(async () => (await readHub()).listEnclaves());
  if (q.loading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} retry={q.reload} />;
  if (!q.data?.length)
    return (
      <StateCard kind="setup" art="setup" title="No enclave registered yet" role="status">
        <p>Settle accepts only results signed by a registered enclave, and there is no dev mode. Registering ours needs:</p>
        <ol className="needs">
          <li><span>1</span>A Phala Cloud account to run the TDX CVM (dstack)<span className="chip warn">missing</span></li>
          <li><span>2</span>The sequencer image running there, ed25519 + ML-DSA-65 keys in report_data<span className="chip plain">ready in repo</span></li>
          <li><span>3</span><code>register_enclave</code> with its quote and an allowlisted measurement<span className="chip plain">waits on 1</span></li>
        </ol>
        <p style={{ marginTop: 10 }}>Until then open sessions end in a refund after their timeout.</p>
      </StateCard>
    );
  return (
    <div className="table-scroll">
      <table className="t">
        <thead><tr><th>Session key (ed25519)</th><th>ML-DSA-65 key hash</th><th>Measurement</th><th>FMSPC</th><th>Expires</th><th>State</th></tr></thead>
        <tbody>
          {q.data.map((e, ri) => (
            <RowIn as="tr" i={ri} key={e.sessionKey}>
              <td className="mono">{short(e.sessionKey, 10, 6)}</td>
              <td className="mono">{short(e.pqKeyHash, 8, 4)}</td>
              <td className="mono">{short(e.measurement, 8, 4)}</td>
              <td className="mono">{e.fmspc}</td>
              <td className="dim">{utc(e.expiresAt)}</td>
              <td>{e.revoked ? <span className="chip bad">revoked</span> : e.expiresAt * 1000 < Date.now() ? <span className="chip warn">expired</span> : <span className="chip ok">active</span>}</td>
            </RowIn>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Sessions() {
  const nav = useNavigate();
  const q = useAsync(() => recentSessions(20));
  if (q.loading) return <Loading rows={4} />;
  if (q.error) return <ErrorState error={q.error} retry={q.reload} />;
  if (!q.data?.length) return <Empty title="No sessions on SessionHub v3 yet" art="session-missing">A session appears here as soon as <code>open_session</code> lands.</Empty>;
  return (
    <div className="table-scroll">
      <table className="t">
        <thead>
          <tr><th>Session</th><th>Players</th><th className="num">Stake each</th><th>Oracle</th><th>Deposits</th><th>drand round</th><th>Status</th></tr>
        </thead>
        <tbody>
          {q.data.map(({ session: s, hub }, ri) => {
            const status = s.status === "settled" ? ["ok", "settled"] : s.status === "refunded" ? ["plain", "refunded"] : s.timeoutAt * 1000 < Date.now() ? ["warn", "timed out"] : ["hot", "open"];
            return (
              <RowIn as="tr" i={ri} key={hub.contract + s.id} className="link" onClick={() => nav(`/explorer/session/${s.id}`)}>
                <td><span className="op"><Bolt /><span className="two"><Link className="id" to={`/explorer/session/${s.id}`}>{sessionName(s.id)}</Link>{hub.kind === "practice" && <span className="chip warn">Not attested</span>}<small>{utc(s.openedAt).slice(0, 16)}</small></span></span></td>
                <td><span className="two"><span className="mono">{s.players.length} {s.oracle ? "traders" : "players"}</span><small className="mono">{s.players.map((p) => short(p, 4, 4)).join(" · ")}</small></span></td>
                <td className="num mono">{xlm(s.stake)} {tokenName(s.token, NET)}</td>
                <td className="mono">{s.oracle ? `${s.oracle.asset}/USD` : "—"}</td>
                <td className="mono">{s.deposited.filter(Boolean).length}/{s.players.length}</td>
                <td className="mono">{String(s.beaconRound)}</td>
                <td><span className={`chip ${status[0]}`}>{status[1]}</span></td>
              </RowIn>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Beacon() {
  const q = useAsync(async () => {
    const b = await readBeacon();
    const latest = await b.latest();
    const rec = await b.getRound(latest);
    const drand = await fetchRound(Number(latest));
    const browserOk = verifyRound(drand);
    return { latest, rec, drand, browserOk };
  });
  const d = q.data;
  if (q.loading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} retry={q.reload} />;
  if (!d?.rec) return <Empty title="No round posted yet" art="feat-beacon">Run <code>pnpm relayer</code> to post the latest round.</Empty>;
  return (
    <div className="well">
      <dl className="kv">
        <div className="kv-row"><dt><b>Latest round on chain</b><span>drand quicknet, 3 s period</span></dt><dd>{String(d.latest)}</dd></div>
        <div className="kv-row"><dt><b>Randomness</b><span>sha256 of the signature</span></dt><dd>{d.rec.randomness}</dd></div>
        <div className="kv-row"><dt><b>Verified on chain</b><span>BLS12-381 pairing in Soroban</span></dt><dd>ledger {d.rec.ledger} · {ago(d.rec.verifiedAt)}</dd></div>
        <div className="kv-row">
          <dt><b>Verified in your browser</b><span>same round fetched from drand now</span></dt>
          <dd>{d.browserOk && d.drand.randomness === d.rec.randomness ? <span className="chip ok">signature valid · randomness matches</span> : <span className="chip bad">mismatch</span>}</dd>
        </div>
        <div className="kv-row"><dt><b>Contract</b></dt><dd><a href={contractUrl(NET, NET.beacon)} target="_blank" rel="noreferrer">{NET.beacon}</a></dd></div>
      </dl>
    </div>
  );
}

function Activity() {
  const [all, setAll] = useState(false);
  const rows = all ? RUNS : RUNS.slice(0, 15);
  return (
    <>
      <div className="table-scroll">
        <table className="t">
          <thead><tr><th>What</th><th>Transaction</th><th>When (UTC)</th></tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const [op, ...rest] = r.label.split(":");
              return (
                <RowIn as="tr" i={i} key={i}>
                  <td className="wrap-cell"><span className="op"><Bolt /><span className="two"><span className="mono">{op}</span>{rest.length > 0 && <small>{rest.join(":").trim()}</small>}</span></span></td>
                  <td>{r.tx ? <Ext href={txUrl(NET, r.tx)} className="mono">{short(r.tx, 8, 6)}</Ext> : <span className="dim">—</span>}</td>
                  <td className="mono dim">{r.at.replace("T", " ").slice(0, 16)}</td>
                </RowIn>
              );
            })}
          </tbody>
        </table>
      </div>
      {RUNS.length > 15 && (
        <div className="tray-foot">
          <span>From deployments/testnet-runs.jsonl</span>
          <span className="end"><Btn className="btn tiny" onClick={() => setAll((a) => !a)}>{all ? "Show fewer" : `Show all ${RUNS.length}`}</Btn></span>
        </div>
      )}
    </>
  );
}

const TABS = [
  ["sessions", "Sessions"],
  ["attestations", "Attestations"],
  ["enclaves", "Enclaves"],
  ["beacon", "Beacon"],
  ["txs", "Transactions"],
] as const;
type TabId = (typeof TABS)[number][0];

export function Explorer() {
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.find(([k]) => k === sp.get("tab"))?.[0] ?? "sessions") as TabId;
  const q = useSummary();
  const group = useGroupId("ex-tab");
  const counts: Partial<Record<TabId, number | undefined>> = { sessions: q.data?.sessions, attestations: q.data?.atts, enclaves: q.data?.encl, txs: RUNS.length };
  return (
    <main className="wrap app-page">
      <div className="page-head">
        <div>
          <span className="eyebrow">Explorer · Stellar testnet</span>
          <h1>SessionHub, <em>read live</em>.</h1>
          <p>Sessions, attestations, enclaves and drand rounds straight from the contracts. Reads are simulations: no wallet, no fee.</p>
          <Search />
        </div>
        <div className="head-side">
          <Obj name="head-explorer" size={132} className="head-art" eager float alt="" />
        </div>
      </div>
      <div className="stack">
        <Summary q={q} />
        <Reveal className="metal" delay={40}>
          <b>Check a TDX quote against the on-chain verifier.</b>
          <Link to="/explorer/verify">Verify a quote <span aria-hidden="true">→</span></Link>
        </Reveal>
        <section className="tray" aria-label="Explorer tables">
          <div className="tabbar" role="tablist" aria-label="Explorer">
            {TABS.map(([k, label]) => (
              <button key={k} role="tab" aria-selected={k === tab} className={k === tab ? "on" : ""} onClick={() => setSp(k === "sessions" ? {} : { tab: k }, { replace: true })}>
                {k === tab && <Indicator group={group} />}
                {label}
                {counts[k] !== undefined && <span className="n">{counts[k]}</span>}
              </button>
            ))}
            <span className="end"><Fresh at={q.at} loading={q.loading} /></span>
          </div>
          <div role="tabpanel" className="acct-body">
            {tab === "sessions" && <Sessions />}
            {tab === "attestations" && <Attestations />}
            {tab === "enclaves" && <Enclaves />}
            {tab === "beacon" && <Beacon />}
            {tab === "txs" && <Activity />}
          </div>
        </section>
      </div>
    </main>
  );
}

type VerifyResult =
  | { ok: true; att: Attestation; info: TdxQuoteInfo; tampered: boolean }
  | { ok: false; error: string; info?: TdxQuoteInfo; tampered: boolean };

/** /explorer/verify: paste or load a quote; the SessionHub contract checks it by simulation. */
export function VerifyPage() {
  const reduce = useReducedMotion();
  const [hex, setHex] = useState("");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<VerifyResult | null>(null);
  const file = useRef<HTMLInputElement>(null);

  async function run(bytes: Uint8Array, tampered = false) {
    setBusy(true);
    setRes(null);
    let info: TdxQuoteInfo | undefined;
    try {
      info = parseTdxQuote(bytes);
    } catch {
      /* the contract will name the problem */
    }
    try {
      const hub = await readHub();
      const att = await hub.checkAttestation(bytes);
      setRes({ ok: true, att, info: info ?? parseTdxQuote(bytes), tampered });
    } catch (e) {
      setRes({ ok: false, error: (e as Error).message, info, tampered });
    } finally {
      setBusy(false);
    }
  }
  async function sample(tamper: boolean) {
    const buf = new Uint8Array(await (await fetch("/samples/tdx_quote_v4.bin")).arrayBuffer());
    if (tamper) buf[48 + 136] ^= 0x01; // one bit of MRTD
    setHex(Array.from(buf, (x) => x.toString(16).padStart(2, "0")).join(""));
    await run(buf, tamper);
  }

  return (
    <main className="wrap app-page">
      <div className="page-head">
        <div>
          <nav className="crumbs" aria-label="Breadcrumb"><Link to="/explorer">Explorer</Link><span aria-hidden="true">/</span><span>Verify a quote</span></nav>
          <h1>Verify a TDX quote <em>on chain</em>.</h1>
          <p>SessionHub runs Intel's full DCAP check inside Soroban: quote signature, QE report, PCK chain to the pinned root CA. Here it runs as a simulation, so it costs nothing and records nothing.</p>
        </div>
        <div className="head-side"><Obj name="head-verify" size={132} className="head-art" eager float alt="" /></div>
      </div>
      <Tray
        title="Quote"
        art="head-verify"
        end={<span className="chip plain">simulation · no fee</span>}
        foot={<Ext href={contractUrl(NET, NET.sessionHub)}>SessionHub on stellar.expert</Ext>}
        footEnd={<span>20,412,952 instructions when sent as a tx</span>}
      >
        <div className="verify-grid verify">
          <div>
            <label className="label" htmlFor="quote">Paste a hex quote, or upload the binary</label>
            <textarea id="quote" spellCheck={false} placeholder="0400020081000000…" value={hex} onChange={(e) => setHex(e.target.value)} style={{ marginTop: 8 }} />
            <div className="row">
              <Btn className="btn primary" disabled={busy || !hex.trim()} onClick={() => {
                try { void run(bytesOf(hex)); } catch (e) { setRes({ ok: false, error: (e as Error).message, tampered: false }); }
              }}>
                {busy ? "Verifying on chain…" : "Verify"}
              </Btn>
              <Btn className="btn" disabled={busy} onClick={() => file.current?.click()}>Upload file</Btn>
              <input ref={file} type="file" hidden onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const b = new Uint8Array(await f.arrayBuffer());
                setHex(Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));
                void run(b);
              }} />
            </div>
            <div className="row">
              <span className="label">Try</span>
              <Btn className="btn small" disabled={busy} onClick={() => sample(false)}>Intel sample quote</Btn>
              <Btn className="btn small" disabled={busy} onClick={() => sample(true)}>Sample, one MRTD bit flipped</Btn>
            </div>
            <p className="dim small" style={{ marginTop: 12 }}>
              The sample is an Intel-signed TDX v4 quote from Phala's dcap-qvl test vectors (MIT): someone else's machine, not
              Lathra's enclave. The contract runs the same checks a registration does, minus the allowlist.
            </p>
          </div>
          <aside className="verify-side" aria-label="What the contract checks">
            <Obj name={res ? (res.ok ? "verify-ok" : "verify-bad") : "head-verify"} size={128} alt="" />
            <ul className="checks">
              <li>ECDSA P-256 quote signature</li>
              <li>QE report signed by the PCK key</li>
              <li>PCK chain to the pinned Intel SGX Root CA</li>
              <li>QE identity and report_data binding</li>
              <li>Measurement = sha256(MRTD ‖ RTMR0–3)</li>
            </ul>
          </aside>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          {busy && (
            <motion.div key="busy" className="result" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <StateCard kind="info" art="loading" tag="Simulating" title="The contract is checking the quote" role="status">
                <p>One simulated call to <code>verify_quote</code> on Stellar testnet; usually a few seconds.</p>
              </StateCard>
            </motion.div>
          )}
          {res && !busy && (
            <motion.div
              key={res.ok ? "ok" : res.tampered ? "tampered" : "bad"}
              className="result"
              initial={{ opacity: 0, y: reduce ? 0 : 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              transition={SPRING}
            >
              {res.ok ? (
                <>
                  <div className="result-head ok" role="status">
                    <Obj name="verify-ok" size={96} alt="" />
                    <div>
                      <span className="chip ok">accepted</span>
                      <h4>Verified by the SessionHub contract</h4>
                      <p>Every signature in the chain checked out inside Soroban.{res.tampered ? "" : " This is Intel's sample quote, not Lathra's enclave."}</p>
                    </div>
                  </div>
                  <AttestationView att={res.att} info={res.info} sample hideVerified />
                </>
              ) : (
                <div className="result-head bad" role="alert">
                  <Obj name="verify-bad" size={96} alt="" />
                  <div>
                    <span className="chip bad">rejected</span>
                    <h4>{res.tampered ? "Rejected, as it should be: one MRTD bit was flipped" : "The contract rejected this quote"}</h4>
                    <p className="st-err">{res.error}</p>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </Tray>
    </main>
  );
}
