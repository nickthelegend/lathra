import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { fetchRound, parseTdxQuote, verifyRound, type Attestation, type TdxQuoteInfo } from "@lathra/sdk";
import { Empty, ErrorState, Ext, Fresh, Loading, SetupRequired, Tray } from "../components/Ui";
import { NET, RUNS, contractUrl, readBeacon, readHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { ago, bytesOf, short, utc, xlm, tokenName } from "../lib/format";
import { AttestationView } from "./AttestationView";

function Stamp() {
  return (
    <div className="stamp">
      <i /> Stellar testnet · Protocol 30
    </div>
  );
}

type VerifyResult =
  | { ok: true; att: Attestation; info: TdxQuoteInfo; tampered: boolean }
  | { ok: false; error: string; info?: TdxQuoteInfo; tampered: boolean };

function VerifyQuote() {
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
    <Tray
      title="Verify a TDX quote with the on-chain verifier"
      foot={<Ext href={contractUrl(NET, NET.sessionHub)}>SessionHub on stellar.expert</Ext>}
      footEnd={<span className="chip plain">simulation · no fee</span>}
    >
      <div className="verify">
        <label className="label" htmlFor="quote">Paste a hex quote, or upload the binary</label>
        <textarea
          id="quote"
          spellCheck={false}
          placeholder="0400020081000000…"
          value={hex}
          onChange={(e) => setHex(e.target.value)}
          style={{ marginTop: 8 }}
        />
        <div className="row">
          <button className="btn primary" disabled={busy || !hex.trim()} onClick={() => {
            try { run(bytesOf(hex)); } catch (e) { setRes({ ok: false, error: (e as Error).message, tampered: false }); }
          }}>
            {busy ? "Verifying on chain…" : "Verify"}
          </button>
          <button className="btn" disabled={busy} onClick={() => file.current?.click()}>Upload file</button>
          <input ref={file} type="file" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const b = new Uint8Array(await f.arrayBuffer());
            setHex(Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));
            run(b);
          }} />
          <span className="dim" style={{ fontSize: 14 }}>or</span>
          <button className="btn small" disabled={busy} onClick={() => sample(false)}>Intel sample quote</button>
          <button className="btn small" disabled={busy} onClick={() => sample(true)}>Sample with one bit flipped</button>
        </div>
        <p className="dim" style={{ fontSize: 13, margin: "12px 0 0" }}>
          The sample is an Intel-signed TDX v4 quote from Phala's dcap-qvl test vectors (MIT). It is someone else's machine,
          not Lathra's enclave. The contract runs the same checks a registration does, minus the allowlist.
        </p>
      </div>
      {res && (
        <div style={{ marginTop: 18 }}>
          {res.ok ? (
            <AttestationView att={res.att} info={res.info} sample />
          ) : (
            <div className="banner bad" role="alert">
              <div className="ico">✕</div>
              <div>
                <h4>REJECTED{res.tampered ? " (as it should be: one MRTD bit was flipped)" : ""}</h4>
                <p className="mono" style={{ fontSize: 13 }}>{res.error}</p>
              </div>
            </div>
          )}
        </div>
      )}
    </Tray>
  );
}

