/**
 * `pnpm verify`: what anybody can check without keys. Nothing is sent to Stellar.
 *
 *   1. the live contracts on testnet, and every transaction in the README's proof table and docs/PROOF.md. One that failed on purpose
 *      has to have failed for the reason the text gives
 *      With --live, only this
 *   2. the unit tests of the SDK, the bots and the server for AI agents
 *   3. the contract tests, for both builds of the SessionHub. These need Rust
 *   4. with --all: the tests of the engine with its three apps, of the auction's prover, and of the off-chain quote checker. These need Rust too
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { Address, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { BeaconContract, ContractHandle, TENDER_ERRORS, decryptBid, readTender, HUB_ERRORS, PROVEN_ERRORS, PriceFeed, ProvenAuction, SessionHub, TESTNET, Vrf, checkRandom, fetchRound, formatPrice, hexToBytes, practiceNet, reasonOf, toStroops, type LathraError } from "../packages/sdk/src/index.js";
import { REFUSED } from "./lib/refused.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const all = process.argv.includes("--all");
const parts = all ? 4 : 3;
const rust = spawnSync("cargo", ["--version"]).status === 0;
const RUST = "The Rust tests need Rust: https://rustup.rs. Install it, open a new terminal and run this again.";
let failed = 0;

const title = (n: number, s: string) => console.log(`\n${n}/${parts}  ${s}`);
const good = (s: string) => console.log(`  ok    ${s}`);
function bad(s: string) {
  failed++;
  console.log(`  FAIL  ${s}`);
}
async function check(what: string, see: () => Promise<string>) {
  try {
    good(`${what}: ${await see()}`);
  } catch (e) {
    bad(`${what}: ${(e as Error).message.split("\n")[0]}`);
  }
}
function must(ok: boolean, why: string): asserts ok {
  if (!ok) throw new Error(why);
}

/** Runs a command and keeps its output to itself, but says every 15 seconds that it is still at it. */
function quietly(cmd: string, args: string[], cwd: string): Promise<{ ok: boolean; out: string; seconds: number }> {
  return new Promise((done) => {
    const start = Date.now();
    const seconds = () => Math.round((Date.now() - start) / 1000);
    let out = "";
    const c = spawn(cmd, args, { cwd: ROOT + cwd, env: { ...process.env, CARGO_TERM_COLOR: "never" } });
    const keep = (b: Buffer) => {
      out += b;
    };
    c.stdout.on("data", keep);
    c.stderr.on("data", keep);
    const beat = setInterval(() => {
      const packages = out.match(/^\s*Compiling /gm)?.length ?? 0;
      console.log(`        ${packages && !/^running \d/m.test(out) ? `compiling, ${packages} packages so far` : "running"}, ${seconds()} s`);
    }, 15_000);
    const end = (ok: boolean) => {
      clearInterval(beat);
      done({ ok, out: stripVTControlCharacters(out), seconds: seconds() });
    };
    c.on("error", (e) => {
      out += e.message;
      end(false);
    });
    c.on("close", (code) => end(code === 0));
  });
}
const tail = (out: string) => out.trim().split("\n").slice(-40).join("\n");
async function cargo(what: string, args: string[], cwd: string) {
  const r = await quietly("cargo", ["test", "--locked", ...args], cwd);
  const passed = [...r.out.matchAll(/^test result: ok\. (\d+) passed/gm)].reduce((n, m) => n + Number(m[1]), 0);
  if (r.ok && passed) good(`${what}: ${passed} tests passed (${r.seconds} s)`);
  else bad(`${what} (${r.seconds} s)\n${tail(r.out)}`);
}

console.log("Checks Lathra without keys. Nothing is sent to Stellar.");
if (!rust) console.log(`\n${RUST}\nThe parts that work without it run now.`);

