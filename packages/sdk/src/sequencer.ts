/**
 * Client for the Lathra sequencer (the TEE side) running private XLM-PERP
 * markets. Orders are sealed to the enclave's order key before they leave the
 * browser (orders.ts); the socket only ever carries ciphertext and the
 * trader's own decrypted account.
 */
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { enclaveBinding } from "./digest.js";
import { orderKeyBinding, sealOrder, type OrderEnvelope, type PerpOrder, type Side } from "./orders.js";
import type { PracticeRegistration, Venue } from "./hub.js";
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
  /** practice only: address of the labelled house trader, if one is running */
  house?: string | null;
  /** how accounts are kept in memory */
  accounts?: { scheme: string; keygenMs: number };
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
}

/** What the operator of an UNATTESTED sequencer can read. The attested one has no such route. */
export interface OperatorView {
  warning: string;
  traders: string[];
  orders: { order: number; trader: number; at: number; terms: PerpOrder; envelope: OrderEnvelope }[];
  accounts: { position: number; cost: number; cash: number }[];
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
  events: PrivateEvent[];
}

export type ServerMsg =
  | { type: "challenge"; nonce: string }
  | { type: "welcome"; you: number; state: MarketState }
  | { type: "state"; state: MarketState }
  | { type: "batch"; batch: BatchRecord; checkpoint: SignedResult | null }
  | { type: "settlement"; state: MarketState }
  | { type: "accepted"; order: number }
  | { type: "cancelled"; order: number; ok: boolean }
  | AccountMsg
  | { type: "error"; message: string };

export class SequencerError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly setupRequired = false,
  ) {
    super(message);
  }
}

/** The message a trader signs to join a market's socket. */
export const authMessage = (marketId: string, nonce: string) => `lathra-ws-auth:${marketId}:${nonce}`;

export interface MarketSocket {
  /** Seals the order, sends the ciphertext, and returns it: exactly what left this machine. */
  order: (o: PerpOrder) => OrderEnvelope;
  cancel: (id: number) => void;
  /** Asks to stop trading and settle; it happens once every trader has asked. */
  settle: () => void;
  close: () => void;
}

export class SequencerClient {
  constructor(readonly url: string) {}

  private async call<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.url.replace(/\/$/, "") + path, {
        ...init,
        headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
      });
    } catch (e) {
      throw new SequencerError(`sequencer unreachable at ${this.url}: ${(e as Error).message}`, 0);
    }
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new SequencerError(String(body.error ?? res.statusText), res.status, body.setupRequired === true);
    }
    return body as T;
  }

  status() {
    return this.call<SequencerStatus>("/status");
  }
  attestation() {
    return this.call<SequencerAttestation>("/attestation");
  }
  /** `stake`: USDC stroops (7 decimals) each trader deposits as margin. */
  createMarket(traders: string[], stake: bigint) {
    return this.call<NewMarket>("/markets", { method: "POST", body: JSON.stringify({ traders, stake: stake.toString() }) });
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
  /** Practice venue only: the operator's view of a market, orders and accounts in the clear. */
  operatorView(marketId: string) {
    return this.call<OperatorView>(`/practice/operator/${marketId}`);
  }
  /** Practice venue only: the markets a trader is in. */
  async practiceMarkets(trader: string) {
    return (await this.call<{ markets: MarketState[] }>(`/practice/markets?trader=${trader}`)).markets;
  }
  /** Re-signs the settlement at the chain's current nonce. */
  resignSettlement(marketId: string) {
    return this.call<Settlement>(`/markets/${marketId}/settlement`, { method: "POST" });
  }

  /**
   * Opens the market socket. `sign` returns a hex ed25519 signature of the
   * message bytes (a burner Keypair) or of its SEP-53 digest (a wallet).
   * Orders are sealed to `orderKey` here, so only ciphertext is sent.
   */
  connect(
    marketId: string,
    address: string,
    orderKey: string,
    sign: (message: string) => Promise<string> | string,
    onMessage: (m: ServerMsg) => void,
  ): MarketSocket {
    const ws = new WebSocket(this.url.replace(/^http/, "ws").replace(/\/$/, "") + `/markets/${marketId}/ws`);
    ws.onmessage = async (ev) => {
      const m = JSON.parse(String(ev.data)) as ServerMsg;
      if (m.type === "challenge") {
        const signature = await sign(authMessage(marketId, m.nonce));
        ws.send(JSON.stringify({ type: "auth", address, signature }));
        return;
      }
      onMessage(m);
    };
    let closing = false;
    ws.onclose = () => {
      if (!closing) onMessage({ type: "error", message: "connection to the sequencer closed" });
    };
    const send = (o: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(o));
    return {
      order: (o) => {
        const envelope = sealOrder(orderKey, o, marketId, address);
        send({ type: "order", envelope });
        return envelope;
      },
      settle: () => send({ type: "settle" }),
      cancel: (id) => send({ type: "cancel", order: id }),
      close: () => {
        closing = true;
        ws.close();
      },
    };
  }
}
