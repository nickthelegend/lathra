import { Link, useParams } from "react-router-dom";
import { Empty, ErrorState, Ext, Fresh, Loading, StateCard, Tray } from "../components/Ui";
import { NET, RETIRED, RUNS, accountUrl, contractUrl, deployment, isQuoteHash, quoteTx, readHub, readRetiredHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { short, utc, xlm, tokenName, usd14 } from "../lib/format";
import { AttestationView } from "./AttestationView";
import { Reveal as RowIn, BtnLink } from "../motion/kit";
import { Obj } from "../components/Art";

function Crumbs({ here }: { here: string }) {
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      <Link to="/explorer">Explorer</Link><span aria-hidden="true">/</span><span>{here}</span>
    </nav>
  );
}

/**
 * /explorer/attestation/:hash. The hash is validated before any read (a short param used to reach the contract
 * and come back as "expected 32 bytes, but got 1"). SessionHub v2 is read first; when it has no record, the
 * retired hubs from deployments/testnet.json are read live and a hit is labelled as such.
 */
export function AttestationDetail() {
  const { hash = "" } = useParams();
  const valid = isQuoteHash(hash);
  const h = hash.toLowerCase();
  const q = useAsync(async () => {
    if (!valid) return null;
    const hub = await readHub();
    const att = await hub.getAttestation(h);
    if (att) return { att, allowed: await hub.isMeasurementAllowed(att.measurement), retired: undefined };
    for (const r of RETIRED) {
      try {
        const old = await (await readRetiredHub(r.contract)).getAttestation(h);
        if (old) return { att: old, allowed: undefined, retired: r };
      } catch {
        /* that hub's ABI differs: keep looking */
      }
    }
    return { att: null, allowed: undefined, retired: undefined };
  }, [h, valid]);
  const tx = valid ? quoteTx(h) : undefined;
  const d = q.data;
  return (
    <main className="wrap app-page">
      <div className="page-head">
        <div>
          <Crumbs here="Attestation" />
          <h1>Attestation</h1>
          <p className="hash">{hash || "no hash"}</p>
          <div className="head-meta">
            {d?.att && !d.retired && <span className="chip ok">recorded on SessionHub v2</span>}
            {d?.retired && <span className="chip warn">recorded on retired hub {d.retired.version}</span>}
            {d?.allowed && (d.allowed.allowed ? <span className="chip ok">allowlisted: {d.allowed.label}</span> : <span className="chip plain">measurement not allowlisted</span>)}
            {tx?.label.includes("SAMPLE") && <span className="chip line">Intel sample quote</span>}
          </div>
        </div>
        <div className="head-side"><Obj name="head-attestation" size={132} className="head-art" eager float alt="" /></div>
      </div>
      {!valid ? (
        <section className="tray">
          <StateCard kind="error" art="error" tag="Not a quote hash" title="That is not a quote hash" action={<><BtnLink className="btn small primary" to="/explorer?tab=attestations">See attestations</BtnLink><BtnLink className="btn small" to="/explorer/verify">Verify a quote</BtnLink></>}>
            <p>A quote hash is the sha256 of a whole TDX quote: 64 hexadecimal characters. “{short(hash, 12, 6) || "(empty)"}” has {hash.length}, so nothing was read from the chain.</p>
          </StateCard>
        </section>
      ) : (
        <Tray
          title="Report"
          art="head-attestation"
          foot={tx?.tx ? <Ext href={txUrl(NET, tx.tx)}>Verified in tx {short(tx.tx, 8, 6)}</Ext> : <Ext href={contractUrl(NET, d?.retired?.contract ?? NET.sessionHub)}>{d?.retired ? `SessionHub ${d.retired.version}` : "SessionHub v2"} on stellar.expert</Ext>}
          footEnd={<Fresh at={q.at} loading={q.loading} />}
        >
          {q.loading ? <Loading rows={5} /> : q.error ? <ErrorState error={q.error} retry={q.reload} /> : d?.att ? (
            <div className="stack">
              {d.retired && (
                <div className="banner warn">
                  <div className="ico">!</div>
                  <div>
                    <h4>On a retired SessionHub, not the live one</h4>
                    <p>
                      Read live from {d.retired.version} (<a href={contractUrl(NET, d.retired.contract)} target="_blank" rel="noreferrer" className="mono">{short(d.retired.contract, 6, 4)}</a>,
                      deployed {d.retired.deployedAt.slice(0, 16).replace("T", " ")} UTC). SessionHub v2 has no record of this quote, so it
                      counts for nothing there.
                    </p>
                  </div>
                </div>
              )}
              <AttestationView att={d.att} sample={tx?.label.includes("SAMPLE")} />
              <p className="dim small">Recorded at ledger {d.att.ledger}, {utc(d.att.verifiedAt)}.</p>
            </div>
          ) : (
            <StateCard kind="empty" art="att-none" tag="Not recorded" title="No attestation recorded for this hash" action={<BtnLink className="btn small primary" to="/explorer/verify">Verify a quote</BtnLink>}>
              <p>
                Neither SessionHub v2 nor the retired hubs hold this quote. A record is written only when a quote passes{" "}
                <code>verify_quote</code> or <code>register_enclave</code> in a transaction; checking one on this site is a simulation and records nothing.
              </p>
            </StateCard>
          )}
        </Tray>
      )}
    </main>
  );
}