function Attestations() {
  const nav = useNavigate();
  const q = useAsync(async () => {
    const hub = await readHub();
    const list = await hub.listAttestations();
    const allowed = await Promise.all(list.map((a) => hub.isMeasurementAllowed(a.measurement)));
    return list.map((a, i) => ({ a, allowed: allowed[i] }));
  });
  return (
    <Tray
      title="Attestations"
      count={q.data?.length}
      flush
      foot={<Ext href={contractUrl(NET, NET.sessionHub)}>Source: SessionHub storage</Ext>}
      footEnd={<Fresh at={q.at} loading={q.loading} />}
    >
      {q.loading ? <Loading /> : q.error ? <ErrorState error={q.error} retry={q.reload} /> : !q.data?.length ? (
        <Empty title="No quote verified yet">verify_quote and register_enclave record every quote that passes.</Empty>
      ) : (
        <div className="table-scroll">
          <table className="t">
            <thead>
              <tr><th>Quote hash</th><th>TDX</th><th>FMSPC</th><th>Measurement</th><th>Allowlisted</th><th>Verified</th></tr>
            </thead>
            <tbody>
              {q.data.map(({ a, allowed }) => (
                <tr key={a.quoteHash} className="link" onClick={() => nav(`/explorer/attestation/${a.quoteHash}`)}>
                  <td className="mono"><Link to={`/explorer/attestation/${a.quoteHash}`}>{short(a.quoteHash, 10, 6)}</Link></td>
                  <td className="mono">v{a.version}</td>
                  <td className="mono">{a.fmspc}</td>
                  <td className="mono">{short(a.measurement, 8, 4)}</td>
                  <td>{allowed.allowed ? <span className="chip ok">yes</span> : <span className="chip plain">no</span>}</td>
                  <td className="dim">{ago(a.verifiedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Tray>
  );
}

function Enclaves() {
  const q = useAsync(async () => (await readHub()).listEnclaves());
  return (
    <Tray
      title="Registered enclaves"
      count={q.data?.length}
      flush
      foot={<span>Settle accepts only results signed by these keys</span>}
      footEnd={<Fresh at={q.at} loading={q.loading} />}
    >
      {q.loading ? <Loading /> : q.error ? <ErrorState error={q.error} retry={q.reload} /> : !q.data?.length ? (
        <SetupRequired title="No enclave registered yet">
          <p style={{ margin: 0 }}>
            Registration needs a real TDX quote from our sequencer running on Phala Cloud (dstack), with the ed25519 and
            ML-DSA-65 keys bound in report_data and its measurement on the allowlist. That needs a Phala Cloud account, which does not exist yet.
          </p>
          <p style={{ margin: 0 }}>
            Until then settle cannot succeed, by design: there is no dev mode. Open sessions end in a refund after the timeout.
          </p>
        </SetupRequired>
      ) : (
        <div className="table-scroll">
          <table className="t">
            <thead><tr><th>Session key (ed25519)</th><th>ML-DSA-65 key hash</th><th>Measurement</th><th>FMSPC</th><th>Expires</th><th>State</th></tr></thead>
            <tbody>
              {q.data.map((e) => (
                <tr key={e.sessionKey}>
                  <td className="mono">{short(e.sessionKey, 10, 6)}</td>
                  <td className="mono">{short(e.pqKeyHash, 8, 4)}</td>
                  <td className="mono">{short(e.measurement, 8, 4)}</td>
                  <td className="mono">{e.fmspc}</td>
                  <td className="dim">{utc(e.expiresAt)}</td>
                  <td>{e.revoked ? <span className="chip bad">revoked</span> : e.expiresAt * 1000 < Date.now() ? <span className="chip warn">expired</span> : <span className="chip ok">active</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Tray>
  );
}

function Sessions() {
  const nav = useNavigate();
  const q = useAsync(async () => (await readHub()).listSessions(20));
  return (
    <Tray
      title="Sessions"
      count={q.data?.length}
      flush
      foot={<Ext href={contractUrl(NET, NET.sessionHub)}>SessionHub on stellar.expert</Ext>}
      footEnd={<Fresh at={q.at} loading={q.loading} />}
    >
      {q.loading ? <Loading rows={4} /> : q.error ? <ErrorState error={q.error} retry={q.reload} /> : !q.data?.length ? (
        <Empty title="No sessions yet" />
      ) : (
        <div className="table-scroll">
          <table className="t">
            <thead>
              <tr><th>#</th><th>Players</th><th className="num">Stake each</th><th>Oracle</th><th>Deposits</th><th>drand round</th><th>Enclave</th><th>Status</th></tr>
            </thead>
            <tbody>
              {q.data.map((s) => (
                <tr key={String(s.id)} className="link" onClick={() => nav(`/explorer/session/${s.id}`)}>
                  <td className="mono"><Link to={`/explorer/session/${s.id}`}>#{String(s.id)}</Link></td>
                  <td className="mono">{s.players.map((p) => short(p, 4, 4)).join(" · ")}</td>
                  <td className="num mono">{xlm(s.stake)} {tokenName(s.token, NET)}</td>
                  <td className="mono">{s.oracle ? `${s.oracle.asset}/USD` : "—"}</td>
                  <td className="mono">{s.deposited.filter(Boolean).length}/{s.players.length}</td>
                  <td className="mono">{String(s.beaconRound)}</td>
                  <td className="mono">{short(s.enclave, 6, 4)}</td>
                  <td>
                    {s.status === "settled" ? <span className="chip ok">settled</span> : s.status === "refunded" ? <span className="chip plain">refunded</span> : s.timeoutAt * 1000 < Date.now() ? <span className="chip warn">timed out</span> : <span className="chip hot">open</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Tray>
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
  return (
    <Tray
      title="Beacon"
      count={d ? `round ${d.latest}` : undefined}
      foot={<Ext href={contractUrl(NET, NET.beacon)}>Beacon contract on stellar.expert</Ext>}
      footEnd={<Fresh at={q.at} loading={q.loading} />}
    >
      {q.loading ? <Loading /> : q.error ? <ErrorState error={q.error} retry={q.reload} /> : d && d.rec ? (
        <div className="kv">
          <div className="kv-row"><dt><b>Latest round on chain</b><span>drand quicknet, 3 s period</span></dt><dd>{String(d.latest)}</dd></div>
          <div className="kv-row"><dt><b>Randomness</b><span>sha256 of the signature</span></dt><dd>{d.rec.randomness}</dd></div>
          <div className="kv-row"><dt><b>Verified on chain</b><span>BLS12-381 pairing in Soroban</span></dt><dd>ledger {d.rec.ledger} · {ago(d.rec.verifiedAt)}</dd></div>
          <div className="kv-row">
            <dt><b>Verified in your browser</b><span>same round fetched from drand now</span></dt>
            <dd>
              {d.browserOk && d.drand.randomness === d.rec.randomness ? (
                <span className="chip ok">signature valid · randomness matches</span>
              ) : (
                <span className="chip bad">mismatch</span>
              )}
            </dd>
          </div>
        </div>
      ) : (
        <Empty title="No round posted yet">Run <code>pnpm relayer</code> to post the latest round.</Empty>
      )}
    </Tray>
  );
}

function Activity() {
  const [all, setAll] = useState(false);
  const rows = all ? RUNS : RUNS.slice(0, 12);
  return (
    <Tray
      title="Recorded testnet transactions"
      count={RUNS.length}
      flush
      foot={<span>From deployments/testnet-runs.jsonl, written by the deploy script, tests and relayer</span>}
      footEnd={RUNS.length > 12 && <button className="btn small" onClick={() => setAll((a) => !a)}>{all ? "Show fewer" : `Show all ${RUNS.length}`}</button>}
    >
      <div className="table-scroll">
        <table className="t">
          <thead><tr><th>When (UTC)</th><th>What</th><th>Transaction</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="mono dim">{r.at.replace("T", " ").slice(0, 16)}</td>
                <td style={{ whiteSpace: "normal", minWidth: 280 }}>{r.label}</td>
                <td className="mono">{r.tx ? <Ext href={txUrl(NET, r.tx)}>{short(r.tx, 8, 6)}</Ext> : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Tray>
  );
}

export function Explorer() {
  return (
    <main className="wrap">
      <div className="page-head">
        <div>
          <h1>Explorer</h1>
          <p>Enclaves, attestations, sessions and beacon rounds, read live from the SessionHub and beacon contracts.</p>
        </div>
        <Stamp />
      </div>
      <div className="stack">
        <VerifyQuote />
        <div className="grid-2">
          <Attestations />
          <Enclaves />
        </div>
        <Sessions />
        <Beacon />
        <Activity />
      </div>
    </main>
  );
}
