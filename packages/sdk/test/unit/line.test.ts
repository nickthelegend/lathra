import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { SealedLine, envelopeKey } from "../../src/index.js";

// crates/sequencer/tests/keys_orders.rs "a line": the machine's key from seed [3;32], the player's [4;32]
const MACHINE = "5dfedd3b6bd47f6fa28ee15d969d5bb0ea53774d488bdaf9df1c6e0124b3ef22";
const [SESSION, NONCE] = ["00000000000000aa", "0f0f"];
const player = () => {
  const l = new SealedLine(new Uint8Array(32).fill(4));
  l.start(MACHINE, SESSION, NONCE);
  return l;
};
/** What the machine says, made with its secret as the Rust side makes it. */
function machine(player: string, said: object[], secret = new Uint8Array(32).fill(3)) {
  const theirs = Uint8Array.from(Buffer.from(player, "hex")), own = x25519.getPublicKey(secret);
  const k = envelopeKey(x25519.getSharedSecret(secret, theirs), theirs, own, `lathra/line/v1/machine:${SESSION}:${NONCE}`);
  return said.map((o, i) => {
    const n = new Uint8Array(12);
    n[11] = i;
    return bytesToHex(chacha20poly1305(k, n).encrypt(new TextEncoder().encode(JSON.stringify(o).padEnd(256))));
  });
}

describe("a line to a secure machine", () => {
  it("matches the Rust side byte for byte", () => {
    const [first] = machine(player().key, [{ type: "taken", bid: "12.5" }]);
    expect(bytesToHex(sha256(new TextEncoder().encode(first)))).toBe("c11ddd6fd8b31b9904e1e6208827f67ff00ac22d4a77ba3e8a491772a18a22fa");
  });

  it("opens what the machine said, once and in order", () => {
    const [a, b] = machine(player().key, [{ type: "taken", bid: "12.5" }, { type: "bidder" }]);
    const l = player();
    expect(l.read(a)).toEqual({ type: "taken", bid: "12.5" });
    expect(l.read(b)).toEqual({ type: "bidder" });
    expect(() => player().read(b), "one left out").toThrow(/on the way/);
    const again = player();
    again.read(a);
    expect(() => again.read(a), "the same twice").toThrow(/on the way/);
    expect(() => player().read(machine(player().key, [{ type: "taken" }], new Uint8Array(32).fill(9))[0]), "somebody else's").toThrow(/on the way/);
  });

  it("believes nothing in the clear once the player asked to come in, but a refusal", () => {
    const l = player();
    expect(l.read('{"type":"error","message":"not a player"}').type).toBe("error");
    expect(() => l.read('{"type":"welcome","you":0}')).toThrow(/on the way/);
    const m = player();
    m.read(machine(m.key, [{ type: "welcome" }])[0]);
    expect(() => m.read('{"type":"error","message":"x"}')).toThrow(/on the way/);
  });

  it("does not tell a long message from a short one", () => {
    const l = player();
    expect(l.seal({ type: "done" }).length).toBe(l.seal({ type: "cancel", order: 1234567 }).length);
  });
});
