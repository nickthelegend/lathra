/** /explorer: every round as a drum you roll, plus quotes, enclaves, the beacon and this repo's transactions. */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { fetchRound, roundAt, verifyRound, type Attestation } from "@lathra/sdk";
import { Blank, Unread, Wait } from "../components/Blank";
import { Wheel, type WheelItem } from "../components/Wheel";
import { Bytes } from "../components/Bytes";
import { NET, RETIRED, RUNS, contractUrl, isQuoteHash, readBeacon, readHub, readRetiredHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { useNow } from "../lib/useNow";
import { countSessions, isSessionId, recentSessions, sessionName, type HubRef } from "../lib/sessions";
import { STATE, amount, pot, stateOf } from "../lib/sessionState";
import { ago, short, tokenName, utc } from "../lib/format";
import { AnimatePresence, BtnLink, Indicator, Reveal, motion, useGroupId } from "../motion/kit";

const TABS = [
  ["sessions", "Rounds"],
  ["attestations", "Quotes"],
  ["enclaves", "Enclaves"],
  ["beacon", "Beacon"],
  ["txs", "Transactions"],
] as const;
type TabId = (typeof TABS)[number][0];

export function Explorer() {
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.find(([k]) => k === sp.get("tab"))?.[0] ?? "sessions") as TabId;
  const group = useGroupId("ex-tab");
  const counts = useAsync(async (): Promise<Partial<Record<TabId, number>>> => {
    const hub = await readHub();
    const [rounds, atts, encl] = await Promise.all([countSessions(), loadQuotes(), hub.listEnclaves()]);
    return { sessions: rounds, attestations: atts.length, enclaves: encl.length, txs: RUNS.length };
  });
  const tabs = useRef<HTMLDivElement>(null);
  // on a phone the tabs scroll sideways; keep the open one in sight
  useEffect(() => { tabs.current?.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "center" }); }, [tab]);
  return (
    <main className="ex">
      <h1 className="sr">Explorer</h1>
      <div className="ex-top">
        <div ref={tabs} className="ex-tabs" role="tablist" aria-label="Explorer">
          {TABS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={k === tab} className={k === tab ? "on" : ""} onClick={() => setSp(k === "sessions" ? {} : { tab: k }, { replace: true })}>
              {k === tab && <Indicator group={group} />}
              <span>{label}</span>
              {counts.data?.[k] !== undefined && <small>{counts.data[k]}</small>}
            </button>
          ))}
        </div>
        <Search />
      </div>
      <div role="tabpanel" className="ex-stage" data-tab={tab}>
        {tab === "sessions" && <Rounds />}
        {tab === "attestations" && <Quotes />}
        {tab === "enclaves" && <Enclaves />}
        {tab === "beacon" && <Beacon />}
        {tab === "txs" && <Transactions />}
      </div>
    </main>
  );
}

/** A round number or a 64-character quote hash goes straight to its page. */
function Search() {
  const nav = useNavigate();
  const [v, setV] = useState("");
  const [bad, setBad] = useState(false);
  function go(e: FormEvent) {
    e.preventDefault();
    const s = v.trim().replace(/^#/, "").replace(/^0x/i, "");
    if (isSessionId(s)) return nav(`/explorer/session/${s}`);
    if (isQuoteHash(s)) return nav(`/explorer/attestation/${s.toLowerCase()}`);
    setBad(true);
  }
  return (
    <form className="ex-search" onSubmit={go} role="search">
      <input aria-label="Round number or quote hash" aria-invalid={bad} aria-describedby={bad ? "ex-msg" : undefined} value={v} onChange={(e) => { setV(e.target.value); setBad(false); }} placeholder="Round or quote hash" spellCheck={false} autoComplete="off" />
      <button type="submit" aria-label="Search"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M9 3a6 6 0 1 0 3.6 10.8l3.3 3.3 1.4-1.4-3.3-3.3A6 6 0 0 0 9 3Zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z" fill="currentColor" /></svg></button>
      {bad && <p id="ex-msg" role="alert">No such round or quote.</p>}
    </form>
  );
}

type Row = WheelItem & Awaited<ReturnType<typeof recentSessions>>[number];

function Rounds() {
  const [list, setList] = useState(false);
  const q = useAsync(async (): Promise<Row[]> => (await recentSessions(40)).map((x) => ({ ...x, key: `${x.hub.contract}${x.session.id}`, name: sessionName(x.session.id), to: `/explorer/session/${x.session.id}` })));
  const { reload } = q;
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && reload(), 15_000);
    return () => clearInterval(id);
  }, [reload]);
  if (q.error && !q.data) return <Unread error={q.error} retry={reload} />;
  if (!q.data) return <Wait />;
  if (!q.data.length) return <Blank art="session-missing" title="No round yet."><BtnLink className="btn4 hot xl" to="/trade">Start one</BtnLink></Blank>;
  return (
    <>
      {list ? <RoundsList rows={q.data} /> : <Wheel items={q.data} label="Rounds, newest first" lens={({ key: _, ...r }) => <Lens {...r} />} />}
      <button type="button" className="link4 ex-list" onClick={() => setList((l) => !l)}>{list ? "Wheel" : "List"}</button>
    </>
  );
}

