/**
 * Client for the Lathra sequencer (the TEE side) running private XLM-PERP
 * markets. Orders are sealed to the enclave's order key before they leave the
 * browser (orders.ts); the socket only ever carries ciphertext and the
 * trader's own account, sealed to them (line.ts).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { enclaveBinding } from "./digest.js";
import { orderKeyBinding, sealOrder, type OrderEnvelope, type PerpOrder, type Side } from "./orders.js";
import type { PracticeRegistration, Venue } from "./hub.js";
import { SealedLine } from "./line.js";
import { parseTdxQuote } from "./quote.js";

export const SETUP_REQUIRED = "Setup required: no TDX quote (run on Phala Cloud TDX)";

export interface SequencerAttestation {
  quote: string;
  eventLog: string;
  sessionKey: string;
  pqKey: string;
  pqKeyHash: string;
  orderKey: string;
  reportData: string;
  measurement: string;
  quoteHash: string;
}

/**
 * Client-side check of the sequencer's /attestation: does the quote's
 * report_data bind its ed25519 + ML-DSA-65 keys (first half, which SessionHub
 * also checks on chain) and the X25519 order key (second half, which only
 * clients check)? Signatures and the Intel chain are the contract's job.
 */
export function checkAttestationKeys(att: SequencerAttestation): { enclaveBound: boolean; orderKeyBound: boolean; reportData: string } {
  const rd = parseTdxQuote(hexToBytes(att.quote)).reportData;
  return {
    reportData: rd,
    enclaveBound: rd.slice(0, 64) === bytesToHex(enclaveBinding(hexToBytes(att.sessionKey), hexToBytes(att.pqKey))),
    orderKeyBound: rd.slice(64) === bytesToHex(orderKeyBinding(hexToBytes(att.orderKey))),
  };
}

export interface SequencerStatus {
  ready: boolean;
  reason?: string;
  /** `practice`: not in a TEE, its operator can read every order (`warning` says so) */
  venue?: Venue;
  warning?: string;
  /** practice only: the key pair's proof for `register_practice_key` */
  registration?: PracticeRegistration;
  /** where this server's secure machine is, while one runs: a path on this server. Check it (machine.ts) before you believe it. */
  machine?: string | null;
  /** from the gate: name this address to play against a bot, if one is running. The market says which bot it is. */
  house?: string | null;
  /** from the gate: every bot of the venue */
  houses?: string[];
  /** from the gate: no new round or session can start now; one can within `freeIn` seconds */
  busy?: { why: string; freeIn: number } | null;
  /** from the gate: the path on this address of a server that keeps the accounts of private perps encrypted, if one is meant to run beside it */
  encrypted?: string | null;
  /** from the gate: the path of the last round there that we played ourselves, to be watched */
  recording?: string | null;
  /**
   * How accounts are kept in memory. `matchMs`: how long a match on them takes there, measured; null until it is. `window`: a trader may
   * watch (`MarketSocket.watch`). `payouts`: it keeps what players won on encrypted accounts (`payIn`). `busy`, from the gate: the same as below, for private perps alone
   */
  accounts?: { scheme: string; keygenMs: number; matchMs?: number | null; window?: boolean; payouts?: boolean; busy?: { why: string; freeIn: number } | null };
  enclaveKey?: string;
  pqKeyHash?: string;
  orderKey?: string;
  measurement?: string;
  quoteHash?: string;
  registered?: boolean;
  hub: string;
  beacon: string;
  network: string;
  token: string;
  oracle: { contract: string; asset: string };
  market: { symbol: string; maxLeverage: number; maintenanceMargin: string; batchSecs: number };
}

export interface NewMarket {
  marketId: string;
  enclaveKey: string;
  pqKeyHash: string;
  orderKey: string;
  seedCommitment: string;
  beaconRound: number;
  hub: string;
  token: string;
  oracle: { contract: string; asset: string };
  stake: string;
  traders: string[];
  timeoutSecs: number;
}

export interface BatchRecord {
  batch: number;
  mark: { price: number | string; timestamp: number };
  mark_micro: number;
  drand_round: number;
  cleared: boolean;
  clearing_price: number | null;
  funding_rate: number;
  liquidated: number[];
  state_root: string;
}

export interface SignedResult {
  /** decimal string: ids use all 64 bits */
  sessionId: string;
  nonce: number;
  deadline: number;
  stateRoot: string;
  mark: { price: string; timestamp: number };
  digest: string;
  signature: string;
  pqSignature: string;
}

