import { x25519 } from "@noble/curves/ed25519.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { MM_DIVISOR, liquidationPrice, orderJson, priceToMicro, sealOrder, validateOrder } from "../../src/index.js";

const TRADER = "GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS";
// crates/sequencer/tests/keys_orders.rs: EnclaveKeys::from_seeds([1;32],[2;32],[3;32]), eph [4;32], nonce [5;12]
const orderKey = bytesToHex(x25519.getPublicKey(new Uint8Array(32).fill(3)));
const order = { side: "long", kind: "limit", size: 250, limit: 119500, leverage: 5 } as const;

describe("sealed orders", () => {
  it("serialises exactly what the enclave parses", () => {
    expect(orderJson(order)).toBe('{"side":"long","kind":"limit","size":250,"limit":119500,"leverage":5}');
    expect(orderJson({ side: "short", kind: "market", size: 3, leverage: 1 })).toBe('{"side":"short","kind":"market","size":3,"leverage":1}');
  });

  it("matches the Rust envelope byte for byte", () => {
    const env = sealOrder(orderKey, order, "m1", TRADER, {
      ephSecret: new Uint8Array(32).fill(4),
      nonce: new Uint8Array(12).fill(5),
    });
    expect(orderKey).toMatchInlineSnapshot(`"5dfedd3b6bd47f6fa28ee15d969d5bb0ea53774d488bdaf9df1c6e0124b3ef22"`);
    expect(env.ct).toMatchInlineSnapshot(`"a07a69baa1230e44880fb71a226b868ea3787d6b20fcca0ee6b811f4a0bc5557ece8961beaa8d522a938978f3e3d2900775a87c01a6f79da9014e1e103828745a8188b679c97a673d159fa0663424a2005223b76f5"`);
  });

  it("uses fresh randomness by default", () => {
    const a = sealOrder(orderKey, order, "m1", TRADER);
    const b = sealOrder(orderKey, order, "m1", TRADER);
    expect(a.eph).not.toBe(b.eph);
    expect(a.ct).not.toBe(b.ct);
  });

  it("refuses orders the enclave would refuse", () => {
    expect(() => validateOrder({ ...order, leverage: 11 })).toThrow(/leverage/);
    expect(() => validateOrder({ ...order, size: 0 })).toThrow(/size/);
    expect(() => validateOrder({ side: "long", kind: "limit", size: 1, leverage: 1 })).toThrow(/limit/);
  });

  it("converts Reflector prices like the engine", () => {
    expect(priceToMicro(11911057307404n)).toBe(119110);
  });
});

describe("liquidation price", () => {
  // the enclave's rule: Account::below_maintenance in crates/sequencer/src/plain.rs
  const liquidated = (pos: number, equity: number, mark: number, at: number) => (equity + pos * (at - mark)) * MM_DIVISOR < Math.abs(pos) * at;

  it.each([[4000, 100_000_000, 230_000], [-4000, 100_000_000, 230_000], [900, 37_500_000, 101_250]])("sits exactly where the enclave starts liquidating (%d XLM)", (pos, equity, mark) => {
    const p = liquidationPrice(pos, equity, mark)!;
    const worse = Math.sign(pos) * -1;
    expect(liquidated(pos, equity, mark, p + worse)).toBe(true);
    expect(liquidated(pos, equity, mark, p - worse)).toBe(false);
  });

  it("has none without a position, or when margin covers a fall to zero", () => {
    expect(liquidationPrice(0, 100_000_000, 230_000)).toBeNull();
    expect(liquidationPrice(400, 100_000_000, 230_000)).toBeNull();
  });
});