// ------------------------------------------------------------ 1. live
title(1, "On Stellar testnet, right now");
type Deployed = Record<"sessionHub" | "practiceHub" | "beacon" | "provenAuction" | "vrf" | "raffle" | "openTender", { contract: string; wasmHash: string; uploadTx: string; deployTx: string }>;
const d = JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8")) as Deployed;
const server = new rpc.Server(TESTNET.rpcUrl);
for (const [name, c] of [["attested hub", d.sessionHub], ["practice hub", d.practiceHub], ["beacon", d.beacon], ["proven auction", d.provenAuction], ["VRF", d.vrf], ["raffle", d.raffle], ["open tender", d.openTender]] as const) {
  await check(`the ${name} ${c.contract.slice(0, 6)}…${c.contract.slice(-4)} runs the program named in deployments/testnet.json`, async () => {
    const wasm = await server.getContractWasmByContractId(c.contract);
    must(createHash("sha256").update(wasm).digest("hex") === c.wasmHash, "its sha256 differs");
    return `sha256 ${c.wasmHash.slice(0, 8)}…`;
  });
}
const attested = await SessionHub.connect(TESTNET);
const practice = await SessionHub.connect(practiceNet(TESTNET));
await check("each hub says what it is", async () => {
  const [a, p] = await Promise.all([attested.venue(), practice.venue()]);
  must(a === "attested" && p === "practice", `they say "${a}" and "${p}"`);
  return `"${a}" and "${p}"`;
});
const ours = (JSON.parse(readFileSync(`${ROOT}docs/proof/2026-12-23/attestation.json`, "utf8")) as { quote: string }).quote;
for (const [whose, quote] of [
  ["our own machine's quote of December 23 (deleted since)", hexToBytes(ours)],
  ["Intel's sample quote (not our machine)", new Uint8Array(readFileSync(`${ROOT}fixtures/dcap/tdx_quote`))],
] as const) {
  await check(`the attested hub accepts ${whose}`, async () => `measurement ${(await attested.checkAttestation(quote)).measurement.slice(0, 8)}…`);
  await check("and refuses it with one bit changed", async () => {
    const forged = quote.slice();
    forged[48 + 136]! ^= 1; // the first byte of the measurement MRTD
    const passed = await attested.checkAttestation(forged).then(
      () => true,
      (e: Error) => {
        if (!/crypto/i.test(e.message)) throw e;
        return false;
      },
    );
    must(!passed, "it was accepted");
    return "the quote's signature no longer matches";
  });
}
const auction = await ProvenAuction.connect(TESTNET);
await check("the proven auction checks proofs with this repository's key", async () => {
  const vk = readFileSync(`${ROOT}contracts/proven-auction/src/vk.rs`, "utf8");
  // everything after the circuit's own hash, in the order in which the contract tells it
  const key = [...vk.slice(vk.indexOf("pub const ALPHA")).matchAll(/0x([0-9a-f]{2})/g)].map((m) => m[1]).join("");
  must((await auction.key()) === key, "it has another one");
  must((JSON.parse(readFileSync(`${ROOT}crates/auction-proof/key/key.json`, "utf8")) as { kind: string }).kind !== "trial", "it is the TRIAL key, which one computer made for tests");
  return `sha256 ${createHash("sha256").update(hexToBytes(key)).digest("hex").slice(0, 8)}…`;
});
const ended = JSON.parse(readFileSync(`${ROOT}deployments/proven-end.json`, "utf8")) as { session: string; players: number; winner: number; price: string; proof: string; tx: string };
await check(`auction ${ended.session}: seat ${ended.winner} of ${ended.players} won and paid ${ended.price} XLM, says a proof the contract accepts`, async () => {
  const id = BigInt(`0x${ended.session}`);
  const end = await auction.endIn(ended.tx); // from the transaction that paid it out
  must(end.winner === ended.winner && end.price === toStroops(ended.price) && end.proof === ended.proof, "deployments/proven-end.json names another end than the transaction");
  must((await auction.getSession(id)).status === "settled", "it was not paid out");
  await auction.check(id, end);
  return `${end.proof.length / 2} bytes`;
});
await check("and with the same proof it refuses", async () => {
  const id = BigInt(`0x${ended.session}`);
  const end = { winner: ended.winner, price: toStroops(ended.price), proof: ended.proof };
  const others = Array.from({ length: ended.players }, (_, seat) => seat).filter((seat) => seat !== end.winner).map((winner) => ({ ...end, winner, price: winner ? end.price : 0n }));
  const prices = [end.price + 1n, end.price - 1n, 0n].map((price) => ({ ...end, price }));
  for (const lie of [...others, ...prices]) {
    const code = await auction.check(id, lie).then(() => "accepted", (e: LathraError) => e.code);
    must(code === "ProofRefused", `winner ${lie.winner} and price ${lie.price}: ${code}`);
  }
  return `${others.length} other winners and ${prices.length} other prices, by one stroop too`;
});
await check("the beacon checks drand's newest round", async () => {
  const beacon = await BeaconContract.connect(TESTNET);
  const [now, other] = await Promise.all([fetchRound("latest"), fetchRound(1000)]);
  must((await beacon.verifyRound(now)) === now.randomness, "it derives another number");
  const passed = await beacon.verifyRound({ ...now, signature: other.signature }).then(() => true, () => false);
  must(!passed, "it also accepts another round's signature");
  return `round ${now.round}. With another round's signature it refuses`;
});
const drawn = { id: "629c5d1c125e926c1c5f9566fb642f2aad4b105d3d4e8ad75be172f06edfce1d", number: 60 }; // 1 to 100, drawn on December 25 (deployments/testnet-runs.jsonl)
await check(`the random number of draw ${drawn.id.slice(0, 8)}… follows from our signature and drand's`, async () => {
  const [vrf, mine] = await Promise.all([Vrf.connect(TESTNET), checkRandom(drawn.id, { min: 1, max: 100 })]); // both signatures and the hash, on this computer
  const { signature } = await fetchRound(mine.round);
  must(mine.number === drawn.number && (await vrf.number(drawn.id, 1, 100)) === drawn.number, "it is another number");
  must((await vrf.check(drawn.id, mine.proof, mine.round, signature)) === mine.value, "the contract comes to another value");
  const bent = mine.proof.slice(0, -1) + (parseInt(mine.proof.at(-1)!, 16) ^ 1).toString(16);
  for (const [what, proof, round] of [["a proof with a changed bit", bent, mine.round], ["another drand round", mine.proof, mine.round - 1]] as const) {
    const passed = await vrf.check(drawn.id, proof, round, signature).then(() => true, (e: Error) => {
      if (!/Crypto|InvalidRoundSignature/.test(e.message)) throw e;
      return false;
    });
    must(!passed, `the contract also takes ${what}`);
  }
  return `${drawn.number}. With a changed bit in the proof, or another round, the contract refuses`;
});
const round = { id: "3f8d523f4fa009a253845266292848015fcca5349cf72bdea0c4996b835a1672", ticket: 5, winner: "GDT7GQP2IWDRTJOJQ66JH5CHFQRGHOMK2T44WTHNQDYCOAACAHZX6MHS" }; // December 25
await check(`the raffle ${round.id.slice(0, 8)}… paid the owner of the ticket that its number names`, async () => {
  const [raffles, vrf] = await Promise.all([ContractHandle.connect(TESTNET, d.raffle.contract, {}), Vrf.connect(TESTNET)]);
  const id = Buffer.from(round.id, "hex");
  const [vrfAndToken, about, owner] = await Promise.all([
    raffles.read<[string, string]>("vrf_and_token", {}),
    raffles.read<{ tickets: number; price: bigint; draw: Uint8Array; status: { tag: string } }>("raffle", { id }),
    raffles.read<string>("owner", { id, ticket: round.ticket }),
  ]);
  must(vrfAndToken[0] === d.vrf.contract && vrfAndToken[1] === TESTNET.nativeToken, "it asks another VRF, or takes another token");
  must(about.status.tag === "Paid" && owner === round.winner, `it is ${about.status.tag}, and the ticket is ${owner}'s`);
  must((await vrf.number(Buffer.from(about.draw).toString("hex"), 0, about.tickets - 1)) === round.ticket, "the number names another ticket");
  return `ticket ${round.ticket} of 0 to ${about.tickets - 1}, ${(Number(about.price) * about.tickets) / 1e7} XLM`;
});
await check("Reflector gives the price", async () => {
  const feed = await PriceFeed.connect(TESTNET);
  const [p, decimals] = await Promise.all([feed.last(), feed.decimals()]);
  must(p !== null, "it has none");
  return `1 XLM = $${formatPrice(p.price, decimals)}, ${Math.round((Date.now() / 1000 - Number(p.timestamp)) / 60)} min old`;
});
for (const [hub, what, id, paid] of [
  [practice, "the sealed auction with four wallets, session", "7717505925089141477", "27.12 / 20.00 / 12.88 / 20.00 XLM"],
  [practice, "rock paper scissors, session", "11922466275576065527", "0.00 / 20.00 XLM"],
  [practice, "private perps with a liquidation, session", "15896274022484011017", "162.23 / 37.77 USDC"],
  [attested, "private perps on our secure machine, session", "15296474574864388843", "98.80 / 101.20 USDC"],
] as const) {
  await check(`${what} ${id}`, async () => {
    const s = await hub.getSession(BigInt(id));
    const got = `${s.payouts.map((x) => (Number(x) / 1e7).toFixed(2)).join(" / ")} ${s.token === TESTNET.nativeToken ? "XLM" : "USDC"}`;
    must(s.status === "settled" && got === paid, `it is ${s.status}, ${got}`);
    must(s.payouts.reduce((a, b) => a + b, 0n) === s.stake * BigInt(s.players.length), "the payouts are not the pot");
    return `settled, paid ${got}`;
  });
}
const LIVE = [d.sessionHub.contract, d.practiceHub.contract, d.beacon.contract, d.provenAuction.contract, d.vrf.contract, d.raffle.contract, d.openTender.contract];
/** What Stellar's node said about the failures we cite, read while it still knew: it forgets the reason after about a week. */
const kept = JSON.parse(readFileSync(`${ROOT}docs/proof/refusals.json`, "utf8")) as { read: string; events: Record<string, string[]> };
const FORGOTTEN = "Stellar's node has forgotten why, and docs/proof/refusals.json doesn't have it";
const tenderRun = JSON.parse(readFileSync(`${ROOT}deployments/open-tender.json`, "utf8")) as {
  id: string; round: number; winner: string; price: string; txs: Record<string, string>; events: string[];
};
kept.events[tenderRun.txs.REFUSED!] = tenderRun.events;
await check(`open tender ${tenderRun.id}`, async () => {
  must(TESTNET.openTender === d.openTender.contract, "the SDK names a different tender contract");
  for (const hash of [d.openTender.uploadTx, d.openTender.deployTx]) {
    const response = await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`);
    must(response.ok, "the deployment receipt is missing");
    const tx = await response.json() as { successful: boolean; envelope_xdr: string };
    const outer = TransactionBuilder.fromXDR(tx.envelope_xdr, TESTNET.passphrase);
    const op = ("innerTransaction" in outer ? outer.innerTransaction : outer).operations[0];
    must(tx.successful && op?.type === "invokeHostFunction", "the deployment transaction failed");
    const fn = op.func;
    if (hash === d.openTender.uploadTx) {
      must(fn.type === "hostFunctionTypeUploadContractWasm" && createHash("sha256").update(fn.value).digest("hex") === d.openTender.wasmHash, "the uploaded tender Wasm differs");
    } else {
      must(fn.type === "hostFunctionTypeCreateContractV2" && fn.value.executable.type === "contractExecutableWasm" &&
        Buffer.from(fn.value.executable.wasmHash.value).toString("hex") === d.openTender.wasmHash, "the deployment used a different program");
    }
  }
  const id = BigInt("0x" + tenderRun.id);
  const t = await readTender(id);
  must(t.settled && !t.owed.length && t.winner === tenderRun.winner && t.token === TESTNET.nativeToken, "the winner was not paid as recorded");
  must(t.round === BigInt(tenderRun.round) && t.bids.length === 2, "the round or bid count differs");
  const r = await fetchRound(tenderRun.round);
  for (const bid of t.bids) {
    const { price } = decryptBid(r.signature, id, bid.bidder, bid);
    must(price === bid.price, "Stellar records a different price from the sealed bytes");
    must(!!tenderRun.txs["bid " + bid.bidder] && !!tenderRun.txs["open " + bid.bidder], "missing bid or opening transaction");
  }
  const best = t.bids.reduce((a, b) => a.price! <= b.price! ? a : b);
  must(best.bidder === t.winner && best.price === toStroops(tenderRun.price) && best.price <= t.budget, "wrong price or winner");
  must(!!tenderRun.txs.create && !!tenderRun.txs.settle && !!tenderRun.txs.REFUSED, "missing tender transactions");
  must(new Set(Object.values(tenderRun.txs)).size === Object.keys(tenderRun.txs).length, "duplicate tender transactions");
  for (const [step, hash] of Object.entries(tenderRun.txs)) {
    const res = await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`);
    must(res.ok, `cannot find ${step} on testnet`);
    const tx = await res.json() as { successful: boolean; envelope_xdr: string };
    must(tx.successful === (step !== "REFUSED"), `unexpected outcome of ${step}`);
    const outer = TransactionBuilder.fromXDR(tx.envelope_xdr, TESTNET.passphrase);
    const op = ("innerTransaction" in outer ? outer.innerTransaction : outer).operations[0];
    must(op?.type === "invokeHostFunction" && op.func.type === "hostFunctionTypeInvokeContract", "missing contract call");
    const call = op.func.invokeContract;
    const method = step === "REFUSED" ? "open" : step === "beacon" ? "submit" : step.split(" ")[0];
    must(called(tx.envelope_xdr) === (step === "beacon" ? d.beacon.contract : d.openTender.contract) && String(call.functionName) === method, `wrong contract or method for ${step}`);
    if (step === "create") {
      const [buyer, , text, token, budget, deposit, round, window] = call.args.map((arg) => scValToNative(arg));
      must(buyer === t.buyer && token === t.token && budget === t.budget && deposit === t.deposit &&
        round === t.round && window === t.close - t.release && Buffer.from(text).equals(t.text_hash), "the recorded terms differ");
      const digest = createHash("sha256").update(call.args[0]!.toXDR()).update(call.args[1]!.toXDR().subarray(4)).digest();
      must(digest.readBigUInt64BE() === id, "the creation transaction names another tender");
    }
    if (step.startsWith("bid ") || step.startsWith("open ")) {
      const bidder = step.split(" ")[1];
      must(scValToNative(call.args[1]!) === bidder, "the transaction names another bidder");
    }
    if (step !== "create") must(call.args[0]?.type === "scvU64" && call.args[0].value === (step === "beacon" ? t.round : id), `wrong id for ${step}`);
  }
  must((await reason(tenderRun.txs.REFUSED!, TENDER_ERRORS)).code === "WrongOpening", "the changed opening failed for another reason");
  return `both prices opened, ${tenderRun.price} test XLM paid, altered opening refused`;
});
/** Why a failed transaction failed, by the ledger's own record. Never from a simulation: a transaction can fail for another reason than the call. */
async function reason(hash: string, errors: Record<number, string>): Promise<{ code: string; now: boolean }> {
  const of = (events: xdr.DiagnosticEvent[]) => {
    const { code, message } = reasonOf(events, errors);
    return code === "Rpc" ? message.split("\n")[0]! : code;
  };
  const got = await server.getTransaction(hash);
  if (got.status !== rpc.Api.GetTransactionStatus.NOT_FOUND && got.diagnosticEventsXdr?.length) return { code: of(got.diagnosticEventsXdr), now: true };
  must(!!kept.events[hash], FORGOTTEN);
  return { code: of(kept.events[hash]!.map((e) => xdr.DiagnosticEvent.fromXDR(e, "base64"))), now: false };
}
/** Each transaction is on the ledger, failed only where the text says so and for the reason it gives, and called a contract that is live now. */
async function lookUp(text: string, atLeast: number, live: boolean): Promise<string> {
  const rows = text.split("\n").flatMap((line) => [...line.matchAll(/\/tx\/([0-9a-f]{64})\)( \(failed\))?/g)].map((m) => ({ hash: m[1]!, fails: !!m[2], line })));
  let old = 0;
  must(rows.length >= atLeast, `only ${rows.length} transactions were found in it`);
  const wrong: string[] = [];
  const ask = async ({ hash, fails, line }: (typeof rows)[number]) => {
    const r = await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`);
    if (!r.ok) return void wrong.push(`${hash.slice(0, 8)}… is not on the ledger (${r.status})`);
    const tx = (await r.json()) as { successful: boolean; envelope_xdr: string };
    if (tx.successful === fails) wrong.push(`${hash.slice(0, 8)}… ${fails ? "did not fail" : "failed"}`);
    else if (fails) {
      const errors = called(tx.envelope_xdr) === d.provenAuction.contract ? PROVEN_ERRORS : HUB_ERRORS;
      const says = Object.values(errors).find((e) => line.includes(`\`${e}\``));
      const why = await reason(hash, errors).catch((e: Error) => ({ code: e.message, now: true }));
      if (why.code !== says) wrong.push(`${hash.slice(0, 8)}… failed with "${why.code}", the text says ${says ?? "no reason"}`);
      if (!why.now) old++;
    }
    if (live && !LIVE.includes(called(tx.envelope_xdr) ?? "")) wrong.push(`${hash.slice(0, 8)}… is from a contract that is not live`);
  };
  for (let i = 0; i < rows.length; i += 5) await Promise.all(rows.slice(i, i + 5).map(ask));
  must(!wrong.length, wrong.join(", "));
  const from = old ? `. ${old} of these reasons we wrote down on ${kept.read}, because Stellar's node keeps them for a week` : "";
  return `all ${rows.length} transactions are on the ledger${live ? " and on the live contracts" : ""}, and the ${rows.filter((r) => r.fails).length} marked as failed did fail, for the reason the text gives${from}`;
}
/** The contract a transaction called. */
function called(envelope: string): string | null {
  const outer = TransactionBuilder.fromXDR(envelope, TESTNET.passphrase);
  const op = ("innerTransaction" in outer ? outer.innerTransaction : outer).operations[0];
  if (op?.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") return null;
  return Address.fromScAddress(op.func.invokeContract.contractAddress).toString();
}
const section = (text: string, from: string) => text.slice(text.indexOf(from), text.indexOf("\n## ", text.indexOf(from) + 5));
await check("the README's proofs", () => lookUp(section(readFileSync(`${ROOT}README.md`, "utf8"), "\n## Proof"), 10, true));
await check("the longer list in docs/PROOF.md", async () => {
  const [now, before] = readFileSync(`${ROOT}docs/PROOF.md`, "utf8").split("\n## On contracts since replaced");
  await lookUp(now!, 20, true);
  return lookUp(`${now}${before}`, 30, false);
});
await check("what deployments/testnet-runs.jsonl calls refused", async () => {
  const wrong: string[] = [];
  let forgotten = 0;
  const ask = async ({ tx, says, errors }: (typeof REFUSED)[number]) => {
    const { code } = await reason(tx, errors).catch((e: Error) => ({ code: e.message }));
    if (code === FORGOTTEN) forgotten++;
    else if (code !== says) wrong.push(`${tx.slice(0, 8)}… failed with "${code}", the list says ${says ?? "no reason"}`);
  };
  for (let i = 0; i < REFUSED.length; i += 5) await Promise.all(REFUSED.slice(i, i + 5).map(ask));
  must(!wrong.length, wrong.join(", "));
  return `${REFUSED.length - forgotten} of ${REFUSED.length} failed for the reason the list gives${forgotten ? "; Stellar's node has forgotten the others" : ""}`;
});
const machines = await attested.listEnclaves().catch(() => null);
const live = machines?.filter((m) => !m.revoked && m.expiresAt > Date.now() / 1000).length;
if (machines && live) console.log(`  note  the attested hub accepts ${live} machine(s) now`);
else if (machines) {
  const ran = machines.every((m) => m.revoked) ? `The ${machines.length} that ran are deleted and their keys revoked` : `Of the ${machines.length} that ran each key is revoked or has run out`;
  console.log(`  note  the attested hub accepts no machine now. ${ran}; the sessions they signed stay paid. \`pnpm proof\` checks what the first one left behind`);
}

if (process.argv.includes("--live")) {
  console.log(failed ? `\n${failed} check${failed > 1 ? "s" : ""} failed.` : "\nEverything on Stellar is right. Without --live the tests run, too.");
  process.exit(failed ? 1 : 0);
}

// ------------------------------------------------------------ 2. unit tests
title(2, "Unit tests of the SDK, the bots and the server for AI agents");
for (const [name, cwd, only] of [["SDK", "packages/sdk", ["test/unit"]], ["bots", "apps/house", []], ["the server for AI agents", "packages/mcp", ["test/unit"]]] as const) {
  const r = await quietly(process.execPath, [`${ROOT}node_modules/vitest/vitest.mjs`, "run", ...only], cwd);
  const n = r.out.match(/Tests\s+(\d+) passed/)?.[1];
  if (r.ok && n) good(`${name}: ${n} tests passed (${r.seconds} s)`);
  else bad(`${name}\n${tail(r.out)}`);
}

// ------------------------------------------------------------ 3. and 4. Rust
if (rust) {
  title(3, "Contract tests. The first time, Rust compiles for a few minutes");
  await cargo("the beacon, the attested hub, the proven auction, open tender and VRF", ["--release"], "contracts");
  await cargo("the practice hub", ["--release", "-p", "lathra-session-hub", "--features", "practice"], "contracts");
  await cargo("the raffle that the VRF decides", ["--release"], "examples/raffle");
  if (all) {
    title(4, "The engine with its three apps, the auction's prover, and the off-chain quote checker. The first time, Rust compiles for a few minutes");
    await cargo("all of it", ["-p", "lathra-app", "-p", "lathra-auction-proof", "-p", "lathra-sequencer", "-p", "lathra-verifier", "--no-default-features", "--features", "lathra-sequencer/practice"], "crates");
  }
} else {
  title(3, all ? "and 4/4. Rust tests: not run" : "Contract tests: not run");
  console.log(`  ${RUST}`);
}

const left = all ? "the contract tests, the engine's, the prover's and the quote checker's" : "the contract tests";
console.log(failed ? `\n${failed} check${failed > 1 ? "s" : ""} failed.` : rust ? "\nEverything passed." : `\nEverything that ran has passed. Left out, because there is no Rust here: ${left}.`);
process.exit(failed ? 1 : 0);