export interface Settlement extends SignedResult {
  payouts: string[];
  beaconRound: number;
  randomness: string;
  enclaveKey: string;
}

export interface MarketState {
  marketId: string;
  sessionId: string | null;
  traders: string[];
  stake: string;
  beaconRound: number;
  deposited: boolean[];
  phase: "awaiting-session" | "awaiting-deposits" | "awaiting-beacon" | "trading" | "settling" | "settlement-signed" | "closed" | "halted";
  error: string | null;
  tradingEndsAt: number | null;
  batches: BatchRecord[];
  stateRoot: string | null;
  checkpoint: SignedResult | null;
  settlement: Settlement | null;
  /** traders who asked to stop trading and settle; it happens once all have */
  settleVotes: boolean[];
  /** a match is being calculated: for so long already, and so long the last one took, in ms */
  calculating?: Calculating | null;
}

export interface Calculating {
  for: number;
  about: number | null;
}

/** One of an account's three numbers as the server holds it: its size, 32 bytes out of its middle, and its sha256. In hex. */
export interface SealedNumber {
  bytes: number;
  piece: string;
  hash: string;
}
/**
 * What a server with encrypted accounts holds of yours and does with it while it calculates (`crates/sequencer/src/watch.rs`).
 * `who`: whose account it is about. The `other` trader's shows only if they let it, as our bot does: ciphertext and time, never which
 * step or what came out.
 */
export type WatchMsg = { who: "you" | "other" | "all"; /** the server's clock, in unix ms */ at: number } & (
  | { what: "arrived"; bytes: number; piece: string }
  | { what: "begin" }
  | { what: "account"; when: "start" | "before" | "after"; position: SealedNumber; cost: SealedNumber; cash: SealedNumber }
  | { what: "step"; step?: WatchStep }
  | { what: "took"; step?: WatchStep; ms: number }
  /** decrypted in there, and what for. `yes`: the answer, of your own account only */
  | { what: "opened"; of: "order" | "margin" | "closing" | "position" | "account" | "payout"; yes?: boolean }
  | { what: "signed"; of: "match" | "payout"; root: string; signature: string; bytes: number; pqSignature: string; pqBytes: number }
  | { what: "end"; ms: number }
);
export type WatchStep = "margin" | "fill" | "funding" | "closing" | "equity";

/**
 * What the operator of an UNATTESTED sequencer can read. The attested one has no such route.
 * Shown to one trader: the bots and that trader in full; `null` where it is another person's, which only the operator sees.
 */
export interface OperatorView {
  warning: string;
  traders: string[];
  /** the ones that wait for a match; `remaining` is what is left of one that filled in part */
  orders: { order: number; trader: number; at: number; remaining: number; terms: PerpOrder | null; envelope: OrderEnvelope }[];
  accounts: ({ position: number; cost: number; cash: number } | null)[];
}

export interface RestingOrder {
  id: number;
  trader: number;
  remaining: number;
  order: PerpOrder;
}

export type PrivateEvent =
  | { type: "fill"; order: number; batch: number; side: Side; size: number; price: number }
  | { type: "rejected"; order: number; batch: number; reason: string }
  | { type: "expired"; order: number; batch: number; unfilled: number }
  | { type: "liquidated"; batch: number; size: number; mark: number }
  | { type: "deleveraged"; batch: number; size: number; mark: number };

/** A trader's own account, decrypted by the enclave for them alone. Money in micro-USD. */
export interface AccountMsg {
  type: "account";
  position: number;
  cost: number;
  cash: number;
  equity: number | null;
  markMicro: number | null;
  openOrders: RestingOrder[];
  /** new since the last one; after a new line, the last 24 */
  events: PrivateEvent[];
  /** so many events came before these */
  earlier?: number;
}

export type ServerMsg =
  | { type: "challenge"; nonce: string }
  | { type: "welcome"; you: number; state: MarketState }
  | { type: "state"; state: MarketState }
  | { type: "batch"; batch: BatchRecord; checkpoint: SignedResult | null }
  | { type: "settlement"; state: MarketState }
  | { type: "accepted"; order: number }
  | { type: "cancelled"; order: number; ok: boolean }
  | { type: "calculating"; calculating: Calculating }
  /** the order or cancellation just sent waits for the match that is being calculated */
  | { type: "waits" }
  | { type: "watch"; news: WatchMsg[] }
  | AccountMsg
  | { type: "error"; message: string };

