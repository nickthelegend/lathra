/**
 * `pnpm promises`: tries what Lathra promises, on Stellar testnet, with wallets made here and thrown away. One line for each promise, with
 * its transaction where Stellar has one, and exit code 1 if one is not kept. About four minutes: six parts at the same time.
 *
 * It plays on our public server, or on another: `pnpm promises --server http://localhost:8790`. `pnpm verify` is the one that sends nothing.
 * LATHRA_NET names a file with another Stellar network, for the rehearsal of a secure machine (deploy/phala/rehearsal).
 */
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Config, Keypair, hash } from "@stellar/stellar-sdk";
import {
  BeaconContract, SessionHub, TESTNET, Vrf, appAddress, balances, bytesToHex, connect, deploy, fetchRound, friendbot, fromStroops, futureRound, hexToBytes, hybridKeygen, keypairSigner, logRoot,
  roundTime, roundTxs, seedCommitment, settleArgs, signHybrid, toStroops, txUrl, usualServer, type Lathra, type LathraNetwork, type LiveSession, type Proven, type Result, type SequencerAttestation, type SequencerStatus, type Tx,
} from "../packages/sdk/src/index.js";
import { SealedLine } from "../packages/sdk/src/line.js";

const { values } = parseArgs({ options: { server: { type: "string" } }, allowPositionals: true });
const server = (values.server ?? usualServer()).replace(/\/$/, "");
const net: LathraNetwork = process.env.LATHRA_NET ? JSON.parse(readFileSync(process.env.LATHRA_NET, "utf8")) : TESTNET;
if (net !== TESTNET) Config.setAllowHttp(true); // the rehearsal's network is on this computer
const file = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url));
const start = Date.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let broken = 0;
/** Tries one promise and prints what came of it. `keeps` throws when it isn't kept. */
async function promise(words: string, keeps: () => Promise<{ saw: string; tx?: string }>) {
  const line = (ok: boolean, saw: string) => console.log(`  ${ok ? "ok  " : "FAIL"} ${String(Math.round((Date.now() - start) / 1000)).padStart(4)} s  ${words}: ${saw}`);
  try {
    const { saw, tx } = await keeps();
    line(true, tx ? `${saw}  ${txUrl(net, tx)}` : saw);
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

// Every byte between the wallets here and the server, as somebody sees it who ends TLS in front of the server.
const wire: string[] = [];
/** Sessions the server lies about, in its answers and on the sealed line: what becomes of its words. */
const lies = new Map<string, (truth: string) => string>();
const heard = (truth: string) => [...lies].find(([id]) => truth.includes(`"id":"${id}"`))?.[1](truth) ?? truth;
/** The app a lie names, and the real one, so that the line to the false one is answered, too. */
let detour: [string, string] = ["", ""];
const { read } = SealedLine.prototype;
SealedLine.prototype.read = function (text) {
  return JSON.parse(heard(JSON.stringify(read.call(this, text))));
};
/** Sessions whose players cannot reach the server any more. */
const cut = new Set<string>();
const lines: WebSocket[] = [];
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
  if (typeof init?.body === "string") wire.push(init.body);
  wire.push(text);
  return new Response(heard(text), r);
};
globalThis.WebSocket = class extends Plain {
  constructor(url: string | URL) {
    super([...cut].some((id) => String(url).includes(id)) ? "ws://127.0.0.1:9" : String(url).replace(...detour)); // nobody listens there
    lines.push(this);
    this.addEventListener("message", (e) => wire.push(String(e.data)));
  }
  override send(data: string) {
    wire.push(data);
    super.send(data);
  }
};

const player = () => connect(Keypair.random(), { server, net });
const openedBy = (txs: Tx[]) => txs.find((t) => t.what === "opened")?.txHash;
/** Two players at a session: the first has opened it and paid, the second has a seat. */
async function table(app: string, stake: number, seconds?: number) {
  const [ann, bob] = await Promise.all([player(), player()]);
  const a = await ann.open(app, { players: [ann.address, "free"], stake, seconds });
  (await bob.open(a.id)).close();
  const { txs } = await a.deposit();
  while (!a.state.players[0].paid) await sleep(500);
  return { ann, bob, a, opened: openedBy(txs) };
}
/** The server lies to the second one, whose SDK then looks at Stellar and does not pay. */
async function fooled(bob: Lathra, a: LiveSession, lie: (truth: string) => string) {
  lies.set(a.id, lie);
  const b = await bob.open(a.id);
  const why = await b.deposit().then(() => "it paid", (e: Error) => e.message).finally(() => (b.close(), lies.delete(a.id)));
  must(why.includes("on Stellar") && why.includes("nothing was paid"), why);
  must(!(await bob.hub.getSession(a.number)).deposited[1], "the stake went in");
}
/** drand's number has to be on Stellar before a result is. Another part of this, or anybody, may post the same one in the same moment. */
const post = async (beacon: BeaconContract, round: number) => {
  if (!(await beacon.getRound(round))) await beacon.submit(round).catch(async (e) => { if (!(await beacon.getRound(round))) throw e; });
};
/** A number nobody could know before, with seven places. */
const secret = (from: number) => `${from}.${randomInt(100_000, 1_000_000)}${randomInt(1, 10)}`;

/** A sealed auction: one sells, three bid, and a stranger who is none of them. */
async function auction() {
  const BIDS = [secret(7), secret(11), secret(3)];
  const [seller, ...bidders] = await Promise.all(Array.from({ length: 4 }, player));
  const all = [seller, ...bidders];
  const sessions: LiveSession[] = [await seller.open("auction", { players: [seller.address, "free", "free", "free"], stake: 20, seconds: 180, proven: false, params: { item: "A lantern" } })];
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
  const [{ txs }] = await Promise.all(sessions.map((s) => s.deposit()));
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
  // our practice server hands this result in by itself, half a minute after it was signed
  const have = () => Promise.all(all.map((p) => balances(p.address, net.horizon)));
  const was = await have();
  const { hub, beacon } = stranger;
  await friendbot(net, stranger.address);
  await post(beacon, result.drandRound);
  await promise("Nobody chose the luck", async () => {
    const [s, r] = [await hub.getSession(number), await beacon.getRound(result.drandRound)];
    must(s.seedCommitment === bytesToHex(hash(Buffer.from(result.seed, "hex"))), "the secret is not the one whose hash was on Stellar");
    must(Number(s.beaconRound) === result.drandRound && s.openedAt < roundTime(result.drandRound), "drand's number was out before the session opened");
    must(r?.randomness === result.drand && result.randomness === bytesToHex(hash(Buffer.from(result.seed + result.drand, "hex"))), "it was not made from the secret and drand's number");
    return { saw: `the secret's hash was on Stellar ${Math.round(roundTime(result.drandRound) - s.openedAt)} s before drand's number existed`, tx: openedBy(txs) };
  });
  await promise("Everybody is paid with the laptop closed", async () => {
    for (const s of sessions) s.close();
    const open = async () => (await hub.getSession(number)).status === "open";
    if (net === TESTNET) for (let i = 0; i < 30 && (await open()); i++) await sleep(2000);
    let who = "the server";
    if (await open()) { // one that pays nobody by itself: anybody else can
      await hub.settle(settleArgs(result));
      who = "a stranger";
    }
    const now = await hub.getSession(number);
    must(now.status === "settled", `the session is ${now.status}`);
    let got: bigint[] = [];
    for (let i = 0; i < 20 && String(got) !== String(result.payouts.map(toStroops)); i++) { // Horizon can be a ledger behind
      if (i) await sleep(1000);
      got = (await have()).map((b, j) => toStroops(b.xlm) - toStroops(was[j].xlm));
    }
    must(String(got) === String(result.payouts.map(toStroops)), `the seats got ${got.map((x) => fromStroops(x)).join(" / ")} XLM`);
    return { saw: `with every page closed ${who} handed the result in, ${result.payouts.join(" / ")} XLM`, tx: (await roundTxs(net, hub.h.contractId, { id: number, openedAt: now.openedAt })).txs.find((t) => t.what === "settled")?.txHash };
  });
}

/** An auction whose end is proven: the contract pays the winner that the proof shows, and nobody else. */
async function provenAuction() {
  if (!net.provenAuction) return; // the rehearsal's network has none
  const BIDS = [secret(4), secret(6)];
  const [seller, one, two] = await Promise.all([player(), player(), player()]);
  const a = await seller.open("auction", { players: [seller.address, "free", "free"], stake: 10, seconds: 180, params: { item: "A bell" } });
  const all = [a, await one.open(a.id, { stake: 10 }), await two.open(a.id, { stake: 10 })];
  const proof = new Promise<Proven>((ok) => a.on("proof", ok));
  await Promise.all(all.map((s, i) => s.deposit(i ? { bid: BIDS[i - 1] } : {})));
  const told = await proof;
  const end = { winner: 2, price: toStroops(BIDS[0]), proof: told.proof! };
  await promise("In an auction with a proof, the contract refuses a wrong winner", async () => {
    const no = await seller.auction!.refusedSettle(a.number, { ...end, winner: 1 });
    must(no.code === "ProofRefused", `it said ${no.code}`);
    await refused(seller.auction!.check(a.number, { ...end, price: end.price + 1n }), "ProofRefused", "it took a price that is 0.0000001 XLM too high");
    return { saw: "ProofRefused, and for a price that is 0.0000001 XLM too high as well", tx: no.txHash };
  });
  await promise("And pays the one that the proof shows", async () => {
    const [{ txHash, payouts, refunded }] = await Promise.all(all.map((s) => s.settle()));
    must(!refunded && payouts.join() === [toStroops("10") + end.price, toStroops("10"), toStroops("10") - end.price].map(fromStroops).join(), `it paid ${payouts}`);
    await seller.auction!.check(a.number, end);
    return { saw: `${BIDS[1]} won and paid ${BIDS[0]}`, tx: txHash };
  });
}

/** Two friends: one of them is lied to, then the server is gone for both. With a handed-in app, whose results our server never hands in. */
async function trouble() {
  const { ann, bob, a, opened } = await table(await deploy(new Uint8Array(file("apps/web/public/hands.wasm")), { name: "hands", server }), 100, 45);
  await promise("A server that isn't attested says so", async () => {
    must(ann.attested || ann.warning, "it says nothing");
    return { saw: ann.attested ? "this one is attested" : ann.warning! };
  });
  await promise("You pay only what you agreed to", async () => {
    await fooled(bob, a, (truth) => truth.replaceAll('"stake":"100"', '"stake":"10"'));
    return { saw: "a server said 10 XLM, Stellar 100: nothing was paid", tx: opened };
  });
  const b = await bob.open(a.id, { stake: 100 });
  await b.deposit();
  await promise("The stakes come back without the server", async () => {
    cutOff(a.id);
    const ends = await Promise.all([a.settle(), b.settle()]);
    must(ends.every((x) => x.refunded && x.you === "100"), `it ended with ${ends.map((x) => x.you)}`);
    return { saw: "both players' settle() ended with 100 XLM each, by Stellar alone", tx: ends[0].txHash };
  });
}

/** The guide's app (docs/BUILD.md), handed in as one file. Somebody lies about its code, then it is played. */
async function ownApp() {
  const wasm = new Uint8Array(file("apps/web/public/hands.wasm"));
  const code = bytesToHex(hash(Buffer.from(wasm)));
  await promise("You hand in an app, and it is live under the hash of its code", async () => {
    const at = await deploy(wasm, { name: "hands", server });
    must(at === `hands@${code}`, `it is at ${at}`);
    return { saw: at };
  });
  const app = `hands@${code}`, other = appAddress("hands", wasm.slice(1));
  const { ann, bob, a, opened } = await table(app, 10);
  await promise("You pay into no other app than the one you were shown", async () => {
    detour = [other, app];
    await fooled(bob, a, (truth) => {
      const seed = /"seedHash":"([0-9a-f]{64})"/.exec(truth)?.[1];
      return (seed ? truth.replaceAll(seedCommitment(app, seed), seedCommitment(other, seed)) : truth).replaceAll(app, other);
    });
    return { saw: `a server said ${other.slice(0, 13)}…, Stellar had the hash of ${app.slice(0, 13)}…: nothing was paid`, tx: opened };
  });
  const b = await bob.open(a.id);
  await b.deposit();
  let paid: string | undefined;
  const signed = new Promise<Result>((ok) => a.on("result", ok));
  await a.send({ hand: "rock" });
  await b.send({ hand: "paper" });
  // nobody hands this one in by itself, so there is time to try what the contract refuses
  const args = settleArgs(await signed);
  await post(ann.beacon, (await signed).drandRound);
  await promise("The contract refuses 0.0000001 XLM too much", async () => {
    const no = await ann.hub.refusedSettle({ ...args, payouts: args.payouts.map((p, i) => (i ? p + 1n : p)) }, ann.enclave);
    must(no.code === "BadPayouts", `it said ${no.code}`);
    return { saw: "BadPayouts", tx: no.txHash };
  });
  await promise("The contract refuses a result without the post-quantum signature", async () => {
    const no = await ann.hub.refusedSettle({ ...args, pqSignature: undefined }, ann.enclave);
    must(no.code === "PqSignatureMissing", `it said ${no.code}`);
    return { saw: "PqSignatureMissing", tx: no.txHash };
  });
  await promise("It is played and paid like ours", async () => {
    const [end] = await Promise.all([a.settle(), b.settle()]);
    must(end.payouts.join() === "0,20" && end.result, `it paid ${end.payouts}${end.refunded ? ", a refund" : ""}`);
    must((await ann.hub.getSession(a.number)).stateRoot === logRoot(a.number, end.result.log, app), "the result on Stellar was not made with this app's code");
    paid = end.txHash;
    return { saw: "paper beat rock, 0 / 20 XLM, and the hash of its code is in the result", tx: paid };
  });
  await promise("A result pays once", async () => {
    must((await ann.hub.getSession(a.number)).status === "settled", "it was not paid a first time");
    await refused(ann.hub.settle(args), "SessionNotOpen", "it paid twice");
    return { saw: "the second time: SessionNotOpen" };
  });
  if (!named) return console.log("  --           no secure machine is running, so there is none to check");
  await promise("The secure machine passes the check on your own computer", async () => {
    must(ann.machine && bob.machine, "the server names one that did not pass, so the players stayed on the public server");
    must(ann.attested || net !== TESTNET, "it is not attested");
    must((await ann.hub.getSession(a.number)).enclave === ann.machine.sessionKey, "another key signed for the app");
    return { saw: `the proof it shows is the one Stellar checked, ${ann.machine.quoteHash.slice(0, 8)}…, and its key signed the app's payout`, tx: paid };
  });
}

/** The contract that takes only secure machines. The proof that the one of December 23 left behind can still be checked. */
async function proof() {
  const own = async () => {
    const kp = Keypair.random();
    await friendbot(net, kp.publicKey());
    return { me: kp.publicKey(), signer: keypairSigner(kp, net.passphrase) };
  };
  const [ann, bob] = await Promise.all([own(), own()]);
  const [hub, hers, beacon] = await Promise.all([SessionHub.connect(net, ann.signer), SessionHub.connect(net, bob.signer), BeaconContract.connect(net, ann.signer)]);
  // the rehearsal's contract takes its own test key in Intel's place
  if (net === TESTNET) await promise("The contract checks Intel's proof of a machine itself", async () => {
    const quote = hexToBytes((JSON.parse(String(file("docs/proof/2026-12-23/attestation.json"))) as SequencerAttestation).quote);
    const { measurement } = await hub.checkAttestation(quote);
    quote[600] ^= 1;
    await hub.checkAttestation(quote).then(() => { throw new Error("it took one with a changed bit"); }, (e: { code?: string }) => must(e.code, String(e)));
    return { saw: `it takes the one of December 23 (program ${measurement.slice(0, 8)}…, since deleted), and refuses it with one bit changed` };
  });
  await promise("Without such a proof nobody can sign a payout there", async () => {
    const { keys, edSecret, pqSecret } = hybridKeygen();
    const enclave = bytesToHex(keys.edPublic), round = futureRound(24), stake = 10_000_000n;
    const { result: id } = await hub.openSession(ann.me, { enclave, token: net.nativeToken, players: [ann.me, bob.me], stake, beaconRound: round, seedCommitment: "00".repeat(32), timeoutSecs: 120 });
    await Promise.all([hub.deposit(id, ann.me), hers.deposit(id, bob.me)]);
    await sleep(roundTime(Number(round)) * 1000 - Date.now() + 4000);
    await post(beacon, Number(round));
    // everything is right about this result, both signatures too
    const result = { id, payouts: [2n * stake, 0n], stateRoot: "00".repeat(32), nonce: 1n, deadline: BigInt(Math.floor(Date.now() / 1000) + 60) };
    const { ed, pq } = signHybrid(hexToBytes(await hub.settleDigest(result)), edSecret, pqSecret);
    const no = await hub.refusedSettle({ ...result, signature: bytesToHex(ed), pqSignature: bytesToHex(pq) }, enclave);
    must(no.code === "UnknownEnclave", `it said ${no.code}`);
    return { saw: "UnknownEnclave", tx: no.txHash };
  });
}

/** A random number, made by this server and checked here; then what is false about it, for the live contract. */
async function dice() {
  if (!net.vrf) return; // the rehearsal's network has none
  await promise("A random number comes with a proof that Stellar checks", async () => {
    const { number, id, txs } = await (await player()).random({ min: 1, max: 100 });
    const vrf = await Vrf.connect(net);
    const { proof, round, value, drawnAt } = await vrf.checked(id);
    const { signature } = await fetchRound(round);
    must((await vrf.check(id, proof, round, signature)) === value && (await vrf.number(id, 1, 100)) === number, "the contract comes to another number");
    must(roundTime(round) > drawnAt, "drand's number was out before the draw");
    const bent = proof.slice(0, -1) + (parseInt(proof.at(-1)!, 16) ^ 1).toString(16);
    await vrf.check(id, bent, round, signature).then(() => { throw new Error("it took a proof with a changed bit"); }, (e: Error) => must(/Crypto/.test(e.message), e.message));
    await refused(vrf.check(id, proof, round - 1, signature), "InvalidRoundSignature", "it took another round of drand's");
    return { saw: `${number} of 1 to 100; a changed bit in the proof, or another drand round, is refused`, tx: txs.finish ?? undefined };
  });
}

const status = await plain(`${server}/status`).then((r) => r.json() as Promise<SequencerStatus>, () => null);
if (!status?.ready) {
  console.error(`${server} takes no sessions now: ${status?.reason ?? "it does not answer"}`);
  process.exit(1);
}
const named = !!status.machine;
console.log(`Lathra's promises, on Stellar ${net.name}, with ${server}\nLines without a link: Stellar has no transaction for them.\n`);
const parts: [string, () => Promise<void>][] = [["the auction", auction], ["the auction with a proof", provenAuction], ["the trouble", trouble], ["an app of your own", ownApp], ["the proof of a machine", proof], ["the random number", dice]];
await Promise.all(parts.map(([name, part]) => part().catch((e: Error) => (broken++, console.log(`  FAIL ${name} did not get to its end: ${e.message.split("\n")[0]}`)))));
console.log(broken ? `\n${broken} not kept.` : `\nAll kept, in ${Math.round((Date.now() - start) / 1000)} seconds.`);
process.exit(broken ? 1 : 0);
