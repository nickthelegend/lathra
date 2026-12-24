/** Every term a server could change, one at a time. The same on a real server and with real stakes: test/testnet/liar.testnet.test.ts. */
import { describe, expect, it } from "vitest";
import { TESTNET, holdAsked, holdOnStellar, holdRound, holdSame, roundAt, seedCommitment, sessionId, type Asked, type Session as HubSession, type Told } from "../../src/index.js";

const [ANN, BOB, BOT, STRANGER] = ["GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS", "GCYGV3SRNF7IZKG572QR3LQXXZJVMBJJLTBJ4NHXYFO3VUOQB5XPWM2Z", "GCNSZRWYJP6BXT24C2E2CPPSSCHQ5XBEBLBIUTLKV2IC7FJI42WH624X", "GAT3TB3XF2AG2SZOQZ5XOGHMANVOTVQZTY7DUBZVK3XWV5SSOICOLMK6"];
const salt = "07".repeat(32), hash = "ab".repeat(32), key = "cd".repeat(32), now = 1_798_100_000;
const asked: Asked = { app: "auction", opener: ANN, players: [ANN, BOB, "free", "bot"], stake: "10", token: TESTNET.nativeToken, params: { item: "A lantern", reserve: "2" }, salt, seconds: 60 };
const told: Told = {
  id: sessionId(ANN, salt).toString(16).padStart(16, "0"), app: "auction", params: { reserve: "2", item: "A lantern" }, opener: 0, players: [ANN, BOB, null, BOT], stake: "10",
  token: TESTNET.nativeToken, timeoutSecs: 180, salt, seedCommitment: hash, beaconRound: null,
};
const refused = (f: () => void, what: string) => expect(f, what).toThrow(expect.objectContaining({ code: "NotAgreed", message: expect.stringContaining("nothing was paid") }));

it("gives a session the number the contract gives it", () => {
  // crates/sequencer/tests/keys_orders.rs has the same one, from the contract's session_id_for on testnet
  expect(sessionId("GA2GRZXGXXQJBMD7TENHF2OXRJ5ZOIHZ7KZRR26ODKREYZIQM6FDONAS", "01".repeat(32)).toString(16)).toBe("94a94c5ee2a833bc");
});

describe("what the server says", () => {
  it("is held to what was asked for", () => {
    holdAsked(told, asked, [BOT]);
    const lies: Partial<Told>[] = [
      { app: "rps" }, { stake: "100" }, { token: TESTNET.usdcToken }, { params: { item: "A lantern" } }, { params: { item: "A lantern", reserve: "2", more: 1 } }, { id: "00000000000000ff" }, { salt: hash }, { opener: 1 },
      { timeoutSecs: 59 }, { timeoutSecs: 86_400 }, { players: [ANN, STRANGER, null, BOT] }, { players: [ANN, BOB, STRANGER, BOT] }, { players: [ANN, BOB, null, STRANGER] }, { players: [ANN, BOB, null, null] }, { players: [ANN, BOB, null, BOT, STRANGER] },
    ];
    for (const lie of lies) refused(() => holdAsked({ ...told, ...lie }, asked, [BOT]), JSON.stringify(lie));
    // one bot can't sit on two seats
    refused(() => holdAsked({ ...told, players: [ANN, BOT, BOT] }, { ...asked, players: [ANN, "bot", "bot"] }, [BOT]), "a bot twice");
  });

  it("stays the same, but for a free seat and the drand round", () => {
    holdSame({ ...told, players: [ANN, BOB, STRANGER, BOT], beaconRound: 5 }, told);
    const lies: Partial<Told>[] = [{ id: "0" }, { app: "rps" }, { stake: "100" }, { token: BOB }, { params: {} }, { opener: 1 }, { timeoutSecs: 181 }, { salt: hash }, { seedCommitment: salt }, { players: [ANN, STRANGER, null, BOT] }, { players: [ANN, BOB, null] }];
    for (const lie of lies) refused(() => holdSame({ ...told, ...lie }, told), JSON.stringify(lie));
  });

  it("binds the session to the app's own code, if somebody handed it in", () => {
    const [app, other] = ["01", "02"].map((x) => `hands@${x.repeat(32)}`) as [string, string];
    const mine: Told = { ...told, app, seedHash: hash, seedCommitment: seedCommitment(app, hash) };
    holdAsked(mine, { ...asked, app }, [BOT]);
    holdSame(mine, mine);
    // another app under this one's name; one without a word about its code; and the two hashes of nothing in particular
    for (const lie of [{ seedCommitment: seedCommitment(other, hash) }, { seedCommitment: hash }, { seedHash: undefined }, { seedHash: salt }] satisfies Partial<Told>[]) {
      refused(() => holdAsked({ ...mine, ...lie }, { ...asked, app }, [BOT]), JSON.stringify(lie));
      refused(() => holdSame({ ...mine, ...lie }, { ...mine, ...lie }), JSON.stringify(lie)); // whoever joins has only this one to go by
    }
  });

  it("names a drand round that is still to come, and comes in time", () => {
    holdRound({ ...told, beaconRound: roundAt(now) + 13 }, now);
    for (const beaconRound of [null, 1, roundAt(now) - 1, roundAt(now + 200)]) refused(() => holdRound({ ...told, beaconRound }, now), String(beaconRound));
  });
});

it("what is on Stellar is held to what was agreed, before a stake moves", () => {
  const full = { ...told, players: [ANN, BOB, STRANGER, BOT], beaconRound: 5 };
  const on: HubSession = {
    id: 1n, creator: ANN, enclave: key, token: TESTNET.nativeToken, players: full.players, deposited: [false, false, false, false], stake: 100_000_000n, beaconRound: 5n, seedCommitment: hash,
    stateRoot: "", nonce: 0n, openedAt: now, timeoutAt: now + 180, status: "open", payouts: [], oracle: null, mark: { price: 0n, timestamp: 0n },
  };
  holdOnStellar(on, full, key, null);
  const lies: Partial<HubSession>[] = [
    { stake: 1_000_000_000n }, { token: TESTNET.usdcToken }, { players: [ANN, BOB, BOT, STRANGER] }, { players: [ANN, BOB, STRANGER] }, { enclave: hash }, { seedCommitment: key }, { beaconRound: 6n },
    { oracle: { contract: TESTNET.oracle, asset: "XLM" } }, { timeoutAt: now + 3600 },
  ];
  for (const lie of lies) refused(() => holdOnStellar({ ...on, ...lie }, full, key, null), Object.keys(lie)[0]!);
});
