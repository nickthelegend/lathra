/**
 * One trading round in this browser: fund, open, deposit, trade, cash out.
 * Every step is a real testnet transaction signed by a burner key kept here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Buffer } from "buffer";
import { useNavigate } from "react-router-dom";
import { Keypair } from "@stellar/stellar-sdk";
import {
  BeaconContract, LathraError, beaconTx, PriceFeed, SentError, SequencerError, SessionHub, balances, buyTestUsdc, friendbot, hasAccount, keypairSigner, onLedger, practiceNet, priceToMicro, reach, roundAt, roundTime, roundTxs, topUpsUsed,
  type AccountMsg, type Asker, type Balances, type BatchRecord, type LathraNetwork, type MarketSocket, type MarketState, type OrderEnvelope, type PerpOrder,
  type PrivateEvent, type SequencerStatus, type ServerMsg, type Session, type WatchMsg,
} from "@lathra/sdk";
import { shares } from "./format";
import { NET } from "./net";
import { everywhere, placeOf, type Place, type Room, type Where } from "./place";
import { plain } from "./plain";
import { useAsync } from "./useAsync";
import { Arrivals } from "./arrivals";
import { waits } from "./waits";

/** Margin each trader puts into a round: 100 USDC. */
export const STAKE = 1_000_000_000n;
const SWAP_XLM = "200";
/** What friendbot gives a new account. */
const FAUCET_XLM = 10_000;
const DECIMALS = 14;

// ------------------------------------------------------------ who, where, how much

const saved = (key: string, make: () => string) => {
  let v = localStorage.getItem(key);
  if (!v) localStorage.setItem(key, (v = make()));
  return v;
};
/** A testnet burner key kept in this browser only (two browsers = two traders). */
export function useBurner(): Keypair {
  return useState(() => Keypair.fromSecret(saved("lathra.burner", () => Keypair.random().secret())))[0];
}

/** Proves to the venue who asks: what belongs to one trader is only told to them. */
export const asker = (kp: Keypair): Asker => ({ address: kp.publicKey(), sign: (m) => Buffer.from(kp.sign(Buffer.from(m, "utf8"))).toString("hex") });

/** Set once this burner has an account on the ledger; before that there is nothing to look up. */
const FUNDED = "lathra.funded";
/** When friendbot was asked for this burner, in ms: a page that is reloaded meanwhile waits for that money and does not ask twice. */
const ASKED = "lathra.asked";
const FRIENDBOT_MS = 15_000;
export function useBalances(address: string) {
  const [bal, setBal] = useState<Balances | null>(null);
  const refresh = useCallback(async () => {
    if (localStorage.getItem(FUNDED) !== address) return null;
    const b = await balances(address).catch(() => null);
    setBal(b);
    return b;
  }, [address]);
  useEffect(() => void refresh(), [refresh]);
  return { bal, refresh };
}

export type Venue =
  | { kind: "loading" }
  /** `freeAt`: no new round can start now, but one can then, in unix seconds */
  | { kind: "ready"; at: Place; status: SequencerStatus; freeAt: number | null }
  | { kind: "setup" }
  /** no answer from `since` to `asked`, the last try, in ms */
  | { kind: "offline"; since: number; asked: number };
/** Tries follow each other within 28 s. After a longer gap this device slept: nobody was asked meanwhile, so the count starts again. */
const SLEPT_MS = 30_000;
/** Why no round of private perps can start there now. On encrypted accounts there is one place, and everything else may still be free. */
export const busyOf = (status: SequencerStatus) => status.busy ?? status.accounts?.busy ?? null;
/** The venue, asked again now and then: it may be full for a while, or start anew with other keys. Once it was there it stays: a round goes on through a bad minute. `room`: the one somebody chose. `where`: all there are. */
export function useVenue(marketId: string | undefined, room?: Room): { venue: Venue; ask: () => Promise<Place>; where: Where | null } {
  const [all, setAll] = useState<{ of?: Room; venue: Venue }>({ of: room, venue: { kind: "loading" } });
  const [where, setWhere] = useState<Where | null>(null);
  // what is known of one room says nothing about another
  const venue: Venue = all.of === room ? all.venue : { kind: "loading" };
  const was = useRef<Place | null>(null);
  const ask = useCallback(async () => {
    const setVenue = (next: (v: Venue) => Venue) => setAll((a) => ({ of: room, venue: next(a.of === room ? a.venue : { kind: "loading" }) }));
    void everywhere().then(setWhere, () => undefined);
    try {
      const at = (was.current = await placeOf(marketId, was.current, room));
      const { status } = at, busy = busyOf(status);
      setVenue(() => (status.ready ? { kind: "ready", at, status, freeAt: busy ? Date.now() / 1000 + busy.freeIn : null } : { kind: "setup" }));
      return at;
    } catch (e) {
      const now = Date.now();
      setVenue((v) => (v.kind === "ready" && (marketId || room !== "encrypted") ? v : { kind: "offline", since: v.kind === "offline" && now - v.asked < SLEPT_MS ? v.since : now, asked: now }));
      throw e;
    }
  }, [marketId, room]);
  const often = venue.kind !== "ready" || venue.freeAt !== null;
  useEffect(() => {
    const look = () => void ask().catch(() => undefined);
    look();
    const id = setInterval(() => document.visibilityState === "visible" && look(), often ? 5000 : 30_000);
    return () => clearInterval(id);
  }, [ask, often]);
  return { venue, ask, where };
}

