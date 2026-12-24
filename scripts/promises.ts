/**
 * `pnpm promises`: tries what Lathra promises, on Stellar testnet, with wallets made here and thrown away. One line for each promise, with
 * its transaction where it has one, and exit code 1 if one is not kept. About four minutes: three parts at the same time.
 *
 * It plays on our public server, which is not attested, or on the one in LATHRA_SEQUENCER_URL. `pnpm verify` is the one that sends nothing.
 */
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { Keypair, hash } from "@stellar/stellar-sdk";
import {
  BeaconContract, PUBLIC_SERVER, SessionHub, TESTNET, balances, bytesToHex, connect, friendbot, fromStroops, futureRound, hexToBytes, hybridKeygen, keypairSigner, roundTime,
  settleArgs, signHybrid, toStroops, txUrl, type Lathra, type LiveSession, type Result, type SequencerAttestation,
} from "../packages/sdk/src/index.js";

const server = (process.env.LATHRA_SEQUENCER_URL ?? PUBLIC_SERVER).replace(/\/$/, "");
const start = Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let broken = 0;
/** Tries one promise and prints what came of it. `keeps` throws when it isn't kept. */
async function promise(words: string, keeps: () => Promise<{ saw: string; tx?: string }>) {
  const line = (ok: boolean, saw: string) => console.log(`  ${ok ? "ok  " : "FAIL"} ${String(Math.round((Date.now() - start) / 1000)).padStart(4)} s  ${words}: ${saw}`);
  try {
    const { saw, tx } = await keeps();
    line(true, tx ? `${saw}  ${txUrl(TESTNET, tx)}` : saw);
  } catch (e) {
    broken++;
    line(false, (e as Error).message.split("\n")[0]);
  }
}
function must(holds: unknown, otherwise: string): asserts holds {
  if (!holds) throw new Error(otherwise);
}
/** `work` has to be refused with this code. */
const refused = (work: Promise<unknown>, code: string, otherwise: string) => work.then(() => { throw new Error(otherwise); }, (e: { code?: string }) => { if (e.code !== code) throw e; });

// Every byte between the wallets here and the server, as somebody sees it who ends TLS in front of the server. Two of the wallets are lied to or cut off.
const wire: string[] = [];
/** what the server says to one player about one session, instead of the truth */
let lie: { id: string; to: string; says: object } | null = null;
const cut = new Set<string>();
const lines: WebSocket[] = [];
/** From now on this session's players cannot reach the server any more. */
function cutOff(id: string) {
  cut.add(id);
  for (const l of lines) if (l.url.includes(id)) l.close();
}
const { fetch: plain, WebSocket: Plain } = globalThis;
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith(server)) return plain(url, init);
  const id = /[0-9a-f]{16}/.exec(String(url).slice(server.length))?.[0] ?? "";
  if (cut.has(id)) throw new TypeError("no way to the server");
  const r = await plain(url, init), text = await r.text();
  wire.push(String(init?.body ?? ""), text);
  const asks = (init?.headers as Record<string, string> | undefined)?.["x-lathra-trader"];
  return new Response(lie?.id === id && (!asks || asks === lie.to) ? JSON.stringify({ ...JSON.parse(text), ...lie.says }) : text, r);
};
globalThis.WebSocket = class extends Plain {
  constructor(url: string | URL) {
    super([...cut].some((id) => String(url).includes(id)) ? "ws://127.0.0.1:9" : url); // nobody listens there
    lines.push(this);
    this.addEventListener("message", (e) => wire.push(String(e.data)));
  }
  override send(data: string) {
    wire.push(data);
    super.send(data);
  }
};

const player = () => connect(Keypair.random(), { server });
/** A number nobody could know before, with seven places. */
const secret = (from: number) => `${from}.${randomInt(100_000, 1_000_000)}${randomInt(1, 10)}`;

