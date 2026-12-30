/** /explorer: every round as a row with its orders behind the curtain, plus quotes, enclaves, the beacon and this repo's transactions. */
import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { fetchRound, roundAt, verifyRound, type Attestation } from "@lathra/sdk";
import { Blank, Unread, Wait } from "../components/Blank";
import { Bytes } from "../components/Bytes";
import { NET, RETIRED, RUNS, contractUrl, isQuoteHash, readBeacon, readHub, readRetiredHub, txUrl } from "../lib/net";
import { useAsync } from "../lib/useAsync";
import { useNow } from "../lib/useNow";
import { machineOf } from "../lib/machines";
import { isAttested, keepRounds, keptRounds, lookUpRound, recentSessions, sessionHash, type Listed } from "../lib/sessions";
import { STATE, amount, pot, stateOf } from "../lib/sessionState";
import { ago, money, shares, short, tokenName, utc } from "../lib/format";
import { archive, findHash, merged, recentTransactions, type Entry } from "../lib/transactions";
import { type Kind } from "../lib/runs";
import { AnimatePresence, Btn, BtnLink, Indicator, Reveal, motion, useGroupId } from "../motion/kit";

const TABS = [
  ["sessions", "Rounds"],
  ["attestations", "Quotes"],
  ["enclaves", "Enclaves"],
  ["beacon", "Randomness"],
  ["txs", "Transactions"],
] as const;
type TabId = (typeof TABS)[number][0];

export function Explorer() {
  const [sp, setSp] = useSearchParams();
  const tab = (TABS.find(([k]) => k === sp.get("tab"))?.[0] ?? "sessions") as TabId;
  const group = useGroupId("ex-tab");
  const rounds = useRounds(tab === "sessions");
  // the rounds come first: the other counts need a good twenty requests, and Stellar answers a few at a time
  const now = rounds.live || !!rounds.failed || tab !== "sessions";
  const [go, setGo] = useState(now);
  useEffect(() => { if (now) setGo(true); }, [now]);
  const rest = useAsync(async (): Promise<Partial<Record<TabId, number>>> => {
    if (!go) return {};
    const [atts, older, encl] = await Promise.all([liveQuotes(), oldQuotes(), readHub().then((h) => h.listEnclaves())]);
    return { attestations: atts.length + older.length, enclaves: encl.length };
  }, [go]);
  const [recent, setRecent] = useState<Entry[]>([]);
  const feed = useAsync(async () => {
    if (tab !== "txs") return;
    const events = await recentTransactions(NET);
    setRecent(events);
  }, [tab]);
  useEffect(() => {
    if (tab !== "txs") return;
    const timer = setInterval(() => document.visibilityState === "visible" && feed.reload(), 15_000);
    return () => clearInterval(timer);
  }, [tab, feed.reload]);
  const entries = useMemo(() => merged(SAVED, recent), [recent]);
  const counts: Partial<Record<TabId, number>> = { ...rest.data, txs: tab === "txs" ? entries.length : undefined, sessions: rounds.live ? (rounds.rows![0]?.n ?? 0) : undefined };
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
              {counts[k] !== undefined && <small>{counts[k]}</small>}
            </button>
          ))}
        </div>
        <Search entries={entries} />
      </div>
      <div role="tabpanel" className="ex-stage" data-tab={tab}>
        {tab === "sessions" && <Rounds {...rounds} />}
        {tab === "attestations" && <Quotes />}
        {tab === "enclaves" && <Enclaves />}
        {tab === "beacon" && <Beacon />}
        {tab === "txs" && <Transactions entries={entries} failed={!!feed.error} retry={feed.reload} />}
      </div>
    </main>
  );
}

