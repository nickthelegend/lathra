/**
 * Plays one round of private perps against our own bot and writes down what the server says while it calculates on encrypted accounts,
 * for everybody who comes while the only place is taken. Nothing is made up and nobody else is in it: a new testnet account, real test
 * USDC, the same gate and the same sealed line as any player, and the payout on Stellar. A round of a stranger is never written down.
 */
import { Buffer } from "node:buffer";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import {
  BeaconContract, SequencerClient, SessionHub, TESTNET, balances, buyTestUsdc, friendbot, keypairSigner, practiceNet, roundTime,
  type LathraNetwork, type MarketState, type PerpOrder, type ServerMsg, type WatchMsg,
} from "../../../packages/sdk/src/index.js";
import type { Recording } from "./recording.js";

/** 100 USDC, as on the page. */
const STAKE = 1_000_000_000n;
const ORDER: PerpOrder = { side: "long", kind: "market", size: 2000, leverage: 5 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RecordOptions {
  /** the gate, like any player's page */
  url: string;
  net?: LathraNetwork;
  commit?: string;
  say: (line: string) => void;
  signal: AbortSignal;
}

/** One round from an empty wallet to the payout. Throws if anything in it goes wrong. */
export async function record({ url, net = TESTNET, commit, say, signal }: RecordOptions): Promise<Recording> {
  const kp = Keypair.random(), me = kp.publicKey(), signer = keypairSigner(kp, net.passphrase);
  const sign = (m: string) => Buffer.from(kp.sign(Buffer.from(m))).toString("hex");
  const seq = new SequencerClient(url), on = practiceNet(net);
  const tx = (what: string, hash: string) => (say(`recording: ${what} ${hash}`), hash);

  await friendbot(net, me);
  if (net.usdcToken !== net.nativeToken) {
    tx("XLM swapped for test USDC", (await buyTestUsdc(net, kp, "1000")).txHash);
    if (!(Number((await balances(me, net.horizon)).usdc ?? 0) * 1e7 >= Number(STAKE))) throw new Error("the swap gave less than 100 test USDC");
  }
  const status = await seq.status();
  if (!status.ready || !status.house || !status.accounts?.window) throw new Error(status.reason ?? "there is no bot, or nothing to watch");
  const hub = await SessionHub.connect(on, signer);
  if (status.registration && !(await hub.practiceKeyReady(status.enclaveKey!))) tx("the server's key", (await hub.registerPracticeKey(status.registration)).txHash);
  const m = await seq.createMarket([me, status.house], STAKE, { address: me, sign });
  const { result: id, txHash } = await hub.openSession(me, {
    enclave: m.enclaveKey, token: m.token, players: m.traders, stake: STAKE, beaconRound: BigInt(m.beaconRound), seedCommitment: m.seedCommitment, timeoutSecs: m.timeoutSecs, oracle: m.oracle,
  });
  const opened = tx(`session ${id}`, txHash);
  await seq.bindSession(m.marketId, id);
  const deposit = tx("our 100 USDC", (await hub.deposit(id, me)).txHash);

  // from here on the server's clock counts, and this is the same computer
  let state: MarketState | null = null, broken = "", played = 0;
  let news: WatchMsg[] = [];
  let accounts: Recording["accounts"] = [];
  const line = seq.connect(m.marketId, me, status.orderKey!, sign, (x: ServerMsg) => {
    if (x.type === "welcome") line.watch();
    if ("state" in x) state = x.state;
    if (x.type === "watch") news.push(...x.news);
    if (x.type === "account") {
      accounts.push({ at: Date.now(), position: x.position, cost: x.cost, cash: x.cash });
      if (x.events.some((e) => e.type === "expired" || e.type === "rejected") && !x.position) broken = "the order found nobody";
    }
    if (x.type === "error") broken = x.message;
  });
  /** a line that breaks or a round that takes too long is no recording */
  const until = async <T>(what: string, ok: () => T | null | undefined | false, secs: number): Promise<T> => {
    for (const end = Date.now() + secs * 1000; Date.now() < end; await sleep(200)) {
      if (signal.aborted) throw new Error("the server is stopping");
      if (broken) throw new Error(`${what}: ${broken}`);
      const v = ok();
      if (v) return v;
    }
    throw new Error(`${what}: not within ${secs} s`);
  };
  try {
    await until("trading", () => state?.phase === "trading", 180);
    await sleep(3000); // the bot's first orders
    const about = (await seq.status()).accounts?.matchMs ?? null;
    played = Date.now();
    line.order(ORDER);
    say("recording: our order is on its way");
    await until("the match", () => accounts.some((a) => a.position !== 0), 600);
    await until("the match's signatures", () => news.some((n) => n.what === "end" && n.at > played), 60);
    await sleep(4000); // the page's visitor reads it too
    const left = Date.now();
    line.settle();
    const s = await until("the result", () => state?.settlement, 600);
    const signed = Date.now();
    line.close();
    const beacon = await BeaconContract.connect(on, signer);
    while (Date.now() / 1000 < roundTime(s.beaconRound) + 2) await sleep(500);
    if (!(await beacon.getRound(s.beaconRound))) tx("the random number", (await beacon.submit(s.beaconRound)).txHash);
    const payout = tx("paid", (await hub.settle({
      id, payouts: s.payouts.map(BigInt), stateRoot: s.stateRoot, nonce: BigInt(s.nonce), deadline: BigInt(s.deadline),
      mark: { price: BigInt(s.mark.price), timestamp: BigInt(s.mark.timestamp) }, signature: s.signature, pqSignature: s.pqSignature,
    })).txHash);
    const end = await hub.getSession(id);
    if (end.status !== "settled") throw new Error(`Stellar says the session is ${end.status}`);
    const at = (t: number) => Math.max(0, Math.round(t - played));
    // what was there before the order is there from the start: the empty account, sealed
    const [before, after] = [news.filter((n) => n.at < played), news.filter((n) => n.at >= played)];
    news = [...before.filter((n) => n.what === "account").slice(-2), ...after];
    accounts = [...accounts.filter((a) => a.at < played).slice(-1), ...accounts.filter((a) => a.at >= played)];
    return {
      playedAt: Math.floor(played / 1000), commit, sessionId: String(id), hub: on.sessionHub, tx: { opened, deposit, payout },
      stake: String(STAKE), payouts: end.payouts.map(String), order: ORDER, about,
      news: news.map((n) => ({ ...n, at: at(n.at) })), accounts: accounts.map((a) => ({ ...a, at: at(a.at) })),
      left: at(left), signed: at(signed), paid: at(Date.now()),
    };
  } finally {
    line.close();
  }
}

/** The one in this file. Null: there is none. */
export const recorded = (file: string): Promise<Recording | null> => readFile(file, "utf8").then((t) => JSON.parse(t) as Recording).catch(() => null);

/** After a new version is online: one round for everybody to watch. The one from before stays until this one is paid out. */
export async function keepRecorded(file: string, o: RecordOptions & { free: () => boolean }): Promise<void> {
  if ((await recorded(file))?.commit === o.commit) return;
  for (let i = 0; i < 6 && !o.signal.aborted; i++) {
    while (!o.free() && !o.signal.aborted) await sleep(10_000);
    if (o.signal.aborted) return;
    try {
      const r = await record(o);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(`${file}.new`, JSON.stringify(r));
      await rename(`${file}.new`, file);
      return o.say(`recording: done, ${r.news.length} pieces of news in ${Math.round(r.paid / 1000)} s`);
    } catch (e) {
      o.say(`recording: ${(e as Error).message}. ${i < 5 ? "Once more in 10 minutes" : "Given up"}`);
      await sleep(600_000);
    }
  }
}
