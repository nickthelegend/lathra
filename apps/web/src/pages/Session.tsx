/** /explorer/session/:id: one round as a printed ticket. Its orders are blacked out because the ledger never had them. */
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { roundTxs, type RoundTx, type Session } from "@lathra/sdk";
import { Blank, Unread, Wait } from "../components/Blank";
import { Sheet, type SheetRow } from "../components/Sheet";
import { NET, RUNS, accountUrl, contractUrl, txUrl } from "../lib/net";
import { machineOf } from "../lib/machines";
import { ATTESTED, findSession, isAttested, roundNumber, sessionHash, type HubRef } from "../lib/sessions";
import { STATE, amount, stateOf } from "../lib/sessionState";
import { named } from "../lib/runs";
import { clock, money, shares, short, tokenName, usd14, utc } from "../lib/format";
import { useNames } from "../lib/names";
import { useAsync } from "../lib/useAsync";
import { useNow } from "../lib/useNow";
import { AnimatePresence, Btn, BtnLink, SPRING, motion, useReducedMotion } from "../motion/kit";

export function SessionPage() {
  const { id = "" } = useParams();
  const [sheet, setSheet] = useState(false);
  const q = useAsync(() => findSession(id), [id]);
  if (q.error) return <main className="tkp"><Unread error={q.error} retry={q.reload} /></main>;
  if (q.data === undefined) return <main className="tkp"><Wait /></main>;
  if (!q.data) return <main className="tkp"><Blank art="session-missing" title="No such round."><BtnLink className="btn4 hot xl" to="/explorer">All rounds</BtnLink></Blank></main>;
  const { session: s, hub } = q.data;
  return (
    <main className="tkp">
      <div className="tkt-set"><TicketCard s={s} hub={hub} /></div>
      <div className="row4 mid">
        <Btn className="btn4 white xl" onClick={() => setSheet(true)}>On chain</Btn>
        <BtnLink className="btn4 hot xl" to="/trade">Play a round</BtnLink>
      </div>
      <AnimatePresence>{sheet && <OnChain key="s" s={s} hub={hub} close={() => setSheet(false)} />}</AnimatePresence>
    </main>
  );
}

const hm = (t: number) => new Date(t * 1000).toISOString().slice(11, 16);
const BLANK_ROOT = /^0*$/;

function TicketCard({ s, hub }: { s: Session; hub: HubRef }) {
  const reduce = useReducedMotion();
  const state = stateOf(s);
  const n = useAsync(() => roundNumber(s.id, hub.contract), [String(s.id)]).data;
  const token = tokenName(s.token, NET);
  const paid = shares(s.players.map((_, i) => s.payouts[i] ?? (s.deposited[i] || s.status === "refunded" ? s.stake : 0n)));
  const names = useNames(s.players, hub.kind === "practice");
  const top = s.payouts.length ? s.payouts.reduce((a, b) => (b > a ? b : a)) : null;
  const even = top !== null && s.payouts.every((p) => p === top);
  const root = BLANK_ROOT.test(s.stateRoot) ? s.seedCommitment : s.stateRoot;
  return (
    <motion.article
      className={`tkt st-${state}`}
      aria-label={`Round ${sessionHash(s.id)}, ${STATE[state]}`}
      initial={reduce ? { opacity: 0 } : { clipPath: "inset(40% 0% 40% 0% round 36px)", scale: 1.04 }}
      animate={reduce ? { opacity: 1 } : { clipPath: "inset(0% 0% 0% 0% round 36px)", scale: 1 }}
      transition={{ ...SPRING, stiffness: 190, damping: 26 }}
    >
      <div className="tkt-main">
        <header>
          <h1>{n === null ? <code>{sessionHash(s.id)}</code> : <>Round {n ?? <span className="skeleton" />} <small>{sessionHash(s.id)}</small></>}</h1>
          {hub.kind === "practice" && <span className="ink4 warn">Not attested</span>}
          {isAttested(s, hub) && <span className="ink4">Attested</span>}
          {hub.kind === "retired" && <span className="ink4">{hub.name}</span>}
        </header>
        <div className={`tkt-pay n${Math.min(4, s.players.length)}`}>
          {paid.map((m, i) => (
            <p key={i} className={top !== null && s.payouts[i] === top && !even ? "win" : ""}><small>{names[i]}</small><b>{money(m)}</b></p>
          ))}
        </div>
        <div className="tkt-line"><span>{hm(s.openedAt)}</span><i /><span className="tkt-orders"><small>Orders</small><u className="bar4 dark" aria-label="hidden" /></span><i /><End s={s} state={state} /></div>
        <dl>
          <div><dt>Stake</dt><dd>{amount(s.stake)} {token}</dd></div>
          {s.mark.timestamp > 0n && <div><dt>{s.oracle?.asset ?? "Mark"}</dt><dd>${usd14(s.mark.price)}</dd></div>}
          <div><dt>Date</dt><dd>{utc(s.openedAt).slice(0, 10)}</dd></div>
          {isAttested(s, hub) && machineOf(s.enclave) && <div><dt>Machine</dt><dd>Since deleted</dd></div>}
        </dl>
      </div>
      <div className="tkt-stub">
        <Code hex={root} />
        <b className="stamp">{STATE[state]}</b>
      </div>
    </motion.article>
  );
}