export const isBot = (status: SequencerStatus | null, address: string) => !!status && (status.houses ?? [status.house]).includes(address);

let feed: Promise<PriceFeed> | null = null;
export interface Price { t: number; micro: number }
/** Reflector XLM/USD, oldest first, re-read every 20 s. */
export function usePrices() {
  const q = useAsync(async () => (await (feed ??= PriceFeed.connect(NET))).history(40), []);
  const { reload } = q;
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && reload(), 20_000);
    return () => clearInterval(id);
  }, [reload]);
  const keep = useRef<Price[]>([]);
  if (q.data) keep.current = [...q.data].reverse().map((p) => ({ t: Number(p.timestamp), micro: priceToMicro(p.price, DECIMALS) }));
  return keep.current;
}

// ------------------------------------------------------------ the round

export type Phase =
  | "idle" // nothing open here
  | "starting" // this browser is opening a round (see `step`)
  | "join" // invited: this browser still has to deposit
  | "waiting" // deposits or the drand round are still to come
  | "trading"
  | "closing" // settlement is being agreed, signed or paid
  | "paid"
  | "watching" // somebody else's round, and it goes on
  | "unsure" // a payment went out and testnet never answered: nothing more is sent until the ledger is read
  | "lost"; // the venue no longer has this market, or stopped it

export const STEPS = ["Getting test USDC", "Opening on Stellar", "Depositing 100 USDC"] as const;

/** The transactions of the round on the screen, as far as this browser knows them. */
export interface Trail {
  /** the swap that got the test USDC; null: it was in the wallet already */
  usdc?: string | null;
  opened?: string;
  /** by who paid in */
  deposits: Record<string, string>;
  /** the drand round, put on the beacon contract */
  beacon?: string;
}
/** By round: the page is built anew when its address gets the round's id, and must not forget what it just did. */
const trails = new Map<string, Trail>();

const clockOf = (c: MarketState["calculating"]) => (c ? { since: Date.now() - c.for, about: c.about } : null);