export function SessionDetail() {
  const { id = "" } = useParams();
  const valid = /^\d{1,9}$/.test(id);
  const q = useAsync(async () => {
    if (!valid) return { s: null, count: 0 };
    const hub = await readHub();
    const count = await hub.sessionCount();
    if (Number(id) < 1 || Number(id) > count) return { s: null, count };
    return { s: await hub.getSession(BigInt(id)), count };
  }, [id]);
  const re = new RegExp(`#${id}(?![0-9])|session #${id}(?![0-9])`);
  // session ids restart per SessionHub deployment: only runs against the current hub
  const txs = valid ? RUNS.filter((r) => r.at >= deployment.deployedAt && re.test(r.label)).slice().reverse() : [];
  const s = q.data?.s;
  const status = s ? (s.status === "settled" ? ["ok", "settled"] : s.status === "refunded" ? ["plain", "refunded"] : s.timeoutAt * 1000 < Date.now() ? ["warn", "timed out"] : ["hot", "open"]) : null;
  return (
    <main className="wrap app-page">
      <div className="page-head">
        <div>
          <Crumbs here={`Session ${valid ? `#${id}` : ""}`} />
          <h1>Session #{valid ? id : "?"}</h1>
          {s && <p>{s.players.length} {s.oracle ? "traders" : "players"} · {xlm(s.stake)} {tokenName(s.token, NET)} each{s.oracle ? ` · ${s.oracle.asset}/USD oracle` : ""} · drand round {String(s.beaconRound)}</p>}
          <div className="head-meta">
            {status && <span className={`chip ${status[0]}`}>{status[1]}</span>}
            {s && <span className="chip plain">opened {utc(s.openedAt).slice(0, 16)}</span>}
          </div>
        </div>
        <div className="head-side"><Obj name={q.data && !s && !q.loading ? "session-missing" : "head-session"} size={132} className="head-art" eager float alt="" /></div>
      </div>
      {q.loading ? <section className="tray"><Loading rows={6} /></section> : q.error ? <section className="tray"><ErrorState error={q.error} retry={q.reload} /></section> : !s ? (
        <section className="tray">
          <StateCard kind="empty" art="session-missing" tag="Not found" title={`There is no session #${valid ? id : "?"} on SessionHub v2`} action={<BtnLink className="btn small primary" to="/explorer">Back to sessions</BtnLink>}>
            <p>
              {!valid ? "Session ids are whole numbers starting at 1." : q.data?.count ? `Ids run from 1 to ${q.data.count} on the live hub.` : "No session has been opened on the live hub yet."} Ids restart with each
              SessionHub deployment; sessions on retired hubs are on stellar.expert.
            </p>
          </StateCard>
        </section>
      ) : (
        <div className="stack">
          <Tray title="Overview" art="head-session" foot={<Ext href={contractUrl(NET, NET.sessionHub)}>SessionHub v2</Ext>} footEnd={<Fresh at={q.at} loading={q.loading} />}>
            <dl className="kv cols">
              <div className="kv-row"><dt><b>Status</b></dt><dd>{status && <span className={`chip ${status[0]}`}>{status[1]}</span>}</dd></div>
              <div className="kv-row"><dt><b>Stake each</b></dt><dd>{xlm(s.stake)} {tokenName(s.token, NET)}</dd></div>
              <div className="kv-row"><dt><b>Opened</b></dt><dd>{utc(s.openedAt)}</dd></div>
              <div className="kv-row"><dt><b>Timeout</b><span>refund allowed after</span></dt><dd>{utc(s.timeoutAt)}</dd></div>
              <div className="kv-row"><dt><b>drand round</b><span>named before it existed</span></dt><dd>{String(s.beaconRound)}</dd></div>
              <div className="kv-row"><dt><b>Oracle</b></dt><dd>{s.oracle ? <>{s.oracle.asset}/USD{s.oracle.contract === NET.oracle ? " · Reflector" : ""}</> : "none"}</dd></div>
            </dl>
          </Tray>
          <div className="grid-2">
            <Tray title="Players" count={`${s.deposited.filter(Boolean).length}/${s.players.length} deposited`} flush>
              <div className="table-scroll">
                <table className="t">
                  <thead><tr><th>Account</th><th>Deposit</th>{s.payouts.length > 0 && <th className="num">Payout</th>}</tr></thead>
                  <tbody>
                    {s.players.map((p, i) => (
                      <tr key={p}>
                        <td><a className="id" href={accountUrl(NET, p)} target="_blank" rel="noreferrer">{short(p, 8, 6)} ↗</a></td>
                        <td>{s.deposited[i] ? <span className="chip ok">deposited</span> : <span className="chip plain">not yet</span>}</td>
                        {s.payouts.length > 0 && <td className="num mono">{xlm(s.payouts[i] ?? 0n)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Tray>
            <Tray title="Keys and commitments">
              <dl className="kv">
                <div className="kv-row"><dt><b>Enclave key</b><span>ed25519; ML-DSA-65 twin bound at registration</span></dt><dd>{s.enclave}</dd></div>
                <div className="kv-row"><dt><b>Seed commitment</b><span>sha256 of the enclave's seed</span></dt><dd>{s.seedCommitment}</dd></div>
                <div className="kv-row"><dt><b>State root · nonce</b></dt><dd>{s.stateRoot} · {String(s.nonce)}</dd></div>
              </dl>
            </Tray>
          </div>
          <Tray title="Contracts">
            <dl className="kv">
              <div className="kv-row"><dt><b>Creator</b></dt><dd><a href={accountUrl(NET, s.creator)} target="_blank" rel="noreferrer">{s.creator}</a></dd></div>
              <div className="kv-row"><dt><b>Token</b><span>SAC</span></dt><dd>{s.token === NET.nativeToken ? `${s.token} (native XLM)` : s.token === NET.usdcToken ? `${s.token} (testnet USDC)` : s.token}</dd></div>
              <div className="kv-row"><dt><b>Oracle feed</b><span>SEP-40, re-read at settle</span></dt><dd>{s.oracle ? <a href={contractUrl(NET, s.oracle.contract)} target="_blank" rel="noreferrer">{s.oracle.contract}</a> : "none"}</dd></div>
              {s.oracle && <div className="kv-row"><dt><b>Last mark</b><span>latest checkpoint or settle</span></dt><dd>{s.mark.timestamp > 0n ? `${usd14(s.mark.price)} USD at ${utc(Number(s.mark.timestamp))}` : "no checkpoint yet"}</dd></div>}
            </dl>
          </Tray>
          <Tray title="Transactions" count={txs.length} flush foot={<span>Recorded by this repo's tests and scripts</span>}>
            {txs.length === 0 ? <Empty title="No recorded transactions for this session" art="empty-tape">Sessions opened by others still show above; their transactions are on stellar.expert.</Empty> : (
              <div className="table-scroll">
                <table className="t">
                  <thead><tr><th>What</th><th>Transaction</th><th>When (UTC)</th></tr></thead>
                  <tbody>
                    {txs.map((r, i) => (
                      <RowIn as="tr" i={i} key={i}>
                        <td className="wrap-cell"><span className="op"><span className="op-ico" aria-hidden="true"><svg viewBox="0 0 16 16" width="13" height="13"><path d="M9 1L3 9h4l-1 6 6-8H8l1-6z" fill="currentColor" /></svg></span>{r.label}</span></td>
                        <td>{r.tx && <Ext href={txUrl(NET, r.tx)} className="mono">{short(r.tx, 8, 6)}</Ext>}</td>
                        <td className="mono dim">{r.at.replace("T", " ").slice(0, 16)}</td>
                      </RowIn>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Tray>
        </div>
      )}
    </main>
  );
}
