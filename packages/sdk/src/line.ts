/**
 * A line to a secure machine, sealed both ways. Whoever passes it on (our gate, the host's proxy) sees that something was said, not
 * what, and cannot say anything in the player's name. Byte for byte the same as `Line` in crates/sequencer/src/keys.rs:
 *
 *   the player makes an X25519 key for this one socket and signs it together with the socket's nonce
 *   k  = HKDF-SHA256(ikm = X25519, salt = player's key || machine's key, info = "lathra/line/v1/<player|machine>:<session>:<nonce>")
 *   ct = ChaCha20-Poly1305(k, number of the message, JSON filled up to 256 bytes)
 */
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { envelopeKey } from "./orders.js";
import { BLOCK } from "./seal.js";

type Said = { type: string } & Record<string, unknown>;

export class SealedLine {
  /** goes out with the player's signature over it */
  readonly key: string;
  private up: Uint8Array | null = null;
  private down: Uint8Array | null = null;
  private said = 0;
  private heard = 0;
  /** `secret` is for test vectors only. */
  constructor(private readonly secret = x25519.utils.randomSecretKey()) {
    this.key = bytesToHex(x25519.getPublicKey(secret));
  }
  /** The machine has named this socket's nonce. `machine`: the key its quote covers. */
  start(machine: string, session: string, nonce: string) {
    const to = hexToBytes(machine);
    const shared = x25519.getSharedSecret(this.secret, to);
    const of = (who: string) => envelopeKey(shared, hexToBytes(this.key), to, `lathra/line/v1/${who}:${session}:${nonce}`);
    [this.up, this.down, this.said, this.heard] = [of("player"), of("machine"), 0, 0];
  }
  seal(message: object): string {
    const json = new TextEncoder().encode(JSON.stringify(message));
    const filled = new Uint8Array(Math.ceil(json.length / BLOCK) * BLOCK).fill(32); // spaces after JSON are JSON
    filled.set(json);
    return bytesToHex(chacha20poly1305(this.up!, number(this.said++)).encrypt(filled));
  }
  /** Before the player is let in the machine speaks in the clear: its nonce, or why not. After that only what it sealed counts. */
  read(text: string): Said {
    if (!this.heard && text.startsWith("{")) {
      const m = JSON.parse(text) as Said;
      if (m.type === "challenge" || m.type === "error") return m;
    }
    try {
      return JSON.parse(new TextDecoder().decode(chacha20poly1305(this.down!, number(this.heard++)).decrypt(hexToBytes(text)))) as Said;
    } catch {
      throw new Error("something on the way changed what the machine said");
    }
  }
}
function number(n: number) {
  const b = new Uint8Array(12);
  new DataView(b.buffer).setBigUint64(4, BigInt(n));
  return b;
}
