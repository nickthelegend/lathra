import { bytesToHex } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import { appAddress, fromStroops, logRoot, openSealed, seal, sealedHash, sealingKeys, seedCommitment, toStroops } from "../../src/index.js";

const PLAYER = "GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS";
const SESSION = "00000000000000ff";
// crates/sequencer/tests/keys_orders.rs: EnclaveKeys::from_seeds([1;32],[2;32],[3;32]), eph [4;32], nonce [5;12]
const KEY = "5dfedd3b6bd47f6fa28ee15d969d5bb0ea53774d488bdaf9df1c6e0124b3ef22";

describe("amounts", () => {
  it("are exact, both ways", () => {
    for (const [s, v] of [["7.5", 75_000_000n], ["0.0000001", 1n], ["20", 200_000_000n], ["0", 0n], ["999999999999.9999999", 9_999_999_999_999_999_999n]] as const) {
      expect(toStroops(s)).toBe(v);
      expect(fromStroops(v)).toBe(s);
    }
    expect(fromStroops(-5_000_000n)).toBe("-0.5");
    for (const bad of ["", "-1", "1e3", "1.", ".5", "1.00000001", "1,5", NaN, 1e21]) expect(() => toStroops(bad), String(bad)).toThrow(/is not an amount/);
  });
});

describe("sealed messages", () => {
  const { key, secret } = sealingKeys();
  const sealed = seal(key, { bid: "7.5" }, SESSION, PLAYER);

  it("match the Rust side byte for byte", () => {
    const s = seal(KEY, { bid: "7.5" }, SESSION, PLAYER, { eph: new Uint8Array(32).fill(4), nonce: new Uint8Array(12).fill(5) });
    expect(sealedHash(s)).toBe("90cc5f66a2112b4d58f17024c42d432ab858f6c504e6d1595de1dd9ee9deab43");
  });

  it("open with the machine's secret, for this session and this player", () => {
    expect(openSealed(secret, sealed, SESSION, PLAYER)).toEqual({ bid: "7.5" });
    const flipped = sealed.ct.slice(0, -1) + (sealed.ct.endsWith("0") ? "1" : "0");
    for (const [what, open] of [
      ["another key", () => openSealed(sealingKeys().secret, sealed, SESSION, PLAYER)],
      ["another session", () => openSealed(secret, sealed, "00000000000000fe", PLAYER)],
      ["another player", () => openSealed(secret, sealed, SESSION, "GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z")],
      ["one bit", () => openSealed(secret, { ...sealed, ct: flipped }, SESSION, PLAYER)],
    ] as const) expect(open, what).toThrow(/does not open/);
  });

  it("do not tell a high bid from a low one by their length", () => {
    const long = seal(key, { bid: "19999.9999999" }, SESSION, PLAYER);
    expect(long.ct.length).toBe(sealed.ct.length);
    expect(long.eph).not.toBe(sealed.eph);
    expect(seal(key, { text: "x".repeat(300) }, SESSION, PLAYER).ct.length).toBe((512 + 16) * 2);
    expect(() => seal(key, { text: "x".repeat(4096) }, SESSION, PLAYER)).toThrow(/at most 4096/);
  });
});

it("hashes a session's log like the machine does", () => {
  // crates/sequencer/tests/apps.rs has the same two
  expect(logRoot(255n, [])).toBe("b26fcaa629778b9dd4a569a6f56fab19c97debb4b4300b1c25426d72ad0bb53b");
  expect(logRoot(255n, [bytesToHex(new Uint8Array(32).fill(1)), bytesToHex(new Uint8Array(32).fill(2))])).toBe("9a04618d70ee71a23e673d7464b2b33a0226387c4c82dda405872aafcf1fff03");
});

it("binds an app that was handed in to its session, like the machine does", () => {
  // crates/sequencer/tests/apps.rs has the same three
  const fill = (n: number) => bytesToHex(new Uint8Array(32).fill(n));
  const app = `hands@${fill(7)}`;
  expect(logRoot(255n, [], app)).toBe("0ad0a89b09dd0985f1bc2d3180c4d524d4b94b34e4cc7b37f02255487acf6cf3");
  expect(logRoot(255n, [fill(1), fill(2)], app)).toBe("03c70c47e12ac2852481db5249cd04c79326c212e4a968f452a81196f7a5bd95");
  const seed = "8c0cc17a04942cc4f8e0fe0b302606d3108860c126428ba2ceeb5f9ed41c2b05";
  expect(seedCommitment(app, seed)).toBe("e442def4986e66163580c0cf747ec5fe721036ebf52c1f29bff4eba27033b18c");
  expect([logRoot(255n, [], "rps"), seedCommitment("rps", seed)]).toEqual([logRoot(255n, []), seed]);
  expect(appAddress("hands", new Uint8Array())).toBe("hands@e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  for (const name of ["", "Hands", "a/b", "x".repeat(41)]) expect(() => appAddress(name, new Uint8Array())).toThrow("an app's name");
});