/** A round's number or hash, or a 64-character quote hash, goes straight to its page. */
function Search({ entries }: { entries: Entry[] }) {
  const [hit, setHit] = useState<Entry | null>(null);
  const nav = useNavigate();
  const [v, setV] = useState("");
  const [bad, setBad] = useState("");
  const [busy, setBusy] = useState(false);
  async function go(e: FormEvent) {
    e.preventDefault();
    const quote = v.trim().replace(/^0x/i, "").toLowerCase();
    setBad("");
    setHit(null);
    setBusy(true);
    try {
      if (isQuoteHash(quote)) {
        const entry = await findHash(NET, quote, entries);
        if (entry) return setHit(entry);
        return nav(`/explorer/attestation/${quote}`);
      }
      const id = await lookUpRound(v);
      if (id === "old") setBad("Too old for a number. Use its id.");
      else if (id) nav(`/explorer/session/${id}`);
      else setBad("Not found here");
    } catch {
      setBad("Not connected. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="ex-search" onSubmit={go} role="search">
      <input aria-label="Round, draw, transaction or quote hash" readOnly={busy} aria-invalid={!!bad} aria-describedby={bad ? "ex-msg" : undefined} value={v} onChange={(e) => { setV(e.target.value); setBad(""); setHit(null); }} placeholder="Round, draw or hash" spellCheck={false} autoComplete="off" />
      <button type="submit" aria-label="Search" disabled={busy}><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M9 3a6 6 0 1 0 3.6 10.8l3.3 3.3 1.4-1.4-3.3-3.3A6 6 0 0 0 9 3Zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z" fill="currentColor" /></svg></button>
      {hit && <p role="status">{hit.name} {hit.draw && short(hit.draw)} · {hit.tx
        ? <a className="link4" href={txUrl(NET, hit.tx)} target="_blank" rel="noreferrer">Stellar Expert ↗</a>
        : <a className="link4" href={contractUrl(NET, NET.vrf!)} target="_blank" rel="noreferrer">Draw contract ↗</a>}</p>}
      {bad && <p id="ex-msg" role="alert">{bad}</p>}
    </form>
  );
}

/** Rounds on one screen; the button shows the rest. */
const FIRST = 6;

interface RoundList {
  /** undefined until there is a real one to show */
  rows?: Listed[];
  /** read from Stellar on this visit; before that, `rows` are the finished ones this browser kept */
  live: boolean;
  failed?: Error;
  reload: () => void;
}

function useRounds(shown: boolean): RoundList {
  const [got, setGot] = useState(() => { const kept = keptRounds(); return { rows: kept.length ? kept : undefined, live: false }; });
  const { error, reload } = useAsync(async () => {
    const rows = await recentSessions(40);
    keepRounds(rows);
    setGot({ rows, live: true });
  });
  useEffect(() => {
    if (!shown) return;
    const id = setInterval(() => document.visibilityState === "visible" && reload(), 15_000);
    return () => clearInterval(id);
  }, [reload, shown]);
  return { ...got, failed: error, reload };
}

function Rounds({ rows: list, live, failed, reload }: RoundList) {
  const nav = useNavigate();
  const [pick, setPick] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  if (!list) return failed ? <Unread error={failed} retry={reload} /> : <Wait />;
  if (!list.length) return <Blank art="session-missing" title="No round yet."><BtnLink className="btn4 hot xl" to="/trade">Start one</BtnLink></Blank>;
  const rows = all ? list : list.slice(0, FIRST);
  const at = rows.some((r) => String(r.session.id) === pick) ? pick : String(rows[0].session.id);
  return (
    <div className="rl">
      {failed && <p className="rl-old" role="alert">Stellar did not answer.<button type="button" className="link4" onClick={reload}>Try again</button></p>}
      <ol aria-label="Rounds, newest first" aria-busy={!live}>
        {rows.map((r, i) => {
          const id = String(r.session.id);
          const to = `/explorer/session/${id}`;
          return (
            <Reveal as="li" i={Math.min(i, FIRST)} key={r.hub.contract + id} className={id === at ? "on" : ""}
              onPointerEnter={(e: PointerEvent) => e.pointerType === "mouse" && setPick(id)}
              // a finger picks first and opens second; a mouse has picked already
              onClick={() => (id === at ? nav(to) : setPick(id))}>
              <RoundRow r={r} to={to} focus={() => setPick(id)} />
            </Reveal>
          );
        })}
      </ol>
      {!all && list.length > FIRST && <button type="button" className="btn4" onClick={() => setAll(true)}>Show {list.length}</button>}
    </div>
  );
}

const result = ({ session: s }: Listed): [string, string] =>
  s.status === "settled" ? ["Paid", shares(s.payouts).map(money).join(" / ")] : [s.status === "refunded" ? "Returned" : "Staked", amount(s.status === "refunded" ? s.stake * BigInt(s.players.length) : pot(s))];

/** The ledger's side of a round. The orders are not on it, so a piece of the curtain stands in their place. */
function RoundRow({ r, to, focus }: { r: Listed; to: string; focus: () => void }) {
  const { session: s, hub } = r;
  const [k, v] = result(r);
  const state = stateOf(s);
  return (
    <>
      <Link className="rl-name" to={to} onFocus={focus} onClick={(e) => e.stopPropagation()}><b>Round {r.n}</b><code>{sessionHash(s.id)}</code></Link>
      <span className="rl-veil"><small>Orders</small><i role="img" aria-label="hidden" /></span>
      <span className="rl-pay"><small>{k}</small><b>{v} <em>{tokenName(s.token, NET)}</em></b></span>
      <span className="rl-tags">
        <span className={`st-${state}`}>{STATE[state]}</span>
        {hub.kind === "practice" && <span className="c4 warn">Not attested</span>}
        {isAttested(s, hub) && <span className="c4">Attested</span>}
        {isAttested(s, hub) && machineOf(s.enclave) && <span className="c4 gone">Machine deleted</span>}
        {hub.kind === "retired" && <span className="c4">Old contract</span>}
      </span>
    </>
  );
}

function useCut<T>(rows: T[], size = 6): [T[], (() => void) | null] {
  const [all, setAll] = useState(false);
  return [all ? rows : rows.slice(0, size), !all && rows.length > size ? () => setAll(true) : null];
}

/** Quotes a SessionHub has verified in a transaction: the live contract's, then the ones older deployments still hold. */
type QuoteRow = { att: Attestation; hub: string };
const liveQuotes = async (): Promise<QuoteRow[]> => (await (await readHub()).listAttestations()).map((att) => ({ att, hub: NET.sessionHub }));
/** Nothing new is written there, so they are read once. */
let old: Promise<QuoteRow[]> | null = null;
const oldQuotes = () => (old ??= Promise.all(RETIRED.map(async (r) => {
  const hub = await readRetiredHub(r.contract);
  // an older hub without this reader is skipped
  return (await hub.listAttestations().catch(() => [])).map((att) => ({ att, hub: r.contract }));
})).then((all) => all.flat(), (e) => { old = null; throw e; }));

function Quotes() {
  const live = useAsync(liveQuotes), before = useAsync(oldQuotes);
  if (live.error) return <Unread error={live.error} retry={live.reload} />;
  const rows = [...(live.data ?? []), ...(live.data && before.data ? before.data : [])];
  if (!live.data || (!rows.length && before.loading)) return <Wait />;
  if (!rows.length && !before.error) return <Blank art="att-none" title="No quote on chain yet."><BtnLink className="btn4 hot xl" to="/explorer/verify">Check a quote</BtnLink></Blank>;
  return (
    <div className="qt4">
      {rows.slice(0, 6).map(({ att, hub }) => (
        <Link key={hub + att.quoteHash} to={`/explorer/attestation/${att.quoteHash}`} className="qt-card">
          <Bytes hex={[att.mrtd, att.rtmr0, att.rtmr1, att.rtmr2, att.rtmr3]} />
          <span className="row4"><b>{att.quoteHash.slice(0, 6)}</b><span className="end">{utc(att.verifiedAt).slice(0, 10)}</span>{machineOf(att.quoteHash) && <span className="c4">Our machine</span>}{hub !== NET.sessionHub && <span className="c4 warn">Old contract</span>}</span>
        </Link>
      ))}
      {before.error && <Btn className="btn4 xl" onClick={before.reload}>Older ones didn’t load. Try again</Btn>}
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
        <BtnLink className="btn4 hot xl" to="/docs/run#in-a-secure-machine">What it needs</BtnLink>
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
              <td>{machineOf(e.sessionKey) ? "Machine deleted" : e.revoked ? "Revoked" : e.expiresAt * 1000 < Date.now() ? "Expired" : "Active"}</td>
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
const KINDS: [Kind, string][] = [["round", "Rounds"], ["beacon", "Randomness"], ["quote", "Quotes"], ["refused", "Refused"], ["setup", "Setup"]];
const SAVED = archive(RUNS);

function Transactions({ entries, failed, retry }: { entries: Entry[]; failed: boolean; retry: () => void }) {
  const [list, setList] = useState(false);
  const [kind, setKind] = useState<Kind | null>(null);
  const [over, setOver] = useState<Entry | null>(null);
  const shown = useMemo(() => entries.filter((t) => !kind || t.kind === kind), [entries, kind]);
  const [cut, more] = useCut(shown);
  const say = shown.find((t) => over && t.tx === over.tx) ?? shown[0];
  return (
    <div className="tx4">
      <p>Saved list to {utc(SAVED[0].at)}, plus Stellar's last hours</p>
      {failed && <p role="alert">Not connected. <button className="link4" onClick={retry}>Try again</button></p>}
      <div className="tx-kinds" role="group" aria-label="Kind">
        {KINDS.map(([k, label]) => (
          <button key={k} type="button" className={`tx-${k} ${kind === k ? "on" : ""}`} aria-pressed={kind === k} onClick={() => { setKind(kind === k ? null : k); setOver(null); }}>
            {label}<small>{entries.filter((t) => t.kind === k).length}</small>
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
                  <td>{r.tx ? <a href={txUrl(NET, r.tx)} target="_blank" rel="noreferrer">{short(r.tx, 6, 4)}</a> : "Not recorded"}</td>
                </Reveal>
              ))}
            </tbody>
          </table>
          {more && <button type="button" className="btn4" onClick={more}>All {shown.length}</button>}
        </>
      ) : (
        <>
          <a className="tx-say" href={say.tx ? txUrl(NET, say.tx) : undefined} target="_blank" rel="noreferrer"><b className={`tx-${say.kind}`}>{say.name}</b><span>{ago(say.at)}</span></a>
          <div className="tx-wall" role="img" aria-label={`${entries.length} transactions, one pane each`} onPointerLeave={(e) => e.pointerType === "mouse" && setOver(null)}>
            {entries.map((t, i) => (
              // a mouse previews and opens; a finger previews, and the line above opens
              <a key={i} tabIndex={-1} className={`tx-${t.kind} ${kind && kind !== t.kind ? "off" : ""} ${t === say ? "at" : ""}`} style={{ animationDelay: `${Math.min(i * 4, 480)}ms` }} href={t.tx ? txUrl(NET, t.tx) : undefined} target="_blank" rel="noreferrer" onPointerEnter={() => setOver(t)} onClick={(e) => (e.nativeEvent as globalThis.PointerEvent).pointerType !== "mouse" && e.preventDefault()} />
            ))}
          </div>
        </>
      )}
      <button type="button" className="btn4 ex-list" onClick={() => setList(!list)}>{list ? "Wall" : "List"}</button>
    </div>
  );
}
