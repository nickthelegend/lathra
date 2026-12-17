/**
 * The exact byte strings the SessionHub contract hashes. Kept byte-for-byte
 * in step with contracts/session-hub/src/lib.rs (checked against the
 * contract's `settle_digest` view in the testnet tests).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { StrKey } from "@stellar/stellar-sdk";

const enc = new TextEncoder();
export const ENCLAVE_DOMAIN = "lathra/enclave/v1";
export const SETTLE_DOMAIN = "lathra/settle/v1";
export const CHECKPOINT_DOMAIN = "lathra/checkpoint/v1";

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

function check32(name: string, b: Uint8Array) {
  if (b.length !== 32) throw new Error(`${name} must be 32 bytes, got ${b.length}`);
}

/** report_data[0..32] a quote must carry to register `sessionKey` (32-byte ed25519). */
export function enclaveBinding(sessionKey: Uint8Array): Uint8Array {
  check32("session key", sessionKey);
  return sha256(concat(enc.encode(ENCLAVE_DOMAIN), sessionKey));
}

export interface DigestContext {
  passphrase: string;
  hub: string;
}

function base(ctx: DigestContext, domain: string, id: bigint, nonce: bigint, deadline: bigint, root: Uint8Array) {
  check32("state root", root);
  return concat(
    enc.encode(domain),
    networkId(ctx.passphrase),
    contractBytes(ctx.hub),
    u64be(id),
    u64be(nonce),
    u64be(deadline),
    root,
  );
}

export function checkpointDigest(
  ctx: DigestContext,
  a: { id: bigint; nonce: bigint; deadline: bigint; stateRoot: Uint8Array },
): Uint8Array {
  return sha256(base(ctx, CHECKPOINT_DOMAIN, a.id, a.nonce, a.deadline, a.stateRoot));
}

export function settleDigest(
  ctx: DigestContext,
  a: {
    id: bigint;
    nonce: bigint;
    deadline: bigint;
    stateRoot: Uint8Array;
    randomness: Uint8Array;
    payouts: bigint[];
  },
): Uint8Array {
  check32("randomness", a.randomness);
  return sha256(
    concat(
      base(ctx, SETTLE_DOMAIN, a.id, a.nonce, a.deadline, a.stateRoot),
      a.randomness,
      u32be(a.payouts.length),
      ...a.payouts.map(i128be),
    ),
  );
}