const result = ({ session: s }: Pick<Row, "session">): [string, string] =>
  s.status === "settled" ? ["Paid", s.payouts.map(amount).join(" / ")] : [s.status === "refunded" ? "Returned" : "Staked", amount(s.status === "refunded" ? s.stake * BigInt(s.players.length) : pot(s))];

/** The ledger's side of a round. The orders are not on it, so they stay blacked out. */
function Lens(r: Omit<Row, "key">) {
  const { session: s, hub } = r;
  const [k, v] = result(r);
  const state = stateOf(s);
  return (
    <>
      <dl>
        <div className="lens-orders"><dt>Orders</dt><dd><i className="bar4" aria-label="hidden" /></dd></div>
        <div><dt>{k}</dt><dd>{v}<small>{tokenName(s.token, NET)}</small></dd></div>
      </dl>
      <span className="lens-tags">
        <span className={`c4 st-${state}`}>{STATE[state]}</span>
        {hub.kind === "practice" && <span className="c4 warn">Not attested</span>}
        {hub.kind === "retired" && <span className="c4">{hub.name}</span>}
      </span>
      <BtnLink className="btn4 hot xl lens-open" to={r.to}>Open</BtnLink>
    </>
  );
}

function useCut<T>(rows: T[], size = 6): [T[], (() => void) | null] {
  const [all, setAll] = useState(false);
  return [all ? rows : rows.slice(0, size), !all && rows.length > size ? () => setAll(true) : null];
}

function RoundsList({ rows }: { rows: Row[] }) {
  const nav = useNavigate();
  const [cut, more] = useCut(rows);
  return (
    <div className="ex-table">
      <table className="t4">
        <thead><tr><th>Round</th><th>When</th><th>Traders</th><th>Money</th><th>State</th></tr></thead>
        <tbody>
          {cut.map((r, i) => (
            <Reveal as="tr" i={i} key={r.key} onClick={() => nav(r.to)}>
              <td><Link to={r.to}>{r.name}</Link></td>
              <td>{ago(r.session.openedAt)}</td>
              <td>{r.session.deposited.filter(Boolean).length} of {r.session.players.length}</td>
              <td>{result(r)[1]} {tokenName(r.session.token, NET)}</td>
              <td>{STATE[stateOf(r.session)]}{r.hub.kind === "practice" && <span className="c4 warn">Not attested</span>}</td>
            </Reveal>
          ))}
        </tbody>
      </table>
      {more && <button type="button" className="btn4" onClick={more}>Show {rows.length}</button>}
    </div>
  );
}

/** Quotes a SessionHub has verified in a transaction. The one so far sits on a retired hub and says so. */
type QuoteRow = { att: Attestation; hub: string };
/** Quotes the live contract holds, then the ones older deployments still do. */
async function loadQuotes(): Promise<QuoteRow[]> {
  const live = (await (await readHub()).listAttestations()).map((att) => ({ att, hub: NET.sessionHub }));
  // an older hub without this reader is skipped
  const old = await Promise.all(RETIRED.map(async (r) => (await (await readRetiredHub(r.contract)).listAttestations().catch(() => [])).map((att) => ({ att, hub: r.contract }))));
  return [...live, ...old.flat()];
}