export class SequencerError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly setupRequired = false,
    /** the venue is full: a place is free within this many seconds */
    readonly freeIn?: number,
    /** the clock it goes by, in unix seconds, if this computer's is off */
    readonly now?: number,
  ) {
    super(message);
  }
}

/** The message a trader signs to join a market's socket. `key`: theirs for this socket, to seal it with (line.ts). */
export const authMessage = (marketId: string, nonce: string, key: string) => `lathra-ws-auth:${marketId}:${nonce}:${key}`;

/** Who asks, proved with the key that also signs on the market's socket. */
export interface Asker {
  address: string;
  sign: (message: string) => Promise<string> | string;
}
/** The message a trader signs to ask for what is theirs alone. `time` is in unix seconds. What is asked is signed too, so nobody on the way can change it. */
export const askMessage = (method: string, path: string, time: number, body?: string) =>
  `lathra-ask:${method} ${path}:${time}${body ? `:${bytesToHex(sha256(new TextEncoder().encode(body)))}` : ""}`;

export interface MarketSocket {
  /** The venue has let this trader in and the line is up. Before `welcome`, and after the line is lost, nothing below reaches it. */
  readonly ready: boolean;
  /** False once the line is gone. */
  readonly open: boolean;
  /** Seals the order, sends the ciphertext, and returns it: exactly what left this machine. */
  order: (o: PerpOrder) => OrderEnvelope;
  cancel: (id: number) => void;
  /** Asks to stop trading and settle; it happens once every trader has asked. */
  settle: () => void;
  /** Asks to be told what the server holds while it calculates, if its status says it has a window. */
  watch: () => void;
  /** Lets the other trader see this account too, as ciphertext, and how long is calculated on it. For a bot. */
  show: () => void;
  close: () => void;
}

/** A ciphertext as anybody may see it: its hash, its size, and some bytes from its middle. */
export interface Ciphertext { sha256: string; bytes: number; piece: string }
/** What a payout did to a player's encrypted account. `payouts`: how many are in it now. `ms`: the sum, worked out on the ciphertext. */
export interface PaidIn { session: string; player: string; token: string; payouts: number; before: Ciphertext; after: Ciphertext; ms: number }

export class SequencerClient {
  /** how far this computer's clock is behind the venue's, in seconds */
  private behind = 0;
  constructor(readonly url: string) {}

  /**
   * Adds what a player gained in a session to their account at a server that keeps accounts encrypted. It reads the payout from Stellar, so
   * nobody has to sign, and it counts once. The money is on Stellar all the time: this is a sum, not a wallet.
   */
  payIn = (player: string, session: string) => this.call<PaidIn>(`/accounts/${player}/pay`, { method: "POST", body: JSON.stringify({ session }) });
  /** Your own account there, in whole tokens. It comes sealed to a key made for this one question; `orderKey` is the server's (`status`). */
  async openAccount(who: Asker, orderKey: string, again = true): Promise<{ token: string; amount: string; payouts: number }[]> {
    const line = new SealedLine(), time = Math.floor(Date.now() / 1000) + this.behind;
    const signature = await who.sign(`lathra-account:${who.address}:${time}:${line.key}`);
    const body = JSON.stringify({ time, key: line.key, signature });
    const answer = await this.call<{ sealed: string[] }>(`/accounts/${who.address}`, { method: "POST", body }).catch((e: SequencerError) => (e.now && again ? e.now : Promise.reject(e)));
    if (typeof answer === "number") {
      // this computer's clock is off: once more with the server's
      this.behind += answer - time;
      return this.openAccount(who, orderKey, false);
    }
    const { sealed } = answer;
    line.start(orderKey, `account:${who.address}`, String(time));
    for (const piece of sealed) {
      const said = line.read(piece);
      if (said) return said.accounts as { token: string; amount: string; payouts: number }[];
    }
    throw new SequencerError("the server's answer ends in the middle", 0);
  }

