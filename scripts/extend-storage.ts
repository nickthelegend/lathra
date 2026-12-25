/**
 * Pays testnet storage rent for everything Lathra keeps on Stellar, from outside and without redeploying: the code and
 * instance of every contract it ever used, and each round, registered key, quote, allowlist entry and drand round in them.
 *
 * Every write tops up what it touches to 60 days (the hubs) or 30 days (the beacons), however many are left. When testnet's
 * storage is dear, such a top-up can cost hundreds of XLM, paid by whoever calls next. Entries that live longer than that
 * are never topped up, so this moves them as far out as the network allows (180 days) while storage is cheap.
 *
 *   pnpm extend:storage                       what is stored, until when, and today's cost; sends nothing
 *   pnpm extend:storage --send                pay it
 *   ... --until 2027-04-01T00:00Z             live until then instead of the longest the network allows
 *   ... --only "proven auction"               only the contract with this name in the list, as after a new deployment
 *   ... --most 1000                           stop when it would cost more XLM than this (default 3000)
 *
 * The list of entries comes from stellar.expert's public index, and Stellar's RPC says how long each one lives.
 * The payers are throwaway testnet accounts funded by Friendbot. Their keys live in .lathra/ (gitignored) and are never printed.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Address, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { TESTNET, friendbot } from "../packages/sdk/src/index.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DAY = 17_280; // ledgers of 5 s
const BATCH = 40; // entries in one transaction
const STEP_MAX = 400; // XLM one transaction may offer; its fee field stops at 429
const HEADROOM = 1.2; // the price can move between the simulation and the ledger; what is not used comes back
const KEYS = `${ROOT}.lathra/extend-storage.secret`;
const LOG = `${ROOT}deployments/storage-extensions.jsonl`;

const arg = (n: string) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined);
const send = process.argv.includes("--send");
const most = Number(arg("--most") ?? 3000);
const until = arg("--until") ? new Date(arg("--until")!) : null;
if (until && Number.isNaN(until.getTime())) throw new Error("--until needs a date, like 2027-04-01T00:00Z");
if (!(most > 0)) throw new Error("--most needs a number of XLM");

const server = new rpc.Server(TESTNET.rpcUrl);
const day = (t: Date) => t.toISOString().slice(0, 10);

interface Contract { name: string; id: string; wasm: string; /** a write tops up to this many days */ keepDays: number }
interface Raw { name?: string; contract: string; wasmHash: string; note?: string }
const d = JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, "utf8")) as { practiceHub: Raw; sessionHub: Raw; provenAuction: Raw; beacon: Raw; vrf: Raw; raffle: Raw; history: Raw[] };
const of = (name: string, r: Raw): Contract => ({ name, id: r.contract, wasm: r.wasmHash, keepDays: /^(beacon|VRF|raffle)/.test(name) ? 30 : 60 });
const LABEL: Record<string, string> = { sessionHub: "hub", practiceHub: "practice hub", provenAuction: "proven auction", beacon: "beacon", vrf: "VRF", raffle: "raffle" };
/** The live contracts first, then the retired ones the explorer still reads. */
const known = [
  of("practice hub", d.practiceHub),
  of("attested hub", d.sessionHub),
  of("proven auction", d.provenAuction),
  of("beacon", d.beacon),
  of("VRF", d.vrf),
  of("raffle", d.raffle),
  ...[...d.history].reverse().map((h) => of(`${LABEL[h.name!]} ${h.note?.match(/^(practice )?v\d( build)?/)?.[0].replace("practice ", "") ?? ""}, retired`, h)),
];

const contracts = known.filter((c) => !arg("--only") || c.name === arg("--only"));
if (!contracts.length) throw new Error(`--only needs one of these names: ${known.map((c) => c.name).join("; ")}`);