function Quotes() {
  const q = useAsync(loadQuotes);
  if (q.error) return <Unread error={q.error} retry={q.reload} />;
  if (!q.data) return <Wait />;
  if (!q.data.length) return <Blank art="att-none" title="No quote on chain yet."><BtnLink className="btn4 hot xl" to="/explorer/verify">Check a quote</BtnLink></Blank>;
  return (
    <div className="qt4">
      {q.data.slice(0, 6).map(({ att, hub }) => (
        <Link key={hub + att.quoteHash} to={`/explorer/attestation/${att.quoteHash}`} className="qt-card">
          <Bytes hex={[att.mrtd, att.rtmr0, att.rtmr1, att.rtmr2, att.rtmr3]} />
          <span className="row4"><b>{att.quoteHash.slice(0, 6)}</b><span className="end">{utc(att.verifiedAt).slice(0, 10)}</span>{hub !== NET.sessionHub && <span className="c4 warn">Retired contract</span>}</span>
        </Link>
      ))}
      <BtnLink className="btn4 hot xl" to="/explorer/verify">Check a quote</BtnLink>
    </div>
  );
}

function Enclaves() {
  const q = useAsync(async () => (await readHub()).listEnclaves());
  if (q.error) return <Unread error={q.error} retry={q.reload} />;
  if (!q.data) return <Wait />;
  if (!q.data.length)
    return (
      <Blank art="setup" chip="Setup required" title="No enclave yet.">
        <BtnLink className="btn4 hot xl" to="/docs/run#the-attested-venue">What it needs</BtnLink>
      </Blank>
    );
  return (
    <div className="ex-table">
      <table className="t4">
        <thead><tr><th>Key</th><th>Post-quantum key</th><th>Code</th><th>Expires</th><th>State</th></tr></thead>
        <tbody>
          {q.data.map((e) => (
            <tr key={e.sessionKey}>
              <td>{short(e.sessionKey, 8, 4)}</td><td>{short(e.pqKeyHash, 8, 4)}</td><td>{short(e.measurement, 8, 4)}</td><td>{utc(e.expiresAt)}</td>
              <td>{e.revoked ? "Revoked" : e.expiresAt * 1000 < Date.now() ? "Expired" : "Active"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** drand's clock: a new number every three seconds, and the last one the contract verified. */
function Beacon() {
  const now = useNow(250);
  const live = roundAt(Math.floor(now / 1000));
  const q = useAsync(async () => {
    const b = await readBeacon();
    const latest = await b.latest();
    const [rec, drand] = await Promise.all([b.getRound(latest), fetchRound(Number(latest))]);
    return { latest, rec, here: verifyRound(drand) && drand.randomness === rec?.randomness };
  });
  if (q.error) return <Unread error={q.error} retry={q.reload} />;
  return (
    <div className="bc4">
      <span className="bc-ring" key={live} aria-hidden="true" />
      <p className="bc-n" aria-label={`drand round ${live}`}>
        {String(live).split("").map((c, i) => (
          <span key={i} aria-hidden="true"><AnimatePresence mode="popLayout" initial={false}><motion.i key={c} initial={{ y: "70%", opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: "-70%", opacity: 0 }} transition={{ type: "spring", stiffness: 300, damping: 26 }}>{c}</motion.i></AnimatePresence></span>
        ))}
      </p>
      <p className="bc-l">drand round</p>
      {q.data?.rec && (
        <div className="row4 mid">
          <span className="c4">{q.data.here ? "Checked here" : "Mismatch"}</span>
          <a className="c4" href={contractUrl(NET, NET.beacon)} target="_blank" rel="noreferrer">Checked on chain · {ago(q.data.rec.verifiedAt)}</a>
        </div>
      )}
    </div>
  );
}

/** Real counts from testnet-runs.jsonl, bucketed into about 48 bars. */
type Kind = "round" | "beacon" | "quote" | "refused" | "setup";
const KINDS: [Kind, string][] = [["round", "Rounds"], ["beacon", "Beacon"], ["quote", "Quotes"], ["refused", "Refused"], ["setup", "Setup"]];
const NAMES: [RegExp, Kind, string][] = [
  [/REFUSED/, "refused", "Refused"],
  [/open_session/, "round", "Open"],
  [/deposit/, "round", "Deposit"],
  [/refund/, "round", "Refund"],
  [/settle/, "round", "Settle"],
  [/verify_mark/, "round", "Price check"],
  [/beacon\.commit/, "beacon", "Commit"],
  [/beacon\.reveal/, "beacon", "Reveal"],
  [/beacon\.submit/, "beacon", "Random number"],
  [/verify_quote/, "quote", "Quote check"],
  [/check_hybrid/, "quote", "Signature check"],
  [/disallow/, "quote", "Measurement off"],
  [/allow_/, "quote", "Measurement on"],
  [/^upload/, "setup", "Upload"],
  [/^deploy/, "setup", "Deploy"],
  [/^usdc/, "setup", "USDC swap"],
];
const named = (label: string): { kind: Kind; name: string } => {
  const hit = NAMES.find(([re]) => re.test(label));
  return hit ? { kind: hit[1], name: hit[2] } : { kind: "setup", name: label.split(/[:(]/)[0].trim() };
};
const TXS = RUNS.map((r) => ({ ...r, ...named(r.label), at: new Date(r.at).getTime() / 1000 }));

/** A wall with one pane per transaction this repo sent. Point at a kind and the others go dark. */
function Transactions() {
  const [list, setList] = useState(false);
  const [kind, setKind] = useState<Kind | null>(null);
  const [over, setOver] = useState<(typeof TXS)[number] | null>(null);
  const shown = useMemo(() => TXS.filter((t) => !kind || t.kind === kind), [kind]);
  const [cut, more] = useCut(shown);
  const say = over ?? shown[0];
  return (
    <div className="tx4">
      <div className="tx-kinds" role="group" aria-label="Kind">
        {KINDS.map(([k, label]) => (
          <button key={k} type="button" className={`tx-${k} ${kind === k ? "on" : ""}`} aria-pressed={kind === k} onClick={() => { setKind(kind === k ? null : k); setOver(null); }}>
            {label}<small>{TXS.filter((t) => t.kind === k).length}</small>
          </button>
        ))}
      </div>
      {list ? (
        <>
          <table className="t4">
            <thead><tr><th>What</th><th>When</th><th>Transaction</th></tr></thead>
            <tbody>
              {cut.map((r, i) => (
                <Reveal as="tr" i={Math.min(i, 8)} key={`${r.tx}${i}`}>
                  <td>{r.name}</td>
                  <td>{ago(r.at)}</td>
                  <td>{r.tx ? <a href={txUrl(NET, r.tx)} target="_blank" rel="noreferrer">{short(r.tx, 6, 4)}</a> : "By hand"}</td>
                </Reveal>
              ))}
            </tbody>
          </table>
          {more && <button type="button" className="btn4" onClick={more}>All {shown.length}</button>}
        </>
      ) : (
        <>
          <a className="tx-say" href={say.tx ? txUrl(NET, say.tx) : undefined} target="_blank" rel="noreferrer"><b className={`tx-${say.kind}`}>{say.name}</b><span>{ago(say.at)}</span></a>
          <div className="tx-wall" role="img" aria-label={`${TXS.length} transactions, one pane each`} onPointerLeave={(e) => e.pointerType === "mouse" && setOver(null)}>
            {TXS.map((t, i) => (
              // a mouse previews and opens; a finger previews, and the line above opens
              <a key={i} tabIndex={-1} className={`tx-${t.kind} ${kind && kind !== t.kind ? "off" : ""} ${t === say ? "at" : ""}`} style={{ animationDelay: `${Math.min(i * 4, 480)}ms` }} href={t.tx ? txUrl(NET, t.tx) : undefined} target="_blank" rel="noreferrer" onPointerEnter={() => setOver(t)} onClick={(e) => (e.nativeEvent as PointerEvent).pointerType !== "mouse" && e.preventDefault()} />
            ))}
          </div>
        </>
      )}
      <button type="button" className="btn4 ex-list" onClick={() => setList(!list)}>{list ? "Wall" : "List"}</button>
    </div>
  );
}
