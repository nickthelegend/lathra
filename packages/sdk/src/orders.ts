/**
 * Sealed perps orders. A trader encrypts each order to the enclave's X25519
 * order key (bound in the TDX quote's report_data[32..64]); only the TD can
 * open it. Byte-for-byte the same as crates/sequencer/src/keys.rs:
 *
 *   shared = X25519(eph, orderKey)
 *   key    = HKDF-SHA256(ikm = shared, salt = eph_pub || orderKey, info = "lathra/order/v1")
 *   ct     = ChaCha20-Poly1305(key, nonce, JSON(order), aad = "lathra/order/v1:<market>:<trader>")
 */
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const enc = new TextEncoder();
export const ORDER_KEY_DOMAIN = "lathra/orders/v1";

export type Side = "long" | "short";
export type OrderKind = "market" | "limit";

/** What the enclave matches. Sizes in whole XLM, prices in micro-USD per XLM. */
export interface PerpOrder {
  side: Side;
  kind: OrderKind;
  size: number;
  /** limit orders only */
  limit?: number;
  /** 1..10 */
  leverage: number;
}

export interface OrderEnvelope {
  eph: string;
  nonce: string;
  ct: string;
}

export const MAX_LEVERAGE = 10;
export const MAX_ORDER_XLM = 50_000;
/** Maintenance margin is 1/20 = 5% of notional (MM_DIVISOR in crates/sequencer/src/perps.rs). */
export const MM_DIVISOR = 20;

/** Throws a readable error for an order the enclave would refuse. */
export function validateOrder(o: PerpOrder): void {
  if (!Number.isInteger(o.size) || o.size < 1 || o.size > MAX_ORDER_XLM) throw new Error(`size must be 1..${MAX_ORDER_XLM} whole XLM`);
  if (!Number.isInteger(o.leverage) || o.leverage < 1 || o.leverage > MAX_LEVERAGE) throw new Error(`leverage must be 1..${MAX_LEVERAGE}`);
  if (o.kind === "limit" && !(Number.isInteger(o.limit) && (o.limit as number) > 0)) throw new Error("a limit order needs a positive limit price (micro-USD)");
  if (o.kind === "market" && o.limit !== undefined) throw new Error("a market order has no limit price");
}

/**
 * The oracle price at which a position is liquidated: where equity falls below
 * 1/20 of notional. `position` in signed XLM, `equity` in micro-USD at `mark`.
 * Null when no positive price would do it.
 */
export function liquidationPrice(position: number, equity: number, mark: number): number | null {
  if (!position) return null;
  // equity + position * (p - mark) = |position| * p / MM_DIVISOR
  const p = (position * mark - equity) / (position - Math.abs(position) / MM_DIVISOR);
  return p > 0 ? p : null;
}

/** The JSON the enclave parses: field order matches the Rust struct. */
export function orderJson(o: PerpOrder): string {
  const base: Record<string, unknown> = { side: o.side, kind: o.kind, size: o.size };
  if (o.kind === "limit") base.limit = o.limit;
  base.leverage = o.leverage;
  return JSON.stringify(base);
}

export function orderAad(marketId: string, trader: string): Uint8Array {
  return enc.encode(`lathra/order/v1:${marketId}:${trader}`);
}

/** report_data[32..64] a quote must carry for this order key. */
export function orderKeyBinding(orderKey: Uint8Array): Uint8Array {
  return sha256(new Uint8Array([...enc.encode(ORDER_KEY_DOMAIN), ...orderKey]));
}

/** `info` keeps an order (`lathra/order/v1`) and a session's message (`lathra/message/v1`, seal.ts) apart. */
export function envelopeKey(shared: Uint8Array, eph: Uint8Array, orderKey: Uint8Array, info = "lathra/order/v1"): Uint8Array {
  return hkdf(sha256, shared, new Uint8Array([...eph, ...orderKey]), enc.encode(info), 32);
}

/**
 * Seals an order to the enclave. `ephSecret` and `nonce` default to fresh
 * random values; pass them only for test vectors.
 */
export function sealOrder(
  orderKeyHex: string,
  order: PerpOrder | string,
  marketId: string,
  trader: string,
  opts: { ephSecret?: Uint8Array; nonce?: Uint8Array } = {},
): OrderEnvelope {
  const pt = typeof order === "string" ? order : (validateOrder(order), orderJson(order));
  const orderKey = hexToBytes(orderKeyHex);
  if (orderKey.length !== 32) throw new Error("order key must be 32 bytes");
  const ephSecret = opts.ephSecret ?? x25519.utils.randomSecretKey();
  const eph = x25519.getPublicKey(ephSecret);
  const shared = x25519.getSharedSecret(ephSecret, orderKey);
  const nonce = opts.nonce ?? crypto.getRandomValues(new Uint8Array(12));
  const ct = chacha20poly1305(envelopeKey(shared, eph, orderKey), nonce, orderAad(marketId, trader)).encrypt(enc.encode(pt));
  return { eph: bytesToHex(eph), nonce: bytesToHex(nonce), ct: bytesToHex(ct) };
}

/** Reflector (14 decimals) to micro-USD, as the engine converts it. */
export function priceToMicro(price: bigint, decimals = 14): number {
  return decimals >= 6 ? Number(price / 10n ** BigInt(decimals - 6)) : Number(price * 10n ** BigInt(6 - decimals));
}