/** The longest any entry may live, in ledgers from now, as the network's own settings say. */
async function longest(): Promise<number> {
  const id = xdr.ConfigSettingId.configSettingStateArchival;
  const key = xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: typeof id === "function" ? (id as () => xdr.ConfigSettingId)() : id }));
  const val = (await server.getLedgerEntries(key)).entries[0]?.val as unknown as { configSetting: { stateArchivalSettings: { maxEntryTtl: number } } };
  return val.configSetting.stateArchivalSettings.maxEntryTtl - 1;
}

const dataKey = (contract: string, key: xdr.ScVal) =>
  xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }));

/** Every persistent entry of a contract, by its key. The index leaves out the instance (admin, counters), so it is named here. */
async function dataKeys(contract: string): Promise<xdr.LedgerKey[]> {
  const instance = xdr.ScVal.scvLedgerKeyContractInstance();
  const keys = [dataKey(contract, instance)];
  let at = `/explorer/testnet/contract-data/${contract}?limit=200&order=asc`;
  for (;;) {
    const r = await fetch(`https://api.stellar.expert${at}`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`stellar.expert answered ${r.status} for the entries of ${contract}`);
    const page = (await r.json()) as { _links: { next: { href: string } }; _embedded: { records: { key: string; durability: string }[] } };
    const { records } = page._embedded;
    for (const e of records) {
      if (e.durability === "persistent" && e.key !== instance.toXDR("base64")) keys.push(dataKey(contract, xdr.ScVal.fromXDR(e.key, "base64")));
    }
    if (records.length < 200) return keys;
    at = page._links.next.href;
  }
}

interface Entry { key: xdr.LedgerKey; what: string; lives: number }
const nameOf = (k: xdr.LedgerKey): string => {
  if (k.type === "contractCode") return "code";
  const v = k.type === "contractData" ? k.contractData.key : undefined;
  return v?.type === "scvVec" && v.vec?.[0]?.type === "scvSymbol" ? String(v.vec[0].sym) : "instance";
};
/** What the ledger holds now, and for how many more ledgers. */
async function lives(keys: xdr.LedgerKey[]): Promise<Entry[]> {
  const found: Entry[] = [];
  for (let i = 0; i < keys.length; i += 150) {
    const r = await server.getLedgerEntries(...keys.slice(i, i + 150));
    found.push(...r.entries.map((e) => ({ key: e.key, what: nameOf(e.key), lives: e.liveUntilLedgerSeq! - r.latestLedger })));
  }
  return found;
}

/** Simulated XLM for making these entries live `extendTo` ledgers from now, and the transaction that does it. */
async function simulate(keys: xdr.LedgerKey[], extendTo: number, source: string) {
  const build = async (fee: string, data: xdr.SorobanTransactionData) =>
    new TransactionBuilder(await server.getAccount(source), { fee, networkPassphrase: TESTNET.passphrase })
      .addOperation(Operation.extendFootprintTtl({ extendTo }))
      .setSorobanData(data)
      .setTimeout(60)
      .build();
  const sim = await server.simulateTransaction(await build("100", new SorobanDataBuilder().setReadOnly(keys).build()));
  if (rpc.Api.isSimulationError(sim)) throw new Error(`the simulation failed: ${sim.error}`);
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
/** A payer that can offer `xlm`: a saved one, or a new one from Friendbot. */
async function payer(xlm: number): Promise<Keypair> {
  mkdirSync(`${ROOT}.lathra`, { recursive: true });
  if (!existsSync(KEYS)) writeFileSync(KEYS, "", { mode: 0o600 });
  for (const s of readFileSync(KEYS, "utf8").split("\n").filter(Boolean)) {
    const k = Keypair.fromSecret(s);
    if ((await spare(k.publicKey())) >= xlm) return k;
  }
  const k = Keypair.random();
  appendFileSync(KEYS, k.secret() + "\n");
  await friendbot(TESTNET, k.publicKey());
  console.log(`  payer ${k.publicKey()}, funded by Friendbot`);
  return k;
}

const max = await longest();
const target = until ? Math.min(max, Math.ceil((until.getTime() - Date.now()) / 5000)) : max;
if (target <= 0) throw new Error("--until is in the past");
const date = (ledgers: number) => day(new Date(Date.now() + ledgers * 5000));
console.log(`An entry can live ${(max / DAY).toFixed(0)} days at most. Aiming for ${date(target)}.\n`);

const work: { c: Contract; keys: xdr.LedgerKey[] }[] = [];
let total = 0;
async function look(c: Contract) {
  const keys = [...(await dataKeys(c.id)), xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(c.wasm, "hex") }))];
  const all = await lives(keys);
  const gone = keys.length - all.length;
  const counts = new Map<string, number>();
  for (const e of all) counts.set(e.what, (counts.get(e.what) ?? 0) + 1);
  return { all, gone, first: Math.min(...all.map((e) => e.lives)), counts: [...counts].map(([k, n]) => (n === 1 ? k : `${n} ${k}`)).join(", ") };
}
for (const c of contracts) {
  const { all, gone, first, counts } = await look(c);
  const short = all.filter((e) => e.lives < target - DAY).map((e) => e.key);
  let cost = 0;
  for (let i = 0; i < short.length; i += BATCH) {
    const keysOf = short.slice(i, i + BATCH);
    const one = (await simulate(keysOf, target, TESTNET.readAccount)).cost;
    work.push({ c, keys: keysOf });
    cost += one;
  }
  total += cost;
  console.log(`${c.name.padEnd(26)} ${c.id.slice(0, 6)}  first expires ${date(first)}  ${short.length ? `${cost.toFixed(2)} XLM for ${short.length} of ${all.length}` : "far enough"}  (${counts}${gone ? `; ${gone} no longer live` : ""})`);
}
console.log(`\n${total.toFixed(2)} XLM in all.`);
if (!send) {
  console.log("Nothing sent. Add --send to pay it.");
  process.exit(0);
}
if (total * HEADROOM > most) throw new Error(`that is more than --most ${most}, so nothing was sent`);

