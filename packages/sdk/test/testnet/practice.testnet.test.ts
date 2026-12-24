/**
 * A full round on the unattested practice venue, on Stellar testnet with real
 * USDC: open, deposit, sealed orders, matching, close, settle. Then the
 * attested hub is asked to accept the same sequencer key and refuses.
 *
 * Needs a running venue: `pnpm start` in another terminal.
 */
import { Buffer } from "buffer";
import { Asset, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { beforeAll, describe, expect, it } from "vitest";
import {
  BeaconContract,
  SequencerClient,
  SessionHub,
  TESTNET,
  balances,
  beaconTx,
  buyTestUsdc,
  friendbot,
  keypairSigner,
  practiceNet,
  roundTime,
  roundTxs,
  type AccountMsg,
  type MarketState,
  type SequencerStatus,
  type ServerMsg,
} from "../../src/index.js";
import { caughtUp, feesPaid, fundedAccount, record, sleep } from "./helpers.js";

const URL_ = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
const seq = new SequencerClient(URL_);
/** A settled session of the practice hub (docs/PROOF.md). */
const OVER = 15896274022484011017n;
const STAKE = 1_000_000_000n; // 100 USDC
let status: SequencerStatus;

beforeAll(async () => {
  status = await seq.status().catch(() => {
    throw new Error(`no practice venue at ${URL_}: run \`pnpm start\` first`);
  });
});

/** Waits until a message (or the state so far) satisfies `ok`. */
function inbox() {
  const all: ServerMsg[] = [];
  return {
    push: (m: ServerMsg) => all.push(m),
    async until<T>(what: string, pick: (m: ServerMsg) => T | undefined | false, seconds = 60): Promise<T> {
      for (let i = 0; i < seconds * 5; i++) {
        for (const m of all) {
          const r = pick(m);
          if (r) return r;
        }
        await sleep(200);
      }
      throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(all.at(-1))}`);
    },
    clear: () => all.splice(0),
  };
}
const account = (ok: (a: AccountMsg) => boolean) => (m: ServerMsg) => m.type === "account" && ok(m) && m;
const state = (ok: (s: MarketState) => boolean) => (m: ServerMsg) => "state" in m && ok(m.state) && m.state;

describe("the unattested practice venue on testnet", () => {
  it("says what it is, on its own contract", async () => {
    expect(status).toMatchObject({ ready: true, venue: "practice", hub: TESTNET.practiceHub });
    expect(status.warning).toContain("operator could see your orders");
    await expect(seq.attestation()).rejects.toMatchObject({ status: 409 });
    const practice = await SessionHub.connect(practiceNet(TESTNET));
    expect(await practice.venue()).toBe("practice");
  });

  it("has its key registered by whoever opens the first round, and only once", async () => {
    const { signer } = await fundedAccount();
    const hub = await SessionHub.connect(practiceNet(TESTNET), signer);
    if (!(await hub.practiceKeyReady(status.enclaveKey!))) {
      expect(await hub.practiceKeyCost(status.registration!)).toBeGreaterThan(0n);
      const reg = await hub.registerPracticeKey(status.registration!);
      record("practice hub: register_practice_key (no attestation), sent by the first player of a fresh venue", reg.txHash, null);
    }
    expect(await hub.practiceKeyReady(status.enclaveKey!)).toBe(true);
    expect((await seq.status()).registered).toBe(true);
    expect(await hub.getEnclave(status.enclaveKey!)).toMatchObject({ attested: false, revoked: false });
  });

  it("sends a fee too big for a plain transaction inside a fee bump, and gets back what was not used", async () => {
    const { kp, signer } = await fundedAccount();
    const hub = await SessionHub.connect(practiceNet(TESTNET), signer);
    // renewing the key costs little; 500 XLM of room makes the offer too big at any storage price
    const { txHash } = await hub.registerPracticeKey(status.registration!, { margin: 5_000_000_000n });
    await caughtUp();
    const t = (await (await fetch(`https://horizon-testnet.stellar.org/transactions/${txHash}`)).json()) as Record<string, any>;
    expect(t).toMatchObject({ successful: true, fee_account: kp.publicKey(), inner_transaction: { max_fee: "0" }, fee_bump_transaction: { hash: txHash } });
    expect(BigInt(t.max_fee)).toBeGreaterThan(2n ** 32n);
    expect(BigInt(t.fee_charged)).toBeLessThan(5_000_000_000n);
    expect(await feesPaid(kp.publicKey())).toBe(BigInt(t.fee_charged));
    record("practice hub: register_practice_key again, inside a fee bump", txHash, { offered: t.max_fee, charged: t.fee_charged });
  });

  it("waits for an account that Stellar's RPC does not know yet", async () => {
    const kp = Keypair.random();
    const hub = await SessionHub.connect(practiceNet(TESTNET), keypairSigner(kp, TESTNET.passphrase));
    const [venue] = await Promise.all([hub.venue(), sleep(1500).then(() => friendbot(TESTNET, kp.publicKey()))]);
    expect(venue).toBe("practice");
  });

  it("sends nothing when the wallet cannot pay the fee", async () => {
    const { kp, signer } = await fundedAccount();
    const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
    const all = new TransactionBuilder(await horizon.loadAccount(kp.publicKey()), { fee: "100", networkPassphrase: TESTNET.passphrase })
      .addOperation(Operation.payment({ destination: TESTNET.readAccount, asset: Asset.native(), amount: "9998.9999" }))
      .setTimeout(60)
      .build();
    all.sign(kp);
    await horizon.submitTransaction(all);
    const before = (await horizon.loadAccount(kp.publicKey())).sequence;
    const hub = await SessionHub.connect(practiceNet(TESTNET), signer);
    await expect(hub.registerPracticeKey(status.registration!, { margin: 5_000_000_000n })).rejects.toMatchObject({ code: "FeeTooHigh", message: expect.stringMatching(/this wallet can spend 0\. Nothing was sent\.$/) });
    expect((await horizon.loadAccount(kp.publicKey())).sequence).toBe(before);
  });

  it("is unknown to the attested contract", async () => {
    const attested = await SessionHub.connect(TESTNET);
    expect(await attested.venue()).toBe("attested");
    expect(await attested.getEnclave(status.enclaveKey!)).toBeNull();
  });

  it("matches sealed orders against the house and settles in USDC", async () => {
    const { kp, signer } = await fundedAccount();
    const me = kp.publicKey();
    await buyTestUsdc(TESTNET, kp, "100");
    const before = Number((await balances(me)).usdc);
    const hub = await SessionHub.connect(practiceNet(TESTNET), signer);
    const who = { address: me, sign: (msg: string) => Buffer.from(kp.sign(Buffer.from(msg))).toString("hex") };
    await expect(seq.createMarket([me, status.house!], STAKE)).rejects.toMatchObject({ status: 401 });
    const m = await seq.createMarket([me, status.house!], STAKE, who);
    const terms = {
      enclave: m.enclaveKey, token: m.token, players: m.traders, stake: STAKE, beaconRound: BigInt(m.beaconRound),
      seedCommitment: m.seedCommitment, timeoutSecs: m.timeoutSecs, oracle: m.oracle,
    };
    // the network fee is known before anyone signs, and it sends nothing
    const sessions = await hub.sessionCount();
    expect(await hub.openCost(me, terms)).toBeGreaterThan(0n);
    expect(await hub.sessionCount()).toBe(sessions);
    const open = await hub.openSession(me, terms);
    const id = open.result;
    record(`practice hub: open_session ${id}: XLM-PERP, 100 USDC each, against the house (UNATTESTED practice venue)`, open.txHash, String(id));
    await seq.bindSession(m.marketId, id);
    const dep = await hub.deposit(id, me);
    record(`practice hub: deposit into session ${id}: 100 USDC margin`, dep.txHash, null);

    const box = inbox();
    const table = seq.connect(m.marketId, me, m.orderKey, who.sign, (x) => box.push(x));
    await box.until("trading", state((s) => s.phase === "trading"), 90);
    await box.until("a first batch", (x) => x.type === "batch" && x);

    // open: long 1,000 XLM, sealed; the operator view shows why this venue is not private
    const sent = table.order({ side: "long", kind: "market", size: 1000, leverage: 5 });
    expect(JSON.stringify(sent)).not.toContain("long");
    const mine = async () => (await seq.operatorView(m.marketId, who)).orders.find((o) => o.envelope.ct === sent.ct);
    await box.until("the venue's answer", (x) => x.type === "accepted");
    // a match may come between that answer and this question: then the order is over, and no longer listed
    const waiting = await mine();
    if (waiting) expect(waiting).toMatchObject({ remaining: 1000, terms: { side: "long", size: 1000 } });
    const filled = await box.until("the fill", account((a) => a.position === 1000));
    expect(filled.events.some((e) => e.type === "fill")).toBe(true);
    const stranger = Keypair.random();
    await expect(seq.operatorView(m.marketId, { address: stranger.publicKey(), sign: (msg) => Buffer.from(stranger.sign(Buffer.from(msg))).toString("hex") })).rejects.toMatchObject({ status: 403 });
    expect((await seq.myMarkets(who)).map((x) => x.marketId)).toEqual([m.marketId]);
    expect(await mine()).toBeUndefined(); // filled, so it waits no more

    // close, then both sides agree to settle
    table.order({ side: "short", kind: "market", size: 1000, leverage: 5 });
    await box.until("the close", account((a) => a.position === 0 && a.cost !== 0));
    table.settle();
    const done = await box.until("the signed settlement", state((s) => s.settlement !== null));
    table.close();
    const s = done.settlement!;
    const payouts = s.payouts.map(BigInt);
    expect(payouts.reduce((a, b) => a + b, 0n)).toBe(STAKE * 2n);
    const args = {
      id, payouts, stateRoot: s.stateRoot, nonce: BigInt(s.nonce), deadline: BigInt(s.deadline),
      mark: { price: BigInt(s.mark.price), timestamp: BigInt(s.mark.timestamp) }, signature: s.signature, pqSignature: s.pqSignature,
    };
    const settled = await hub.settle(args);
    record(`practice hub: settle session ${id}: hybrid-signed payouts ${s.payouts.map((p) => (Number(p) / 1e7).toFixed(2)).join(" / ")} USDC (UNATTESTED practice venue)`, settled.txHash, null);
    const paid = await hub.getSession(id);
    expect(paid.status).toBe("settled");
    // anyone finds the round's transactions again, by the contract's own events
    const { txs, old } = await roundTxs(TESTNET, TESTNET.practiceHub, paid);
    expect(old).toBe(false);
    expect(txs.map((t) => t.what)).toEqual(["opened", "deposit", "deposit", "settled"]);
    expect(txs[0].txHash).toBe(open.txHash);
    expect(txs.find((t) => t.player === me)?.txHash).toBe(dep.txHash);
    expect(txs[3].txHash).toBe(settled.txHash);
    expect(await beaconTx(TESTNET, m.beaconRound, roundTime(m.beaconRound))).toMatch(/^[0-9a-f]{64}$/);
    await caughtUp();
    const after = Number((await balances(me)).usdc);
    expect(after - before).toBeCloseTo(Number(payouts[0] - STAKE) / 1e7, 5);
    expect(payouts[0]).toBeLessThan(STAKE); // crossed the house's spread twice

    // paid once
    await expect(hub.settle(args)).rejects.toMatchObject({ code: "SessionNotOpen" });
  });

  it("counts a cash-out once, on however many lines it is said, and waits for the other trader's own", async () => {
    const trader = async () => {
      const { kp, signer } = await fundedAccount();
      await buyTestUsdc(TESTNET, kp, "100");
      return { address: kp.publicKey(), sign: (msg: string) => Buffer.from(kp.sign(Buffer.from(msg))).toString("hex"), signer, hub: await SessionHub.connect(practiceNet(TESTNET), signer) };
    };
    const [ann, bob] = await Promise.all([trader(), trader()]);
    const never = await seq.createMarket([bob.address, ann.address], STAKE, bob);
    // a session that is there, but somebody else's and long over, is refused at once
    let asked = Date.now();
    await Promise.all([
      expect(seq.bindSession(never.marketId, OVER)).rejects.toMatchObject({ status: 409 }),
      expect(ann.hub.deposit(OVER, ann.address)).rejects.toMatchObject({ code: "SessionNotOpen" }),
    ]);
    expect(Date.now() - asked).toBeLessThan(7_000);
    // Two nodes of the RPC can be a ledger apart: only a session that isn't there yet is asked for again, for some seconds.
    asked = Date.now();
    await Promise.all([
      expect(seq.bindSession(never.marketId, 1n)).rejects.toMatchObject({ status: 502 }),
      expect(ann.hub.deposit(1n, ann.address)).rejects.toMatchObject({ code: "UnknownSession" }),
    ]);
    expect(Date.now() - asked).toBeGreaterThan(8_000);
    const m = await seq.createMarket([ann.address, bob.address], STAKE, ann);
    const { result: id } = await ann.hub.openSession(ann.address, {
      enclave: m.enclaveKey, token: m.token, players: m.traders, stake: STAKE, beaconRound: BigInt(m.beaconRound),
      seedCommitment: m.seedCommitment, timeoutSecs: m.timeoutSecs, oracle: m.oracle,
    });
    await seq.bindSession(m.marketId, id);
    await Promise.all([ann.hub.deposit(id, ann.address), bob.hub.deposit(id, bob.address)]);

    const line = (who: typeof ann) => {
      const box = inbox();
      return { box, table: seq.connect(m.marketId, who.address, m.orderKey, who.sign, (x) => box.push(x)) };
    };
    const one = line(ann);
    expect(one.table.ready).toBe(false);
    one.table.settle(); // before the venue has let Ann in, nothing arrives
    await one.box.until("trading", state((x) => x.phase === "trading"), 90);
    expect(one.table.ready).toBe(true);
    expect((await seq.market(m.marketId)).settleVotes).toEqual([false, false]);

    one.table.settle();
    await one.box.until("the first cash-out", state((x) => x.settleVotes[0]!));
    // the answer is lost with the line, so it is said again on a new one, twice
    one.table.close();
    const two = line(ann);
    expect(await two.box.until("welcome", (x) => x.type === "welcome" && x.state.settleVotes)).toEqual([true, false]);
    two.table.settle();
    two.table.settle();
    two.box.clear();
    await two.box.until("a match after it", (x) => x.type === "batch" && x);
    expect(await seq.market(m.marketId)).toMatchObject({ phase: "trading", settleVotes: [true, false], settlement: null });

    const other = line(bob);
    await other.box.until("welcome", (x) => x.type === "welcome" && x);
    other.table.settle();
    const { settlement: s } = await two.box.until("the signed settlement", state((x) => x.settlement !== null));
    for (const t of [two.table, other.table]) t.close();
    expect(s!.payouts).toEqual([String(STAKE), String(STAKE)]);
    // no bot in this round to bring the public random number
    const beacon = await BeaconContract.connect(TESTNET, ann.signer);
    if (!(await beacon.getRound(s!.beaconRound))) await beacon.submit(s!.beaconRound);
    const settled = await ann.hub.settle({
      id, payouts: s!.payouts.map(BigInt), stateRoot: s!.stateRoot, nonce: BigInt(s!.nonce), deadline: BigInt(s!.deadline),
      mark: { price: BigInt(s!.mark.price), timestamp: BigInt(s!.mark.timestamp) }, signature: s!.signature, pqSignature: s!.pqSignature,
    });
    record(`practice hub: settle session ${id}: two traders, one of whom said the cash-out three times on two lines (UNATTESTED practice venue)`, settled.txHash, null);
    expect((await ann.hub.getSession(id)).status).toBe("settled");
  });
});
