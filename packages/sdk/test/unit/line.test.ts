import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { SealedLine, envelopeKey, seal } from "../../src/index.js";

// crates/sequencer/tests/keys_orders.rs "a line": the machine's key from seed [3;32], the player's [4;32]
const MACHINE = "5dfedd3b6bd47f6fa28ee15d969d5bb0ea53774d488bdaf9df1c6e0124b3ef22";
const [SESSION, NONCE] = ["00000000000000aa", "0f0f"];
const player = () => {
  const l = new SealedLine(new Uint8Array(32).fill(4));
  l.start(MACHINE, SESSION, NONCE);
  return l;
};
/** The pieces the machine sends, made with its secret as the Rust side makes them. */
function machine(player: string, pieces: string[], secret = new Uint8Array(32).fill(3)) {
  const theirs = Uint8Array.from(Buffer.from(player, "hex")), own = x25519.getPublicKey(secret);
  const k = envelopeKey(x25519.getSharedSecret(secret, theirs), theirs, own, `lathra/line/v1/machine:${SESSION}:${NONCE}`);
  return pieces.map((text, i) => {
    const n = new Uint8Array(12);
    n[11] = i;
    return bytesToHex(chacha20poly1305(k, n).encrypt(new TextEncoder().encode(text.padEnd(4096))));
  });
}
const whole = (o: object) => `.${JSON.stringify(o)}`;

describe("a sealed line", () => {
  it("matches the Rust side byte for byte", () => {
    const [first] = machine(player().key, [whole({ type: "taken", bid: "12.5" })]);
    expect(first.length).toBe(8224);
    expect(bytesToHex(sha256(new TextEncoder().encode(first)))).toBe("fd352109edbf92787688365f829a1a0e331d980566b676c25fb505a102dade7a");
  });

  it("opens what the machine said, once and in order", () => {
    const [a, b] = machine(player().key, [whole({ type: "taken", bid: "12.5" }), whole({ type: "bidder" })]);
    const l = player();
    expect(l.read(a)).toEqual({ type: "taken", bid: "12.5" });
    expect(l.read(b)).toEqual({ type: "bidder" });
    expect(() => player().read(b), "one left out").toThrow(/on the way/);
    const again = player();
    again.read(a);
    expect(() => again.read(a), "the same twice").toThrow(/on the way/);
    expect(() => player().read(machine(player().key, [whole({ type: "taken" })], new Uint8Array(32).fill(9))[0]), "somebody else's").toThrow(/on the way/);
  });

  it("believes nothing in the clear once the player asked to come in, but a refusal", () => {
    const l = player();
    expect(l.read('{"type":"error","message":"not a player"}').type).toBe("error");
    expect(() => l.read('{"type":"welcome","you":0}')).toThrow(/on the way/);
    const m = player();
    m.read(machine(m.key, [whole({ type: "welcome" })])[0]);
    expect(() => m.read('{"type":"error","message":"x"}')).toThrow(/on the way/);
  });

  it("puts a long text together again, whatever letter the pieces part", () => {
    const text = JSON.stringify({ type: "state", state: "é".repeat(5000) }), bytes = new TextEncoder().encode(text);
    const parts = [0, 1, 2].map((i) => bytes.subarray(i * 4095, (i + 1) * 4095));
    const l = player();
    const own = new Uint8Array(32).fill(3), theirs = Uint8Array.from(Buffer.from(l.key, "hex"));
    const k = envelopeKey(x25519.getSharedSecret(own, theirs), theirs, x25519.getPublicKey(own), `lathra/line/v1/machine:${SESSION}:${NONCE}`);
    const said = parts.map((p, i) => {
      const piece = new Uint8Array(4096).fill(32);
      piece[0] = (i < 2 ? "+" : ".").charCodeAt(0);
      piece.set(p, 1);
      const n = new Uint8Array(12);
      n[11] = i;
      return l.read(bytesToHex(chacha20poly1305(k, n).encrypt(piece)));
    });
    expect(said).toEqual([null, null, JSON.parse(text)]);
  });

  it("has one size: a bid, a cancelled order and a message of 1,792 bytes look the same", () => {
    const l = player();
    const send = (message: object) => l.seal({ type: "send", ref: "a".repeat(64), envelope: seal(MACHINE, message, SESSION, "G".repeat(56)) });
    const long = (n: number) => ({ say: "x".repeat(n - '{"say":""}'.length) });
    for (const pieces of [l.seal({ type: "done" }), l.seal({ type: "cancel", order: 1234567 }), send({ bid: "7" }), send({ bid: "12345.6789012" }), send(long(1792))])
      expect(pieces.map((p) => p.length)).toEqual([8224]);
    expect(send(long(1793)).map((p) => p.length)).toEqual([8224, 8224]);
    expect(send(long(4096)).length).toBe(3);
  });
});
