/**
 * Pays testnet storage rent for Lathra's contracts from outside, without redeploying them.
 *
 * Every write tops up the contract's instance and code, and a hub's list of recent rounds, to 60 days (the hubs) or
 * 30 days (the beacons), however many are left. When testnet rent spikes, one top-up after a quiet day or two can cost more than a transaction
 * may pay (429 XLM), and the call fails. Entries that already live longer than that are never topped up, so this
 * moves them far enough out, in steps that each stay under 400 XLM.
 *
 *   pnpm extend:storage                       print expiry dates and today's cost, send nothing
 *   pnpm extend:storage --send                pay it
 *   ... --until 2027-01-24T00:00Z             no call pays a top-up before this (default)
 *
 * The payers are throwaway testnet accounts made for this and funded by friendbot, three at most. Their keys
 * live in .lathra/ (gitignored) and are never printed.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { TESTNET, friendbot } from "../packages/sdk/src/index.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DAY = 17_280; // ledgers of 5 s
const STEP_MAX = 400; // XLM one transaction may pay
const HEADROOM = 1.1; // the price can move between the simulation and the ledger; what is not used comes back
const MAX_PAYERS = 3;
const KEYS = `${ROOT}.lathra/extend-storage.secret`;
const LOG = `${ROOT}.lathra/extend-storage.jsonl`;

const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
const send = process.argv.includes("--send");
const until = new Date(arg("--until") ?? "2027-01-24T00:00:00Z");
if (Number.isNaN(until.getTime())) throw new Error("--until needs a date, like 2027-01-24T00:00Z");

const d = JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8"));
interface Contract { name: string; id: string; wasm: string; keepDays: number; /** XLM for one more day on 22 Dec 2026, 10:42 UTC; sending stops at 2.5 times this */ dayCost: number }
const beaconV1 = d.history.find((h: { contract: string }) => h.contract === "CDZBPWVZRELKP7FWRLJAD7G7XQXWTVUVPYEFRIFI4RSJWWXUSOOU3ZD7");
/** One lane per payer: the contracts people use first. */
const lanes: Contract[][] = [
  [{ name: "practice hub", id: d.practiceHub.contract, wasm: d.practiceHub.wasmHash, keepDays: 60, dayCost: 251.5 }],
  [
    { name: "beacon v1", id: beaconV1.contract, wasm: beaconV1.wasmHash, keepDays: 30, dayCost: 77.7 },
    { name: "beacon v2", id: d.beacon.contract, wasm: d.beacon.wasmHash, keepDays: 30, dayCost: 81.4 },
  ],
  [{ name: "attested hub", id: d.sessionHub.contract, wasm: d.sessionHub.wasmHash, keepDays: 60, dayCost: 260.7 }],
];

const server = new rpc.Server(TESTNET.rpcUrl);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (t: Date) => t.toISOString().slice(0, 16).replace("T", " ");
const at = (ledger: number, now: number) => new Date(Date.now() + (ledger - now) * 5000);
const need = (c: Contract) => Math.ceil((until.getTime() - Date.now()) / 5000) + c.keepDays * DAY; // ledgers from now

const dataKey = (c: Contract, key: xdr.ScVal) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(c.id).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));
const keysOf = (c: Contract) => [
  dataKey(c, xdr.ScVal.scvLedgerKeyContractInstance()),
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(c.wasm, "hex") })),
  ...(c.keepDays === 60 ? [dataKey(c, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("RecentSessions")]))] : []),
];

async function expiry(c: Contract) {
  const keys = keysOf(c);
  const res = await server.getLedgerEntries(...keys);
  if (res.entries.length !== keys.length) throw new Error(`${c.name}: testnet returned ${res.entries.length} of ${keys.length} entries`);
  return { first: Math.min(...res.entries.map((e) => e.liveUntilLedgerSeq!)), now: res.latestLedger };
}

