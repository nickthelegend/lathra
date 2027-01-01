/**
 * Sealed messages. A player encrypts each one to the machine's X25519 key (bound in the TDX quote's report_data[32..64]). Byte for byte
 * the same as crates/sequencer/src/keys.rs:
 *
 *   shared = X25519(eph, key)
 *   k      = HKDF-SHA256(ikm = shared, salt = eph_pub || key, info = "lathra/message/v1")
 *   ct     = ChaCha20-Poly1305(k, nonce, JSON filled up to 256 bytes, aad = "lathra/message/v1:<session>:<player>")
 */
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { envelopeKey } from "./orders.js";

const enc = new TextEncoder();
const INFO = "lathra/message/v1";
/** Every message up to this size looks the same on the wire: a longer number would tell a higher bid. */
export const BLOCK = 256;
export const LONGEST = 4096;

/** What leaves the browser, hex. */
export interface Sealed {
  /** a key made for this one message */
  eph: string;
  nonce: string;
  ct: string;
}

const aad = (sessionId: string, player: string) => enc.encode(`${INFO}:${sessionId}:${player}`);
const open32 = (name: string, hex: string) => {
  const b = hexToBytes(hex);
  if (b.length !== 32) throw new Error(`${name} must be 32 bytes`);
  return b;
};

/** A throwaway pair, to try sealing without a server. */
export function sealingKeys(): { key: string; secret: string } {
  const secret = x25519.utils.randomSecretKey();
  return { key: bytesToHex(x25519.getPublicKey(secret)), secret: bytesToHex(secret) };
}

/** `fixed` is for test vectors only. */
type Fixed = { eph?: Uint8Array; nonce?: Uint8Array };
export function seal(key: string, message: object, sessionId: string, player: string, fixed: Fixed = {}): Sealed {
  const json = enc.encode(JSON.stringify(message));
  if (json.length > LONGEST) throw new Error(`a message is at most ${LONGEST} bytes, this one has ${json.length}`);
  const filled = new Uint8Array(Math.ceil(json.length / BLOCK) * BLOCK).fill(32); // spaces after JSON are JSON
  filled.set(json);
  return sealBytes(key, filled, sessionId, player, fixed);
}

/** Any bytes, of any length, which the wire then shows. */
export function sealBytes(key: string, plain: Uint8Array, sessionId: string, player: string, fixed: Fixed = {}): Sealed {
  const to = open32("the machine's key", key);
  const secret = fixed.eph ?? x25519.utils.randomSecretKey();
  const eph = x25519.getPublicKey(secret);
  const nonce = fixed.nonce ?? crypto.getRandomValues(new Uint8Array(12));
  const k = envelopeKey(x25519.getSharedSecret(secret, to), eph, to, INFO);
  return { eph: bytesToHex(eph), nonce: bytesToHex(nonce), ct: bytesToHex(chacha20poly1305(k, nonce, aad(sessionId, player)).encrypt(plain)) };
}

/** What the machine does. Throws when the key, the session, the player or one bit differs. */
export const openSealed = (secret: string, sealed: Sealed, sessionId: string, player: string): object =>
  JSON.parse(new TextDecoder().decode(openBytes(secret, sealed, sessionId, player))) as object;

export function openBytes(secret: string, sealed: Sealed, sessionId: string, player: string): Uint8Array {
  const own = open32("the secret", secret);
  const eph = open32("the message's key", sealed.eph);
  const k = envelopeKey(x25519.getSharedSecret(own, eph), eph, x25519.getPublicKey(own), INFO);
  try {
    return chacha20poly1305(k, hexToBytes(sealed.nonce), aad(sessionId, player)).decrypt(hexToBytes(sealed.ct));
  } catch {
    throw new Error("this message does not open: it was sealed for another key, session or player, or changed on the way");
  }
}

/** Names a sealed message in the session's log. */
export const sealedHash = (s: Sealed) => bytesToHex(sha256(hexToBytes(s.eph + s.nonce + s.ct)));
