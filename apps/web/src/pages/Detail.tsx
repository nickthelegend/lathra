import { Link, useParams } from "react-router-dom";
import { Empty, ErrorState, Ext, Fresh, Loading, Tray } from "../components/Ui";
import { NET, RUNS, accountUrl, contractUrl, deployment, readHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { short, utc, xlm, tokenName, usd14 } from "../lib/format";
import { AttestationView } from "./AttestationView";
import { Reveal as RowIn } from "../motion/kit";
import { More } from "../components/Art";

function Back() {
  return <Link className="back" to="/explorer">← Explorer</Link>;
}

export function AttestationDetail() {
  const { hash = "" } = useParams();
  const q = useAsync(async () => {
    const hub = await readHub();
    const att = await hub.getAttestation(hash);
    const allowed = att ? await hub.isMeasurementAllowed(att.measurement) : null;
    return { att, allowed };
  }, [hash]);
  const tx = RUNS.find((r) => r.label.startsWith("verify_quote") && JSON.stringify(r.result ?? "").includes(hash));
  return (
    <main className="wrap">
      <div className="page-head">
        <div>
          <Back />
          <h1>Attestation</h1>
          <p className="mono" style={{ overflowWrap: "anywhere" }}>{hash}</p>
        </div>
        <More name="attestation-head" size={120} className="head-art" eager />
      </div>
      <Tray
        title="Report"
        end={q.data?.allowed && (q.data.allowed.allowed ? <span className="chip ok">allowlisted: {q.data.allowed.label}</span> : <span className="chip plain">measurement not allowlisted</span>)}
        foot={tx?.tx ? <Ext href={txUrl(NET, tx.tx)}>Verified in tx {short(tx.tx, 8, 6)}</Ext> : <Ext href={contractUrl(NET, NET.sessionHub)}>SessionHub</Ext>}
        footEnd={<Fresh at={q.at} loading={q.loading} />}
      >
        {q.loading ? <Loading rows={5} /> : q.error ? <ErrorState error={q.error} retry={q.reload} /> : q.data?.att ? (
          <>
            <AttestationView att={q.data.att} sample={tx?.label.includes("SAMPLE")} />
            <p className="dim" style={{ fontSize: 13 }}>Recorded at ledger {q.data.att.ledger}, {utc(q.data.att.verifiedAt)}.</p>
          </>
        ) : (
          <Empty title="No attestation with this hash">Only quotes that passed verify_quote or register_enclave are recorded.</Empty>
        )}
      </Tray>
    </main>
  );
}

export function SessionDetail() {
  const { id = "0" } = useParams();
  const q = useAsync(async () => (await readHub()).getSession(BigInt(id)), [id]);
  const re = new RegExp(`#${id}(?![0-9])|session #${id}(?![0-9])`);
  // session ids restart per SessionHub deployment: only runs against the current hub
  const txs = RUNS.filter((r) => r.at >= deployment.deployedAt && re.test(r.label)).slice().reverse();
  const s = q.data;
  return (
    <main className="wrap">
      <div className="page-head">
        <div>
          <Back />
          <h1>Session #{id}</h1>
          {s && <p>{s.players.length} {s.oracle ? "traders" : "players"} · {xlm(s.stake)} {tokenName(s.token, NET)} each{s.oracle ? ` · ${s.oracle.asset}/USD oracle` : ""} · drand round {String(s.beaconRound)}</p>}
        </div>
        {s && (s.status === "settled"
          ? <img className="art float head-art" src="/art/ui/step-settle.webp" width={120} height={120} alt="Two halves of a seal pressed together: settled" decoding="async" />
          : <More name={s.status === "refunded" ? "session-refund" : "session-open"} size={120} className="head-art" eager />)}
        {s && (
          <div className="stamp" style={{ textTransform: "none" }}>
            {s.status === "settled" ? <span className="chip ok">settled</span> : s.status === "refunded" ? <span className="chip plain">refunded</span> : <span className="chip hot">open</span>}
          </div>
        )}
      </div>
      <div className="stack">
        <Tray title="On chain" foot={<Ext href={contractUrl(NET, NET.sessionHub)}>SessionHub</Ext>} footEnd={<Fresh at={q.at} loading={q.loading} />}>
          {q.loading ? <Loading rows={5} /> : q.error ? <ErrorState error={q.error} retry={q.reload} /> : s && (
            <dl className="kv" style={{ margin: 0 }}>
              <div className="kv-row"><dt><b>Players</b><span>deposit status</span></dt>
                <dd style={{ display: "grid", gap: 6 }}>
                  {s.players.map((p, i) => (
                    <span key={p}><a href={accountUrl(NET, p)} target="_blank" rel="noreferrer">{p}</a> {s.deposited[i] ? "· deposited" : "· not deposited"}</span>
                  ))}
                </dd>
              </div>
              <div className="kv-row"><dt><b>Creator</b></dt><dd>{s.creator}</dd></div>
              <div className="kv-row"><dt><b>Token</b><span>SAC</span></dt><dd>{s.token === NET.nativeToken ? `${s.token} (native XLM)` : s.token === NET.usdcToken ? `${s.token} (testnet USDC)` : s.token}</dd></div>
              <div className="kv-row"><dt><b>Enclave key</b><span>ed25519; its ML-DSA-65 twin is bound at registration</span></dt><dd>{s.enclave}</dd></div>
              <div className="kv-row"><dt><b>Oracle</b><span>SEP-40 feed re-read at settle</span></dt><dd>{s.oracle ? <>{s.oracle.asset}/USD · <a href={contractUrl(NET, s.oracle.contract)} target="_blank" rel="noreferrer">{s.oracle.contract}</a>{s.oracle.contract === NET.oracle ? " (Reflector)" : ""}</> : "none"}</dd></div>
              {s.oracle && <div className="kv-row"><dt><b>Last mark</b><span>from the latest checkpoint or settle</span></dt><dd>{s.mark.timestamp > 0n ? `${usd14(s.mark.price)} USD at ${utc(Number(s.mark.timestamp))}` : "no checkpoint yet"}</dd></div>}
              <div className="kv-row"><dt><b>Seed commitment</b><span>sha256 of the enclave's secret seed</span></dt><dd>{s.seedCommitment}</dd></div>
              <div className="kv-row"><dt><b>drand round</b><span>named before it existed</span></dt><dd>{String(s.beaconRound)}</dd></div>
              <div className="kv-row"><dt><b>Opened</b></dt><dd>{utc(s.openedAt)}</dd></div>
              <div className="kv-row"><dt><b>Timeout</b><span>refund allowed after</span></dt><dd>{utc(s.timeoutAt)}</dd></div>
              <div className="kv-row"><dt><b>State root · nonce</b></dt><dd>{s.stateRoot} · {String(s.nonce)}</dd></div>
              {s.payouts.length > 0 && <div className="kv-row"><dt><b>Payouts</b><span>{tokenName(s.token, NET)}</span></dt><dd>{s.payouts.map((p) => xlm(p)).join(" · ")}</dd></div>}
            </dl>
          )}
        </Tray>
        <Tray title="Transactions" count={txs.length} flush foot={<span>Recorded by this repo's tests and scripts</span>}>
          {txs.length === 0 ? <Empty title="No recorded transactions for this session" art="empty-sessions">Sessions opened by others still appear above; their txs are on stellar.expert.</Empty> : (
            <div className="table-scroll">
              <table className="t">
                <thead><tr><th>When (UTC)</th><th>What</th><th>Transaction</th></tr></thead>
                <tbody>
                  {txs.map((r, i) => (
                    <RowIn as="tr" i={i} key={i}>
                      <td className="mono dim">{r.at.replace("T", " ").slice(0, 16)}</td>
                      <td style={{ whiteSpace: "normal", minWidth: 260 }}>{r.label}</td>
                      <td className="mono">{r.tx && <Ext href={txUrl(NET, r.tx)}>{short(r.tx, 8, 6)}</Ext>}</td>
                    </RowIn>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Tray>
      </div>
    </main>
  );
}