  /** @internal one question to this server */
  async call<T>(path: string, init?: RequestInit, who?: Asker, again = true): Promise<T> {
    const time = Math.floor(Date.now() / 1000) + this.behind;
    const proof = who && {
      "x-lathra-trader": who.address,
      "x-lathra-time": String(time),
      "x-lathra-signature": await who.sign(askMessage(init?.method ?? "GET", path, time, init?.body as string | undefined)),
    };
    let res: Response;
    try {
      res = await fetch(this.url.replace(/\/$/, "") + path, {
        signal: AbortSignal.timeout(20_000),
        ...init,
        headers: { "content-type": "application/json", ...proof, ...(init?.headers ?? {}) },
      });
    } catch (e) {
      throw new SequencerError(`sequencer unreachable at ${this.url}: ${(e as Error).message}`, 0);
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401 && who && again && typeof body.now === "number") {
      // this computer's clock is off: sign once more with the venue's
      this.behind += body.now - time;
      return this.call<T>(path, init, who, false);
    }
    if (!res.ok) {
      const freeIn = typeof body.freeIn === "number" ? body.freeIn : undefined;
      throw new SequencerError(String(body.error ?? (res.statusText || `HTTP ${res.status}`)), res.status, body.setupRequired === true, freeIn, typeof body.now === "number" ? body.now : undefined);
    }
    return body as T;
  }

  status() {
    return this.call<SequencerStatus>("/status");
  }
  attestation() {
    return this.call<SequencerAttestation>("/attestation");
  }
  /** `stake`: USDC stroops (7 decimals) each trader deposits as margin. On the practice venue `who` is the first trader. */
  createMarket(traders: string[], stake: bigint, who?: Asker) {
    return this.call<NewMarket>("/markets", { method: "POST", body: JSON.stringify({ traders, stake: stake.toString() }) }, who);
  }
  bindSession(marketId: string, sessionId: bigint | number) {
    return this.call<{ ok: true }>(`/markets/${marketId}/session`, {
      method: "POST",
      body: JSON.stringify({ sessionId: String(sessionId) }),
    });
  }
  market(marketId: string) {
    return this.call<MarketState>(`/markets/${marketId}`);
  }
  /** Practice venue only, for a trader of the market: what its operator can read. */
  operatorView(marketId: string, who: Asker) {
    return this.call<OperatorView>(`/practice/operator/${marketId}`, undefined, who);
  }
  /** Practice venue only: the rounds `who` opened that are not over. */
  async myMarkets(who: Asker) {
    return (await this.call<{ markets: MarketState[] }>("/practice/markets", undefined, who)).markets;
  }
  /** Re-signs the settlement at the chain's current nonce. */
  resignSettlement(marketId: string) {
    return this.call<Settlement>(`/markets/${marketId}/settlement`, { method: "POST" });
  }

  /**
   * Opens the market socket. `sign` returns a hex ed25519 signature of the
   * message bytes (a burner Keypair) or of its SEP-53 digest (a wallet).
   * Orders are sealed to `orderKey` here, and so is everything else, both ways.
   */
  connect(
    marketId: string,
    address: string,
    orderKey: string,
    sign: (message: string) => Promise<string> | string,
    onMessage: (m: ServerMsg) => void,
  ): MarketSocket {
    const line = new SealedLine();
    const ws = new WebSocket(this.url.replace(/^http/, "ws").replace(/\/$/, "") + `/markets/${marketId}/ws`);
    ws.onmessage = async (ev) => {
      let m: ServerMsg | null;
      try {
        m = line.read(String(ev.data)) as ServerMsg | null;
      } catch {
        return ws.close();
      }
      if (!m) return; // it goes on in the next piece
      if (m.type === "challenge") {
        line.start(orderKey, marketId, m.nonce);
        const signature = await sign(authMessage(marketId, m.nonce, line.key));
        ws.send(JSON.stringify({ type: "auth", address, signature, key: line.key }));
        return;
      }
      if (m.type === "welcome") welcome = true;
      onMessage(m);
    };
    let closing = false;
    let welcome = false;
    ws.onclose = () => {
      if (!closing) onMessage({ type: "error", message: "connection to the sequencer closed" });
    };
    const send = (o: object) => {
      if (ws.readyState === WebSocket.OPEN) for (const piece of line.seal(o)) ws.send(piece);
    };
    return {
      get ready() {
        return welcome && ws.readyState === WebSocket.OPEN;
      },
      get open() {
        return ws.readyState <= WebSocket.OPEN;
      },
      order: (o) => {
        const envelope = sealOrder(orderKey, o, marketId, address);
        send({ type: "order", envelope });
        return envelope;
      },
      settle: () => send({ type: "settle" }),
      watch: () => send({ type: "watch" }),
      show: () => send({ type: "show" }),
      cancel: (id) => send({ type: "cancel", order: id }),
      close: () => {
        closing = true;
        ws.close();
      },
    };
  }
}
