/**
 * A line sealed both ways, between a player's program and the machine. Whoever passes it on (our gate, the host's proxy) sees that
 * something was said, not what, and cannot say anything in the player's name. Byte for byte the same as `Line` in crates/sequencer/src/keys.rs:
 *
 *   the player makes an X25519 key for this one socket and signs it together with the socket's nonce
 *   k  = HKDF-SHA256(ikm = X25519, salt = player's key || machine's key, info = "lathra/line/v1/<player|machine>:<session>:<nonce>")
 *   ct = ChaCha20-Poly1305(k, number of the piece, "+" or "." || text filled up with spaces), always 4,096 bytes, 8,224 in hex
 *
 * "+": the text goes on in the next piece. One size exists, so only the number of pieces could tell anything:
 *   from a player  one, or up to three when a message is longer than 1,792 bytes
 *   to a player    one for every answer (4,000 bytes at most, the machine sees to it); what everybody may see takes what it needs
 *
 * At a server that is not a secure machine nothing proves whose that key is: there this keeps out who passes the line on and changes
 * nothing, and not the server.
 */
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { envelopeKey } from "./orders.js";

type Said = { type: string } & Record<string, unknown>;
const PIECE = 4096, ROOM = PIECE - 1;

export class SealedLine {
  /** goes out with the player's signature over it */
  readonly key: string;
  private up: Uint8Array | null = null;
  private down: Uint8Array | null = null;
  private said = 0;
  private heard = 0;
  private parts: Uint8Array[] = [];
  /** `secret` is for test vectors only. */
  constructor(private readonly secret = x25519.utils.randomSecretKey()) {
    this.key = bytesToHex(x25519.getPublicKey(secret));
  }
  /** The machine has named this socket's nonce. `machine`: the key its quote covers. */
  start(machine: string, session: string, nonce: string) {
    const to = hexToBytes(machine);
    const shared = x25519.getSharedSecret(this.secret, to);
    const of = (who: string) => envelopeKey(shared, hexToBytes(this.key), to, `lathra/line/v1/${who}:${session}:${nonce}`);
    [this.up, this.down, this.said, this.heard, this.parts] = [of("player"), of("machine"), 0, 0, []];
  }
  /** The pieces to send, in order. */
  seal(message: object): string[] {
    const text = new TextEncoder().encode(JSON.stringify(message));
    return Array.from({ length: Math.ceil(text.length / ROOM) }, (_, i) => {
      const piece = new Uint8Array(PIECE).fill(32); // spaces after JSON are JSON
      piece[0] = ((i + 1) * ROOM < text.length ? "+" : ".").charCodeAt(0);
      piece.set(text.subarray(i * ROOM, (i + 1) * ROOM), 1);
      return bytesToHex(chacha20poly1305(this.up!, number(this.said++)).encrypt(piece));
    });
  }
  /**
   * One piece. null: what it belongs to goes on in the next one.
   * Before the player is let in the machine speaks in the clear: its nonce, or why not. After that only what it sealed counts.
   */
  read(text: string): Said | null {
    if (!this.heard && text.startsWith("{")) {
      const m = JSON.parse(text) as Said;
      if (m.type === "challenge" || m.type === "error") return m;
    }
    try {
      const piece = chacha20poly1305(this.down!, number(this.heard++)).decrypt(hexToBytes(text));
      if (piece.length !== PIECE) throw new Error("a piece has one size");
      this.parts.push(piece.subarray(1));
      if (piece[0] === "+".charCodeAt(0)) return null;
      const whole = new Uint8Array(this.parts.length * ROOM);
      this.parts.splice(0).forEach((p, i) => whole.set(p, i * ROOM));
      return JSON.parse(new TextDecoder().decode(whole)) as Said;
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