/** Simulated XLM for making its entries live `extendTo` ledgers from now, and the transaction to do it. */
async function simulate(c: Contract, extendTo: number, source: string) {
  const build = async (fee: string, data: xdr.SorobanTransactionData) =>
    new TransactionBuilder(await server.getAccount(source), { fee, networkPassphrase: TESTNET.passphrase })
      .addOperation(Operation.extendFootprintTtl({ extendTo }))
      .setSorobanData(data)
      .setTimeout(60)
      .build();
  const sim = await server.simulateTransaction(await build("100", new SorobanDataBuilder().setReadOnly(keysOf(c)).build()));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${c.name}: simulation failed: ${sim.error}`);
  return {
    cost: Number(sim.minResourceFee) / 1e7,
    // the builder adds the resource fee in the footprint data to this inclusion fee
    tx: () => build("1000", sim.transactionData.setResourceFee(String(Math.ceil(Number(sim.minResourceFee) * HEADROOM))).build()),
  };
}

const spare = async (address: string) => {
  const e = await server.getAccountEntry(address).catch(() => null);
  return e ? Number(e.balance.toString()) / 1e7 - 5 : 0;
};

/** The saved payers, topped up to three from friendbot. */
async function payers(): Promise<Keypair[]> {
  mkdirSync(`${ROOT}.lathra`, { recursive: true });
  if (!existsSync(KEYS)) writeFileSync(KEYS, "", { mode: 0o600 });
  const all = readFileSync(KEYS, "utf8").split("\n").filter(Boolean).map((s) => Keypair.fromSecret(s));
  while (all.length < MAX_PAYERS) {
    const k = Keypair.random();
    appendFileSync(KEYS, k.secret() + "\n");
    all.push(k);
  }
  await Promise.all(all.map(async (k) => (await spare(k.publicKey())) > 0 || friendbot(TESTNET, k.publicKey())));
  console.log(`payers: ${all.map((k) => k.publicKey()).join(", ")}`);
  return all;
}

let total = 0;
for (const c of lanes.flat()) {
  const e = await expiry(c);
  const missing = need(c) - (e.first - e.now);
  const [all, one] = missing > 0 ? await Promise.all([simulate(c, need(c), TESTNET.readAccount), simulate(c, e.first - e.now + DAY, TESTNET.readAccount)]) : [];
  total += all?.cost ?? 0;
  console.log(`${c.name.padEnd(13)} expires ${day(at(e.first, e.now))}, no top-up before ${day(at(e.first - c.keepDays * DAY, e.now))}  ${all ? `+${(missing / DAY).toFixed(1)} days: ${all.cost.toFixed(0)} XLM (a day costs ${one!.cost.toFixed(1)})` : "far enough"}`);
}
console.log(`${total.toFixed(0)} XLM in all, for no top-up before ${day(until)} UTC`);
if (!send) {
  console.log("Nothing sent. Add --send to pay it.");
  process.exit(0);
}

const pay = await payers();
async function extend(c: Contract, own: Keypair) {
  let spent = 0;
  for (;;) {
    const e = await expiry(c);
    const missing = need(c) - (e.first - e.now);
    if (missing < 60) break; // within five minutes
    const oneDay = (await simulate(c, e.first - e.now + DAY, own.publicKey())).cost;
    if (oneDay > 2.5 * c.dayCost) throw new Error(`${c.name}: a day now costs ${oneDay.toFixed(0)} XLM, over 2.5 times the 22 Dec price (${c.dayCost}); stopped here`);
    const before = await spare(own.publicKey());
    const budget = Math.min(STEP_MAX, before);
    if (budget < 30) throw new Error(`${c.name}: its payer is spent; stopped here`);
    const step = Math.min(missing, Math.floor((DAY * budget * 0.97) / HEADROOM / oneDay));
    const s = await simulate(c, e.first - e.now + step, own.publicKey());
    if (s.cost * HEADROOM > budget) continue; // the price rose in between: size the step again
    const tx = await s.tx();
    tx.sign(own);
    const sent = await server.sendTransaction(tx);
    if (sent.status === "TRY_AGAIN_LATER") {
      await wait(5000);
      continue;
    }
    if (sent.status !== "PENDING") throw new Error(`${c.name}: testnet refused ${sent.hash}: ${sent.status}`);
    const res = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 });
    if (res.status !== "SUCCESS") throw new Error(`${c.name}: ${sent.hash} ended ${res.status}`);
    const paid = before - (await spare(own.publicKey()));
    spent += paid;
    appendFileSync(LOG, JSON.stringify({ contract: c.name, hash: sent.hash, ledger: res.ledger, days: step / DAY, xlm: paid, payer: own.publicKey(), at: new Date().toISOString() }) + "\n");
    console.log(`${c.name}: +${(step / DAY).toFixed(2)} days, ${paid.toFixed(2)} XLM  ${sent.hash}`);
  }
  const e = await expiry(c);
  console.log(`${c.name} done: ${spent.toFixed(2)} XLM. Expires ${day(at(e.first, e.now))}, no top-up before ${day(at(e.first - c.keepDays * DAY, e.now))} UTC`);
}
const done = await Promise.allSettled(lanes.map(async (lane, i) => { for (const c of lane) await extend(c, pay[i]!); }));
for (const r of done) if (r.status === "rejected") (process.exitCode = 1), console.error(`STOPPED: ${(r.reason as Error).message}`);