/** A sealed auction: one sells, three bid, and a stranger who is none of them. */
async function auction() {
  const BIDS = [secret(7), secret(11), secret(3)];
  const [seller, ...bidders] = await Promise.all(Array.from({ length: 4 }, player));
  const all = [seller, ...bidders];
  const sessions: LiveSession[] = [await seller.open("auction", { players: [seller.address, "free", "free", "free"], stake: 20, seconds: 180, params: { item: "A lantern" } })];
  const { id, number } = sessions[0];
  for (const b of bidders) sessions.push(await b.open(id, { stake: 20 }));
  const stranger = await player();
  await promise("Only who opens a session can start its clock", async () => {
    await stranger.ask("POST", `/apps/auction/sessions/${id}/terms`, {}).then(() => { throw new Error("a stranger did"); }, (e: { status?: number }) => must(e.status === 403, `the server said ${e.status}`));
    return { saw: "a stranger was refused" };
  });
  const told = sessions.map((s) => {
    const said: string[] = [];
    s.on("message", (m) => said.push(JSON.stringify(m)));
    return said;
  });
  const signed = new Promise<Result>((ok) => sessions[0].on("result", ok));
  await Promise.all(sessions.map((s) => s.deposit()));
  await Promise.all(BIDS.map((bid, i) => sessions[i + 1].send({ bid })));
  const result = await signed;

  await promise("Nobody on the way reads a bid, or how long it is", async () => {
    const pieces = wire.filter((x) => /^[0-9a-f]{100,}$/.test(x));
    must(pieces.length > 20 && pieces.every((x) => x.length === pieces[0].length), "the sizes differ");
    must(!wire.some((x) => BIDS.some((b) => x.includes(b) || x.includes(Buffer.from(b).toString("hex")))), "a bid was in the clear");
    return { saw: `${pieces.length} sealed pieces both ways, all of ${pieces[0].length / 2} bytes` };
  });
  await promise("No other player is told your bid", async () => {
    for (const [i, bid] of BIDS.entries()) told.forEach((said, seat) => must(i === 0 || seat === i + 1 || !said.some((m) => m.includes(bid)), `seat ${seat} was told seat ${i + 1}'s bid`));
    return { saw: "each bidder heard their own; everybody heard the price, not whose bid it was" };
  });
  await promise("The highest bid wins and pays the second highest", async () => {
    must(result.payouts.join() === [toStroops("20") + toStroops(BIDS[0]), toStroops("20"), toStroops("20") - toStroops(BIDS[0]), toStroops("20")].map(fromStroops).join(), `it pays ${result.payouts}`);
    return { saw: `${BIDS[1]} won and pays ${BIDS[0]}` };
  });
  const { hub, beacon } = stranger;
  await friendbot(TESTNET, stranger.address);
  if (!(await beacon.getRound(result.drandRound))) await beacon.submit(result.drandRound);
  await promise("Nobody chose the luck", async () => {
    const [s, r] = [await hub.getSession(number), await beacon.getRound(result.drandRound)];
    must(s.seedCommitment === bytesToHex(hash(Buffer.from(result.seed, "hex"))), "the secret is not the one whose hash was on Stellar");
    must(Number(s.beaconRound) === result.drandRound && s.openedAt < roundTime(result.drandRound), "drand's number was out before the session opened");
    must(r?.randomness === result.drand && result.randomness === bytesToHex(hash(Buffer.from(result.seed + result.drand, "hex"))), "it was not made from the secret and drand's number");
    return { saw: `the secret's hash was on Stellar ${Math.round(roundTime(result.drandRound) - s.openedAt)} s before drand's number existed` };
  });
  const args = settleArgs(result);
  await promise("The contract refuses 0.0000001 XLM too much", async () => {
    const no = await hub.refusedSettle({ ...args, payouts: args.payouts.map((p, i) => (i ? p : p + 1n)) }, stranger.enclave);
    must(no.code === "BadPayouts", `it said ${no.code}`);
    return { saw: "BadPayouts", tx: no.txHash };
  });
  await promise("The contract refuses a result without the post-quantum signature", async () => {
    const no = await hub.refusedSettle({ ...args, pqSignature: undefined }, stranger.enclave);
    must(no.code === "PqSignatureMissing", `it said ${no.code}`);
    return { saw: "PqSignatureMissing", tx: no.txHash };
  });
  await promise("Everybody is paid with the laptop closed", async () => {
    for (const s of sessions) s.close();
    const was = await Promise.all(all.map((p) => balances(p.address)));
    const { txHash } = await hub.settle(args);
    const is = await Promise.all(all.map((p) => balances(p.address)));
    is.forEach((b, i) => must(toStroops(b.xlm) - toStroops(was[i].xlm) === args.payouts[i], `seat ${i} got ${fromStroops(toStroops(b.xlm) - toStroops(was[i].xlm))}`));
    return { saw: `a stranger handed the result in, ${result.payouts.join(" / ")} XLM`, tx: txHash };
  });
  await promise("A result pays once", async () => {
    await refused(hub.settle(args), "SessionNotOpen", "it paid twice");
    return { saw: "the second time: SessionNotOpen" };
  });
}