const NOT_SENT = "No connection. Nothing was sent. Try again.";
/** The secure machine came or went after this page had said who can read an order. */
const MOVED = "The server changed. Nothing was sent. Look again.";
export interface Sent { order: PerpOrder; envelope: OrderEnvelope; at: number }
export interface Paid {
  sessionId: string;
  payouts: number[];
  /** null: this browser was not in it */
  mine: number | null;
  /** the oracle price it was settled at, in micro-USD */
  mark: number;
  /** it never ended, so every stake went back */
  refunded?: boolean;
  /** the payout's transaction. undefined: still looking for the one somebody else sent. null: not found */
  tx?: string | null;
}
/** Somebody else's browser, or the bot, paid the round out: their transaction, from the contract's own events. */
async function payoutTx(net: LathraNetwork, round: { id: bigint; openedAt: number }): Promise<string | null> {
  for (let i = 0; i < 5; i++) {
    const hit = (await roundTxs(net, net.sessionHub, round).catch(() => null))?.txs.find((t) => t.what === "settled" || t.what === "refunded");
    if (hit) return hit.txHash;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
/** How a round ended, from Stellar alone: for who was not in it, and for a player when the server has forgotten it. Null: it is still open there. */
async function ended(net: LathraNetwork, sessionId: string, me: string): Promise<{ paid: Paid; round: Session } | null> {
  const round = await (await SessionHub.connect(net)).getSession(BigInt(sessionId));
  if (round.status === "open") return null;
  const refunded = round.status === "refunded", seat = round.players.indexOf(me);
  const payouts = shares(refunded ? round.deposited.map((d) => (d ? round.stake : 0n)) : round.payouts);
  return { round, paid: { sessionId, payouts, mine: payouts[seat] ?? null, mark: priceToMicro(round.mark.price, DECIMALS), refunded } };
}
/** This browser's finished rounds, the session on Stellar by the round's address: the server forgets them when it starts anew. */
const DONE_KEY = "lathra.done";
const doneRounds = () => JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]") as [marketId: string, sessionId: string][];
const keepDone = (marketId: string, sessionId: string) => localStorage.setItem(DONE_KEY, JSON.stringify([...doneRounds().filter(([m]) => m !== marketId), [marketId, sessionId]].slice(-50)));

/** An open session this browser has money in: kept so it can be refunded if the venue dies. */
interface Stake {
  marketId: string;
  sessionId: string;
  hub: string;
  /** when the deposit was sent, in ms: until it is on the ledger, or can no longer land, nothing else is sent for this round */
  sentAt?: number;
}
const OPEN_KEY = "lathra.open";
/** Oldest first. A list: a new round must not make the browser forget an older one that still holds money. */
const stakes = () => ([] as Stake[]).concat(JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]") as Stake | Stake[]);
const forget = (sessionId: string) => localStorage.setItem(OPEN_KEY, JSON.stringify(stakes().filter((s) => s.sessionId !== sessionId)));
const remember = (s: Stake) => {
  forget(s.sessionId);
  localStorage.setItem(OPEN_KEY, JSON.stringify([...stakes(), s]));
};

/** An order that did not fill must say so. (A liquidation has its own screen.) */
const missed = (events: PrivateEvent[]) =>
  events.some((e) => e.type === "rejected") ? "Order too large. Lower the size."
  : events.some((e) => e.type === "expired") ? "No match this time. Send it again."
  : null;
/** A transaction the network never answered about, and when that was. */
interface Unsure { hash: string; at: number }
const UNSURE_KEY = "lathra.unsure";
/** Trading stops this long before a round's timeout. */
const SETTLE_SECS = 120;
/** After this long it can no longer land: it was signed with 60 seconds to live. */
const EXPIRED_MS = 90_000;
export const TOO_DEAR = "Stellar testnet storage is unusually expensive right now.";
const explain = (e: unknown) =>
  e instanceof SequencerError && e.status === 0 ? "The practice server does not answer. Try again in a minute."
  : e instanceof LathraError && e.code === "FeeTooHigh" ? `${TOO_DEAR} Nothing was sent.`
  : e instanceof LathraError && e.code === "TxFailed" ? "Stellar refused it. No stake moved. Try again."
  : /insufficient_?balance/i.test((e as Error).message) ? "This wallet is out of test XLM. Use a new one."
  : plain((e as Error).message);

/** The first round on a fresh venue also registers its key on the practice contract. Later rounds find it there. */
const keyToRegister = async (hub: SessionHub, status: SequencerStatus) =>
  status.registration && !(await hub.practiceKeyReady(status.enclaveKey!)) ? status.registration : null;

/** What opening a round costs in network fees right now, key registration included, simulated against the live hub before anyone signs. In XLM. */
export function useOpenCost(status: SequencerStatus | null, me: string, bal: Balances | null) {
  const { enclaveKey, house, token, oracle } = status ?? {};
  const q = useAsync(async () => {
    if (!enclaveKey || !house || !token || !oracle) return null;
    const hub = await SessionHub.connect(status!.venue === "practice" ? practiceNet(NET) : NET);
    const key = await keyToRegister(hub, status!);
    const open = hub.openCost(NET.readAccount, {
      enclave: enclaveKey, token, players: [NET.readAccount, house], stake: STAKE, beaconRound: BigInt(roundAt(Date.now() / 1000) + 40),
      seedCommitment: "00".repeat(32), timeoutSecs: 900, oracle,
    });
    // two transactions, one price for the visitor
    const fees = await Promise.all([open, key ? hub.practiceKeyCost(key) : 0n]);
    return Number(fees[0] + fees[1]) / 1e7;
  }, [enclaveKey, house]);
  const { reload } = q;
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && reload(), 60_000);
    return () => clearInterval(id);
  }, [reload]);
  // what the wallet has: friendbot's money until it has an account, less the swap to come and what Stellar holds back
  const free = (bal ? Number(bal.xlm) : FAUCET_XLM) - (Number(bal?.usdc ?? 0) * 1e7 < Number(STAKE) ? Number(SWAP_XLM) : 0) - 2;
  // a tenth stays for the steps after it, and for rent that rises meanwhile
  const pays = (xlm: number) => Math.max(0, Math.floor(xlm * 0.9));
  // more than that: the wallet gets more test XLM on the way, as much as it still may
  const short = q.data != null && q.data > pays(free);
  const used = useAsync(async () => (short && bal ? topUpsUsed(me) : 0), [short, me, bal?.xlm]);
  const purse = pays(short && used.data !== undefined ? Number(reach(BigInt(Math.floor(free * 1e7)), used.data)) / 1e7 : free);
  const cost = q.data == null || (short && used.data === undefined) ? null : { xlm: q.data, purse, over: q.data > purse };
  return { cost, checking: q.loading || used.loading, failed: !!(q.error ?? used.error), check: reload };
}