let spent = 0;
async function pay(c: Contract, keys: xdr.LedgerKey[]): Promise<void> {
  const quote = (await simulate(keys, target, TESTNET.readAccount)).cost;
  if (quote * HEADROOM > STEP_MAX) {
    if (keys.length === 1) throw new Error(`${c.name}: one entry costs ${quote.toFixed(0)} XLM now, over the ${STEP_MAX} one transaction may offer`);
    const half = Math.ceil(keys.length / 2);
    await pay(c, keys.slice(0, half));
    return pay(c, keys.slice(half));
  }
  if (spent + quote * HEADROOM > most) throw new Error(`${c.name}: the price rose past --most ${most}; stopped here`);
  const from = await payer(quote * HEADROOM);
  const s = await simulate(keys, target, from.publicKey());
  const before = await spare(from.publicKey());
  const tx = await s.tx();
  tx.sign(from);
  let sent = await server.sendTransaction(tx);
  // the same signed transaction again: it can only land once
  for (let i = 0; sent.status === "TRY_AGAIN_LATER" && i < 8; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    sent = await server.sendTransaction(tx);
  }
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") throw new Error(`${c.name}: testnet refused ${sent.hash}: ${sent.status}`);
  const res = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 });
  if (res.status !== "SUCCESS") throw new Error(`${c.name}: ${sent.hash} ended ${res.status}`);
  const xlm = before - (await spare(from.publicKey()));
  spent += xlm;
  appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), contract: c.name, tx: sent.hash, ledger: res.ledger, entries: keys.length, until: date(target), xlm }) + "\n");
  console.log(`${c.name}: ${keys.length} ${keys.length === 1 ? "entry" : "entries"} to ${date(target)}, ${xlm.toFixed(2)} XLM  ${sent.hash}`);
}
for (const w of work) await pay(w.c, w.keys);

console.log(`\nPaid ${spent.toFixed(2)} XLM. As the ledger has it now:`);
for (const c of contracts) {
  const { all, first } = await look(c);
  console.log(`${c.name.padEnd(26)} ${all.length} entries, all live until ${date(first)}; no write pays a top-up before ${date(first - c.keepDays * DAY)}`);
  if (first < target - 2 * DAY) process.exitCode = 1;
}