/** Two friends and rock paper scissors: one of them is lied to, then the server is gone for both. */
async function trouble() {
  const [ann, bob] = await Promise.all([player(), player()]);
  await promise("A server that isn't attested says so", async () => {
    must(ann.attested || ann.warning, "it says nothing");
    return { saw: ann.attested ? "this one is attested" : ann.warning! };
  });
  const a = await ann.open("rps", { players: [ann.address, "free"], stake: 100, seconds: 30 });
  lie = { id: a.id, to: bob.address, says: { stake: "10" } };
  const fooled = await bob.open(a.id);
  const opened = a.deposit();
  await promise("You pay only what you agreed to", async () => {
    await refused(fooled.deposit(), "NotAgreed", "it paid what the lying server said");
    await opened;
    must(!(await ann.hub.getSession(a.number)).deposited[1], "the stake went in");
    return { saw: "a server said 10 XLM, Stellar 100: nothing was paid" };
  });
  fooled.close();
  lie = null;
  const b = await bob.open(a.id, { stake: 100 });
  await Promise.all([opened, b.deposit()]);
  await promise("The stakes come back without the server", async () => {
    cutOff(a.id);
    const ends = await Promise.all([a.settle(), b.settle()]);
    must(ends.every((x) => x.refunded && x.you === "100"), `it ended with ${ends.map((x) => x.you)}`);
    return { saw: "both players' settle() ended with 100 XLM each, by Stellar alone", tx: ends[0].txHash };
  });
}

/** The contract that takes only secure machines. None runs now, but the proof the one of December 23 left behind can still be checked. */
async function machine() {
  const own = async () => {
    const kp = Keypair.random();
    await friendbot(TESTNET, kp.publicKey());
    return { me: kp.publicKey(), signer: keypairSigner(kp, TESTNET.passphrase) };
  };
  const [ann, bob] = await Promise.all([own(), own()]);
  const [hub, hers, beacon] = await Promise.all([SessionHub.connect(TESTNET, ann.signer), SessionHub.connect(TESTNET, bob.signer), BeaconContract.connect(TESTNET, ann.signer)]);
  await promise("The contract checks Intel's proof of a machine itself", async () => {
    const quote = hexToBytes((JSON.parse(readFileSync(new URL("../docs/proof/2026-12-23/attestation.json", import.meta.url), "utf8")) as SequencerAttestation).quote);
    const { measurement } = await hub.checkAttestation(quote);
    quote[600] ^= 1;
    await hub.checkAttestation(quote).then(() => { throw new Error("it took one with a changed bit"); }, (e: { code?: string }) => must(e.code, String(e)));
    return { saw: `it takes the one of December 23 (program ${measurement.slice(0, 8)}…, since deleted), and refuses it with one bit changed` };
  });
  await promise("Without such a proof nobody can sign a payout there", async () => {
    const { keys, edSecret, pqSecret } = hybridKeygen();
    const enclave = bytesToHex(keys.edPublic), round = futureRound(24), stake = 10_000_000n;
    const { result: id } = await hub.openSession(ann.me, { enclave, token: TESTNET.nativeToken, players: [ann.me, bob.me], stake, beaconRound: round, seedCommitment: "00".repeat(32), timeoutSecs: 120 });
    await Promise.all([hub.deposit(id, ann.me), hers.deposit(id, bob.me)]);
    await sleep(roundTime(Number(round)) * 1000 - Date.now() + 4000);
    await beacon.submit(Number(round));
    // everything is right about this result, both signatures too
    const result = { id, payouts: [2n * stake, 0n], stateRoot: "00".repeat(32), nonce: 1n, deadline: BigInt(Math.floor(Date.now() / 1000) + 60) };
    const { ed, pq } = signHybrid(hexToBytes(await hub.settleDigest(result)), edSecret, pqSecret);
    const no = await hub.refusedSettle({ ...result, signature: bytesToHex(ed), pqSignature: bytesToHex(pq) }, enclave);
    must(no.code === "UnknownEnclave", `it said ${no.code}`);
    return { saw: "UnknownEnclave", tx: no.txHash };
  });
}

console.log(`Lathra's promises, on Stellar testnet, with ${server}\n`);
const parts: [string, () => Promise<void>][] = [["the auction", auction], ["the trouble", trouble], ["the secure machine", machine]];
await Promise.all(parts.map(([name, part]) => part().catch((e: Error) => (broken++, console.log(`  FAIL ${name} did not get to its end: ${e.message.split("\n")[0]}`)))));
console.log(broken ? `\n${broken} not kept.` : `\nAll kept, in ${Math.round((Date.now() - start) / 1000)} seconds.`);
process.exit(broken ? 1 : 0);