export type Opening = ReturnType<typeof useOpenCost>;

export function useRound(venue: Venue, ask: () => Promise<Place>, kp: Keypair, marketId: string | undefined, refresh: () => Promise<Balances | null>) {
  const nav = useNavigate();
  const me = kp.publicKey();
  const status = venue.kind === "ready" ? venue.status : null;
  const seq = venue.kind === "ready" ? venue.at.seq : null;
  const net: LathraNetwork = useMemo(() => (status?.venue === "practice" ? practiceNet(NET) : NET), [status?.venue]);
  /** this wallet is getting more test XLM for a fee it could not pay */
  const [topping, setTopping] = useState(false);
  const signer = useMemo(() => keypairSigner(kp, NET.passphrase, setTopping), [kp]);

  const [step, setStep] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<MarketState | null>(null);
  const [account, setAccount] = useState<AccountMsg | null>(null);
  const [events, setEvents] = useState<PrivateEvent[]>([]);
  const [batch, setBatch] = useState<{ record: BatchRecord; at: number } | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  /** this browser's orders the venue has taken for the next match */
  const [taken, setTaken] = useState<PerpOrder[]>([]);
  /** the price this trader's order last filled at, and when this browser heard of it */
  const [filled, setFilled] = useState<{ price: number; at: number } | null>(null);
  /** a match is being calculated: since when by this browser's clock, and how long the last one took, in ms */
  const [calculating, setCalculating] = useState<{ since: number; about: number | null } | null>(null);
  /** an order or a cancellation of this browser waits for it */
  const [waits4it, setWaits4it] = useState(false);
  /** what the server says it holds and does, for the view behind the curtain: its times turned into this browser's clock by the message that was fastest */
  const [seen, setSeen] = useState<WatchMsg[]>([]);
  const behindBy = useRef(Infinity);
  /** the round the server no longer knows: it stays gone when a new server shows up */
  const [gone, setGone] = useState<string>();
  /** the venue cannot be reached at the moment */
  const [away, setAway] = useState(false);
  const [voted, setVoted] = useState(false);
  const [paid, setPaid] = useState<Paid | null>(null);
  const known = useRef<Trail>(trails.get(marketId ?? "") ?? { deposits: {} });
  const [trail, setTrail] = useState(known.current);
  const track = useCallback((t: Partial<Trail>) => setTrail((known.current = { ...known.current, ...t, deposits: { ...known.current.deposits, ...t.deposits } })), []);
  const freshTrail = useCallback(() => setTrail((known.current = { usdc: null, deposits: {} })), []);
  const [unsure, setUnsure] = useState<Unsure | null>(() => JSON.parse(localStorage.getItem(UNSURE_KEY) ?? "null") as Unsure | null);
  const socket = useRef<MarketSocket | null>(null);
  /** this trader asked to cash out: said again on every new line until the venue has it */
  const leaving = useRef(false);
  /** orders the venue has not answered yet, oldest first */
  const flying = useRef<Sent[]>([]);
  /** the settlement this browser already took on, by its signature */
  const settling = useRef<string | null>(null);

  // a payment nobody answered about: read the ledger until it is there, or until it can no longer land
  useEffect(() => {
    if (!unsure) return localStorage.removeItem(UNSURE_KEY);
    localStorage.setItem(UNSURE_KEY, JSON.stringify(unsure));
    const id = setInterval(() => void onLedger(net, unsure.hash).then((there) => (there || Date.now() - unsure.at > EXPIRED_MS) && setUnsure(null)).catch(() => undefined), 4000);
    return () => clearInterval(id);
  }, [net, unsure]);

  const attempt = useCallback(async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      if (e instanceof SentError) (settling.current = null), setUnsure({ hash: e.hash, at: Date.now() });
      else setError(explain(e));
      setStep(null);
    }
  }, []);

  /** Friendbot XLM, then a real swap to test USDC, only as far as needed. */
  const fund = useCallback(async () => {
    if (localStorage.getItem(FUNDED) !== me) {
      while (!(await hasAccount(NET, me).catch(() => false))) {
        if (Date.now() - Number(localStorage.getItem(ASKED)) < FRIENDBOT_MS) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        localStorage.setItem(ASKED, String(Date.now()));
        await friendbot(NET, me).catch((e) => (localStorage.removeItem(ASKED), Promise.reject(e)));
        break;
      }
      localStorage.setItem(FUNDED, me);
    }
    let bal = await refresh();
    // on the rehearsal's network a round is played with XLM
    if (NET.usdcToken !== NET.nativeToken && Number(bal?.usdc ?? 0) * 1e7 < Number(STAKE)) {
      track({ usdc: (await buyTestUsdc(NET, kp, SWAP_XLM)).txHash });
      bal = await refresh();
    }
  }, [kp, me, refresh, track]);

  const deposit = useCallback(async (hub: SessionHub, s: Stake) => {
    // the round comes from the server; what is paid into is on Stellar, and it has to be what this page says
    const on = await hub.newSession(BigInt(s.sessionId));
    if (on.stake !== STAKE || on.token !== NET.usdcToken || on.oracle?.contract !== NET.oracle || on.players.length !== 2 || !on.players.includes(me) || on.timeoutAt - on.openedAt > 3600) throw new Error("On Stellar this round is not the one shown here. Nothing was paid.");
    remember({ ...s, sentAt: Date.now() });
    try {
      track({ deposits: { [me]: (await hub.deposit(BigInt(s.sessionId), me)).txHash } });
    } catch (e) {
      if (!(e instanceof SentError)) remember(s); // it did not go out: it may be sent again
      throw e;
    }
    void refresh();
  }, [me, refresh, track]);

  /** Opens a round against `other`: the house bot, or a friend's address. */
  const start = useCallback((other: string) => attempt(async () => {
    setStep(0);
    freshTrail();
    // the venue may have filled up, or started anew with other keys, since this page read it
    const at = await ask();
    if (at.seq !== seq) throw new Error(MOVED);
    const busy = busyOf(at.status);
    if (busy) throw new Error(busy.why);
    await fund();
    setStep(1);
    const hub = await SessionHub.connect(net, signer);
    // before the market is made: its drand round is picked then, and does not wait
    const key = await keyToRegister(hub, (await ask()).status);
    if (key) await hub.registerPracticeKey(key);
    const m = await seq.createMarket([me, other], STAKE, asker(kp)).catch((e) => (void ask().catch(() => undefined), Promise.reject(e)));
    if (at.machine && m.enclaveKey !== at.machine.sessionKey) throw new Error(MOVED);
    const { result: id, txHash } = await hub.openSession(me, {
      enclave: m.enclaveKey, token: m.token, players: m.traders, stake: STAKE, beaconRound: BigInt(m.beaconRound),
      seedCommitment: m.seedCommitment, timeoutSecs: m.timeoutSecs, oracle: m.oracle,
    });
    track({ opened: txHash });
    await seq.bindSession(m.marketId, id);
    setStep(2);
    await deposit(hub, { marketId: m.marketId, sessionId: String(id), hub: net.sessionHub });
    setStep(3);
    trails.set(m.marketId, known.current);
    nav(`/trade/${m.marketId}`, { replace: true });
  }), [ask, attempt, deposit, freshTrail, fund, kp, me, nav, net, seq, signer, track]);

  /** Puts this browser's margin into a round someone else opened. */
  const join = useCallback(() => attempt(async () => {
    setStep(0);
    freshTrail();
    await fund();
    setStep(2);
    await deposit(await SessionHub.connect(net, signer), { marketId: state!.marketId, sessionId: state!.sessionId!, hub: net.sessionHub });
    setStep(3);
  }), [attempt, freshTrail, deposit, fund, net, signer, state]);

  // the market's socket: orders out as ciphertext, this trader's account and every batch in
  useEffect(() => {
    setState(null); setAccount(null); setEvents([]); setBatch(null); setSent(null); setTaken([]); setFilled(null); setAway(false); setVoted(false); setPaid(null); setCalculating(null); setWaits4it(false); setSeen([]); behindBy.current = Infinity;
    if (!marketId || !status?.orderKey || !seq) return;
    leaving.current = false;
    flying.current = [];
    let live = true;
    /** a new line tells this trader's events again from the first one; so many are known */
    let again = false, told = 0;
    const orders = new Arrivals();
    /** orders that were on their way when the line broke */
    let lost = 0;
    let trading = false;
    let tries = 0;
    let lastHeard = Date.now();
    /** the first and the last try nobody answered, since the venue was last heard */
    let silent: { since: number; asked: number } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let turn = 0;
    const heard = () => (lastHeard = Date.now(), silent = null);
    // a server that starts anew has forgotten the round; one that is only slow to answer has not
    const later = () => {
      const now = Date.now();
      silent = { since: silent && now - silent.asked < SLEPT_MS ? silent.since : now, asked: now };
      // it goes on asking: a round that was given up comes back when the venue does
      if (now - silent.since > waits(status).giveUpMs) setGone(marketId);
      if (++tries > 1) setAway(true);
      clearTimeout(timer);
      timer = setTimeout(find, Math.min(8000, 1000 * tries));
    };
    /** Shows how it ended, once Stellar has it. */
    const ending = async (sessionId: string | null | undefined): Promise<boolean> => {
      const end = sessionId ? await ended(net, sessionId, me).catch(() => null) : null;
      if (!live || !end) return false;
      setPaid((p) => p ?? end.paid); // what this page saw itself says more
      void payoutTx(net, end.round).then((tx) => live && setPaid((p) => p && { ...p, tx: p.tx ?? tx }));
      return true;
    };
    const find = () => {
      const mine = ++turn;
      const still = () => live && mine === turn;
      seq.market(marketId).then((m) => {
        if (!still()) return;
        heard();
        setGone(undefined);
        if (m.traders.includes(me)) return m.phase === "closed" ? void ending(m.sessionId).then((over) => over || !still() || open()) : open();
        // somebody else's: no line, only what everybody may know
        setState(m);
        void (m.settlement || m.phase === "closed" ? ending(m.sessionId) : Promise.resolve(false)).then((over) => over || !still() || (timer = setTimeout(find, 5000)));
      }, (e: SequencerError) => {
        if (!still()) return;
        if (e.status !== 404) return later();
        // forgotten there, but Stellar still has it, if this browser knows under which number
        const known = doneRounds().find(([id]) => id === marketId)?.[1] ?? stakes().find((s) => s.marketId === marketId)?.sessionId;
        void ending(known).then((over) => over || !still() || setGone(marketId));
      });
    };
    // back from a locked phone or from no network: look at once, do not wait for the next try
    const wake = () => {
      if (document.visibilityState !== "visible" || (!silent && Date.now() - lastHeard < 15_000)) return;
      clearTimeout(timer);
      tries = 0;
      find();
    };
    const open = () => {
      socket.current?.close();
      socket.current = seq.connect(marketId, me, status.orderKey!, asker(kp).sign, (m: ServerMsg) => {
        if (!live) return;
        if (m.type !== "error") heard();
        if (m.type === "welcome") {
          again = true;
          if (leaving.current && m.state.phase === "trading" && !m.state.settleVotes[m.you]) socket.current?.settle();
          lost += flying.current.splice(0).length;
          setWaits4it(false);
          setSeen([]); // it tells the last match again
          if (status.accounts?.window) socket.current?.watch();
        }
        if ("state" in m) setCalculating(clockOf(m.state.calculating));
        if ("state" in m) (tries = 0), (trading = m.state.phase === "trading"), setAway(false), setState(m.state);
        else if (m.type === "calculating") setCalculating(clockOf(m.calculating));
        else if (m.type === "waits") setWaits4it(true);
        else if (m.type === "watch" && m.news.length) {
          const by = (behindBy.current = Math.min(behindBy.current, ...m.news.map((n) => Date.now() - n.at)));
          setSeen((l) => [...l, ...m.news.map((n) => ({ ...n, at: n.at + by }))].slice(-400));
        }
        else if (m.type === "batch") setCalculating(null), setBatch({ record: m.batch, at: Date.now() }), setTaken([]), setState((s) => s && { ...s, batches: [m.batch, ...s.batches].slice(0, 50) });
        else if (m.type === "account") {
          setAccount(m), setTaken([]); // it lists every order that waits, so what was taken before it is in there or matched
          const news = again ? m.events.slice(Math.max(0, told - (m.earlier ?? 0))) : m.events;
          told = m.earlier === undefined ? told + news.length : m.earlier + m.events.length;
          if (news.length) setEvents((e) => [...[...news].reverse(), ...e].slice(0, 100)), setError(missed(news));
          const fill = news.filter((e) => e.type === "fill").at(-1);
          if (fill) setFilled({ price: fill.price, at: Date.now() });
          // the line broke while orders were on their way: does the venue have them? They are never sent again by themselves
          if (again && orders.news(m) < lost) setError("Your order has not arrived.");
          if (again) (again = false), (lost = 0);
        } else if (m.type === "accepted") {
          orders.accepted(m.order);
          setWaits4it(false);
          const o = flying.current.shift();
          if (o) setTaken((t) => [...t, o.order]);
        }
        else if (m.type === "cancelled") setWaits4it(false);
        else if (m.type === "error" && m.message !== "connection to the sequencer closed") setWaits4it(false), flying.current.shift(), setError(plain(m.message));
        else if (m.type === "error") later();
      });
    };
    find();
    // every match is told; a line that says nothing for longer is dead, even if the browser has not noticed
    const quiet = waits(status).quietMs;
    const watch = setInterval(() => trading && !silent && Date.now() - lastHeard > quiet && wake(), 5000);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      live = false;
      clearTimeout(timer);
      clearInterval(watch);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      socket.current?.close();
      socket.current = null;
    };
  }, [kp, marketId, me, net, seq, status?.orderKey]);

  // once the settlement is signed, anyone can submit it: this browser does
  const settlement = state?.settlement;
  const pay = useCallback(async () => {
    const s = settlement!;
    const id = BigInt(s.sessionId);
    const hub = await SessionHub.connect(net, signer);
    const round = await hub.getSession(id);
    let tx: string | undefined;
    if (round.status === "open") {
      const beacon = await BeaconContract.connect(net, signer);
      if (!(await beacon.getRound(s.beaconRound))) track({ beacon: (await beacon.submit(s.beaconRound)).txHash });
      tx = await hub
        .settle({
          id, payouts: s.payouts.map(BigInt), stateRoot: s.stateRoot, nonce: BigInt(s.nonce), deadline: BigInt(s.deadline),
          mark: { price: BigInt(s.mark.price), timestamp: BigInt(s.mark.timestamp) }, signature: s.signature, pqSignature: s.pqSignature,
        })
        .then((r) => r.txHash)
        .catch(async (e) => {
          // the other trader's browser may have submitted it first
          if ((await hub.getSession(id)).status === "open") throw e;
          return undefined;
        });
    }
    const payouts = shares(s.payouts.map(BigInt));
    forget(s.sessionId);
    keepDone(state!.marketId, s.sessionId);
    setPaid({ sessionId: s.sessionId, payouts, mine: payouts[state!.traders.indexOf(me)] ?? 0, mark: priceToMicro(BigInt(s.mark.price), DECIMALS), tx });
    void refresh();
    if (!tx) void payoutTx(net, round).then((found) => setPaid((p) => (p?.sessionId === s.sessionId ? { ...p, tx: found } : p)));
  }, [me, net, refresh, settlement, signer, state, track]);
  useEffect(() => {
    if (!settlement || unsure || !state!.traders.includes(me) || settling.current === settlement.signature) return;
    settling.current = settlement.signature;
    void attempt(pay);
  }, [attempt, me, pay, settlement, unsure]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = state ? state.traders.indexOf(me) : -1;
  // after a reload: this browser's deposit may still land, so it must not be offered again yet
  const onItsWay = Date.now() - (stakes().find((s) => s.marketId === marketId)?.sentAt ?? 0) < EXPIRED_MS;
  const phase: Phase = unsure ? "unsure"
    : !marketId
    ? step === null ? "idle" : "starting"
    : paid ? "paid"
    : gone === marketId || venue.kind === "setup" || (venue.kind === "offline" && venue.asked - venue.since > waits(null).giveUpMs) || state?.phase === "closed" || state?.phase === "halted" ? "lost"
    : !state ? "waiting"
    : mine < 0 ? "watching"
    : state.phase === "settling" || state.phase === "settlement-signed" || voted || state.settleVotes[mine] ? "closing"
    : state.phase === "trading" ? "trading"
    : state.phase === "awaiting-deposits" && mine >= 0 && !state.deposited[mine] && step !== 3 && !onItsWay ? (step === null ? "join" : "starting")
    : "waiting";
  useEffect(() => {
    if (phase === "trading") setStep(null);
  }, [phase]);

  // while the page waits: the round's transactions by the contract's events, the others' and, after a reload, this browser's own
  const waiting = phase === "waiting" || phase === "closing" || (phase === "starting" && !!state) || (phase === "trading" && !trail.beacon);
  const session = state?.sessionId, drand = state?.beaconRound;
  useEffect(() => {
    if (!waiting || !session || !drand) return;
    let live = true;
    let round: { id: bigint; openedAt: number } | null = null;
    const look = async () => {
      round ??= await (await SessionHub.connect(net)).getSession(BigInt(session));
      const [{ txs }, beacon] = await Promise.all([roundTxs(net, net.sessionHub, round), Date.now() / 1000 < roundTime(drand) ? null : beaconTx(net, drand, roundTime(drand))]);
      if (!live) return;
      const opened = txs.find((t) => t.what === "opened")?.txHash;
      track({ ...(opened && { opened }), ...(beacon && { beacon }), deposits: Object.fromEntries(txs.filter((t) => t.what === "deposit").map((t) => [t.player!, t.txHash])) });
    };
    const again = () => void look().catch(() => undefined);
    again();
    const id = setInterval(again, 3000);
    return () => void ((live = false), clearInterval(id));
  }, [waiting, session, drand, net, track]);

  // the others have not asked to cash out: read from the venue what it has, and say when the round pays without them
  const [unanswered, setUnanswered] = useState(false);
  const asked = phase === "closing" && state?.phase === "trading";
  useEffect(() => {
    setUnanswered(false);
    if (!asked || !seq) return;
    let live = true;
    const id = setInterval(() => void seq.market(marketId!).then((s) => {
      if (!live) return;
      setState(s);
      setUnanswered(true);
      if (s.phase === "trading" && !s.settleVotes[s.traders.indexOf(me)] && socket.current?.ready) socket.current.settle();
    }, () => undefined), 20_000);
    return () => void ((live = false), clearInterval(id));
  }, [asked, marketId, me, seq]);

  return {
    phase, step, topping, error, unsure, away: away || (!!marketId && venue.kind === "offline"), state, account, events, batch, sent, taken, filled, calculating, waits: waits4it, seen, paid, mine, unanswered, trail,
    clearError: () => setError(null),
    /** what the operator reads in this round, as far as it is ours or the bot's */
    window: () => seq!.operatorView(marketId!, asker(kp)),
    start, join,
    order: (order: PerpOrder) => {
      if (!socket.current?.ready) return setError(NOT_SENT);
      setError(null);
      const sent = { order, envelope: socket.current.order(order), at: Date.now() };
      flying.current.push(sent);
      setSent(sent);
    },
    cancel: (id: number) => (socket.current?.ready ? socket.current.cancel(id) : setError(NOT_SENT)),
    cashOut: () => {
      setError(null);
      setVoted(true);
      leaving.current = true;
      if (socket.current?.ready) socket.current.settle();
    },
    retryPay: () => attempt(pay),
  };
}
export type Round = ReturnType<typeof useRound>;

