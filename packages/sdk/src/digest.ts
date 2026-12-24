/**
 * The exact byte strings the SessionHub contract hashes. Kept byte-for-byte
 * in step with contracts/session-hub/src/lib.rs (checked against the
 * contract's `settle_digest` view in the testnet tests).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { hexToBytes } from "@noble/hashes/utils.js";
import { Address, StrKey } from "@stellar/stellar-sdk";

const enc = new TextEncoder();
export const ENCLAVE_DOMAIN = "lathra/enclave/v2";
export const SETTLE_DOMAIN = "lathra/settle/v2";
export const CHECKPOINT_DOMAIN = "lathra/checkpoint/v2";
/** FIPS 204 context string of every Lathra ML-DSA-65 signature. */
export const PQ_CONTEXT = "lathra/v2";
export const ML_DSA_65_PK_LEN = 1952;
export const ML_DSA_65_SIG_LEN = 3309;

/** A price as the oracle stores it (its own decimals) and its timestamp; 0/0 = no oracle. */
export interface PricePoint {
  price: bigint;
  timestamp: bigint;
}
export const NO_MARK: PricePoint = { price: 0n, timestamp: 0n };

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function u64be(v: number | bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(v), false);
  return b;
}

export function u32be(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, false);
  return b;
}

export function i128be(v: bigint): Uint8Array {
  const b = new Uint8Array(16);
  let x = BigInt.asUintN(128, v);
  for (let i = 15; i >= 0; i--) {
    b[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return b;
}

export function networkId(passphrase: string): Uint8Array {
  return sha256(enc.encode(passphrase));
}

function contractBytes(contractId: string): Uint8Array {
  return new Uint8Array(StrKey.decodeContract(contractId));
}

/** The number the contract gives a session, from its opener and their salt (32 bytes in hex). */
export function sessionId(opener: string, salt: string): bigint {
  const h = sha256(concat(enc.encode("lathra/session-id/v3"), Address.fromString(opener).toScVal().toXDR(), hexToBytes(salt)));
  return new DataView(h.buffer, h.byteOffset).getBigUint64(0);
}

function check32(name: string, b: Uint8Array) {
  if (b.length !== 32) throw new Error(`${name} must be 32 bytes, got ${b.length}`);
}

/**
 * report_data[0..32] a quote must carry to register an enclave:
 * sha256("lathra/enclave/v2" || ed25519 key || sha256(ML-DSA-65 public key)).
 */
export function enclaveBinding(sessionKey: Uint8Array, pqKey: Uint8Array): Uint8Array {
  check32("session key", sessionKey);
  if (pqKey.length !== ML_DSA_65_PK_LEN) throw new Error(`ML-DSA-65 key must be ${ML_DSA_65_PK_LEN} bytes, got ${pqKey.length}`);
  return sha256(concat(enc.encode(ENCLAVE_DOMAIN), sessionKey, sha256(pqKey)));
}

export interface DigestContext {
  passphrase: string;
  hub: string;
}

function base(
  ctx: DigestContext,
  domain: string,
  id: bigint,
  nonce: bigint,
  deadline: bigint,
  root: Uint8Array,
  mark: PricePoint,
) {
  check32("state root", root);
  return concat(
    enc.encode(domain),
    networkId(ctx.passphrase),
    contractBytes(ctx.hub),
    u64be(id),
    u64be(nonce),
    u64be(deadline),
    root,
    i128be(mark.price),
    u64be(mark.timestamp),
  );
}

export function checkpointDigest(
  ctx: DigestContext,
  a: { id: bigint; nonce: bigint; deadline: bigint; stateRoot: Uint8Array; mark?: PricePoint },
): Uint8Array {
  return sha256(base(ctx, CHECKPOINT_DOMAIN, a.id, a.nonce, a.deadline, a.stateRoot, a.mark ?? NO_MARK));
}

export function settleDigest(
  ctx: DigestContext,
  a: {
    id: bigint;
    nonce: bigint;
    deadline: bigint;
    stateRoot: Uint8Array;
    mark?: PricePoint;
    randomness: Uint8Array;
    payouts: bigint[];
  },
): Uint8Array {
  check32("randomness", a.randomness);
  return sha256(
    concat(
      base(ctx, SETTLE_DOMAIN, a.id, a.nonce, a.deadline, a.stateRoot, a.mark ?? NO_MARK),
      a.randomness,
      u32be(a.payouts.length),
      ...a.payouts.map(i128be),
    ),
  );
}