function End({ s, state }: { s: Session; state: ReturnType<typeof stateOf> }) {
  const now = useNow();
  if (state === "open") return <span className="live">{clock(s.timeoutAt - now / 1000)}</span>;
  return <span>{state === "settled" ? "Paid" : state === "refunded" ? "Returned" : hm(s.timeoutAt)}</span>;
}

/** 256 bits as a printed code: the round's state root, or its seed commitment before there is one. */
function Code({ hex }: { hex: string }) {
  const bits = useMemo(() => (hex.match(/./g) ?? []).flatMap((c) => [8, 4, 2, 1].map((b) => (parseInt(c, 16) & b) > 0)), [hex]);
  return (
    <svg className="tkt-code" viewBox="0 0 16 16" shapeRendering="crispEdges" role="img" aria-label="State root as a code">
      {bits.map((on, i) => on && <rect key={i} x={i % 16} y={Math.floor(i / 16)} width="1" height="1" />)}
    </svg>
  );
}

function OnChain({ s, hub, close }: { s: Session; hub: HubRef; close: () => void }) {
  // numbered ids restart with every deployment, so only runs against the hub that holds this round count
  const names = useNames(s.players, hub.kind === "practice");
  const until = hub.kind === "retired" ? ATTESTED.deployedAt : "9";
  const re = new RegExp(`(#|session )${s.id}(?![0-9])`);
  const ours = RUNS.filter((r) => r.tx && r.at >= hub.deployedAt && r.at < until && re.test(r.label)).slice().reverse();
  // the round's own transactions, by the events its contract wrote. Stellar's server lists those for seven days
  const q = useAsync(() => roundTxs(NET, hub.contract, s), [String(s.id)]);
  const seen = q.data?.txs ?? [];
  const label = (t: RoundTx) => (t.what === "deposit" ? `Deposit · ${names[s.players.indexOf(t.player!)]}` : t.what === "opened" ? "Round opened" : "Checkpoint");
  const over = (what: string) => /settle|refund/.test(what);
  const txs: [string, string][] = seen.length
    ? seen.filter((t) => !over(t.what)).map((t) => [label(t), t.txHash])
    : ours.filter((r) => !over(r.label)).map((r) => [named(r.label).name, r.tx!]);
  const end = seen.find((t) => over(t.what))?.txHash ?? ours.find((r) => over(r.label) && !r.label.includes("REFUSED"))?.tx;
  const link = (href: string, text: string) => <a href={href} target="_blank" rel="noreferrer">{text}</a>;
  const rows: SheetRow[] = [
    ...(s.status === "open" ? [] : [
      [s.status === "settled" ? "Paid on Stellar" : "Refunded on Stellar", end ? link(txUrl(NET, end), short(end, 8, 6)) : q.error ? "Stellar did not answer" : !q.data ? "Looking" : q.data.old ? "Too old to look up. Stellar's server lists 7 days." : "Not found"] as SheetRow,
      null,
    ]),
    ["Contract", link(contractUrl(NET, hub.contract), short(hub.contract, 6, 6))],
    ["Round id", String(s.id)],
    ["Opened", utc(s.openedAt)],
    ["Refund from", utc(s.timeoutAt)],
    ["drand round", String(s.beaconRound)],
    null,
    ...s.players.map((p, i): SheetRow => [names[i], <>{link(accountUrl(NET, p), short(p, 6, 6))} {s.deposited[i] ? "" : "· no deposit"}</>]),
    ["Opened by", link(accountUrl(NET, s.creator), short(s.creator, 6, 6))],
    null,
    ["Venue key", s.enclave],
    ["Seed commitment", s.seedCommitment],
    ["State root", s.stateRoot],
    ["Nonce", String(s.nonce)],
    ["Token", link(contractUrl(NET, s.token), `${tokenName(s.token, NET)} · ${short(s.token, 6, 6)}`)],
    ["Oracle", s.oracle ? link(contractUrl(NET, s.oracle.contract), `${s.oracle.asset}/USD${s.oracle.contract === NET.oracle ? " · Reflector" : ""}`) : "None"],
    ...(s.mark.timestamp > 0n ? [["Mark", `$${usd14(s.mark.price)} at ${utc(Number(s.mark.timestamp))}`] as SheetRow] : []),
    ...(txs.length ? [null, ...txs.map(([what, tx]): SheetRow => [what, link(txUrl(NET, tx), short(tx, 8, 6))])] : []),
  ];
  return <Sheet title={sessionHash(s.id)} rows={rows} close={close} />;
}