export interface Refund {
  marketId: string;
  /** unix seconds from which the contract pays it back */
  at: number;
  /** this browser's stake is in it */
  paid: boolean;
  busy: boolean;
  topping: boolean;
  error: string | null;
  /** sent, but the network never answered: it may be there */
  unsure: string | null;
  /** the refund's transaction, once it landed */
  tx: string | null;
  send: () => Promise<void>;
}
/**
 * An earlier round of this browser that is not over: the way back to it, and its money. After the contract's timeout anyone may
 * send that back. The venue is asked too: a page closed while it was opening a round had not written it down yet.
 * null: there is none; undefined: still looking.
 */
export function useRefund(kp: Keypair, active: boolean, refresh: () => Promise<Balances | null>, ready: boolean): Refund | null | undefined {
  const [stake, setStake] = useState<(Stake & { at: number; paid: boolean }) | null>();
  const [busy, setBusy] = useState(false);
  const [topping, setTopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unsure, setUnsure] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);
  useEffect(() => {
    if (active) return setStake(undefined), setTx(null), setError(null), setUnsure(null);
    let live = true;
    void (async () => {
      const known = stakes();
      const told = await Promise.all((ready ? (await everywhere()).places : []).map(async ({ seq, status }) => (await seq.myMarkets(asker(kp)).catch(() => [])).map((m) => ({ ...m, hub: status.hub }))));
      const more = told.flat().filter((m) => m.sessionId && !known.some((s) => s.sessionId === m.sessionId)).map((m): Stake => ({ marketId: m.marketId, sessionId: m.sessionId!, hub: m.hub }));
      for (const s of [...known, ...more]) {
        const hub = await SessionHub.connect({ ...NET, sessionHub: s.hub });
        const x = await hub.getSession(BigInt(s.sessionId));
        if (!live) return;
        const paid = x.deposited[x.players.indexOf(kp.publicKey())];
        if (x.status === "open" && (paid || Date.now() / 1000 < x.timeoutAt - SETTLE_SECS)) return setStake({ ...s, at: x.timeoutAt, paid });
        forget(s.sessionId);
      }
      if (live) setStake(null);
    })().catch(() => live && setStake(null));
    return () => void (live = false);
  }, [active, kp, ready]);
  if (active) return null;
  if (!stake) return stake;
  return {
    at: stake.at, paid: stake.paid, marketId: stake.marketId, busy, topping, error, unsure, tx,
    send: async () => {
      setBusy(true);
      setError(null);
      try {
        const hub = await SessionHub.connect({ ...NET, sessionHub: stake.hub }, keypairSigner(kp, NET.passphrase, setTopping));
        setTx((await hub.refund(BigInt(stake.sessionId))).txHash);
        forget(stake.sessionId);
        await refresh();
      } catch (e) {
        if (e instanceof SentError) setUnsure(e.hash);
        else setError(explain(e));
      } finally {
        setBusy(false);
      }
    },
  };
}
