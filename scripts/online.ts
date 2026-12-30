/**
 * The practice venue on a public server: the sequencer, several bots, and the gate in front with limits (deploy/practice).
 * Unattested, like `pnpm start`: whoever runs this can read the orders.
 *
 * Every start makes new keys, for the sequencer and for the bots. They are only in memory, never on a disk or in a log. A new
 * sequencer key is registered on the practice contract by the first visitor's page; a key counts for 24 hours there.
 *
 * It ends itself when nobody plays and it is a day old or has had many rounds, or when a part of it breaks, and Docker starts it
 * anew: the sequencer keeps every round in memory, and a new bot has new test money. Handed-in apps and pending public payouts stay.
 *
 * With LATHRA_MACHINE, the https address of a secure machine (docs/PHALA.md), new players are sent there while it runs, and play here
 * otherwise. Nothing has to be done when it stops (apps/house/src/machine.ts).
 *
 * With LATHRA_PERPS_ONLY it is the second server beside that one (deploy/practice): private perps on encrypted accounts, one round at a
 * time, with an engine that has the feature `fhe`. It plays one round itself after every new version, against its own bot, for everybody
 * to watch (LATHRA_RECORDING: the file, which the first server reads), and takes no new rounds while its neighbour on the same computer
 * is late (LATHRA_NEIGHBOUR, apps/house/src/neighbour.ts).
 *
 * Environment: PORT (8790), LATHRA_SEQUENCER_BIN, LATHRA_ORIGIN (the page that may use it), LATHRA_COMMIT, LATHRA_BOTS (4), LATHRA_MACHINE,
 * LATHRA_APPS_DIR (where the apps people hand in stay; without it they are gone after a start, and a secure machine gets none),
 * LATHRA_VRF_KEY_FILE and LATHRA_VRF_PAYER_FILE (random numbers, docs/VRF.md: both files belong to this user alone, mode 600; the second
 * server never passes them on), LATHRA_ENCRYPTED (the path of the second server on the first one's address), LATHRA_NET (another Stellar
 * network than testnet: a file, for the rehearsal).
 * `kill -USR2`: takes no new rounds, so that it can be replaced when /health says `playing: 0`.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { Config, Keypair } from "@stellar/stellar-sdk";
import { SequencerClient, type LathraNetwork } from "../packages/sdk/src/index.js";
import { Gate, PUBLIC, type GateOptions } from "../apps/house/src/gate.js";
import { practicePayouts } from "../apps/house/src/payouts.js";
import { House } from "../apps/house/src/house.js";
import { beside } from "../apps/house/src/machine.js";
import { neighbour } from "../apps/house/src/neighbour.js";
import { keepRecorded } from "../apps/house/src/record.js";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`Setup required: ${name}`);
  return v;
};
const HOUR = 3_600_000;
/** The sequencer's port, reached inside the container only. */
const INSIDE = Number(process.env.LATHRA_INSIDE_PORT ?? 8791);
const bin = need("LATHRA_SEQUENCER_BIN");
const page = need("LATHRA_ORIGIN");
const commit = process.env.LATHRA_COMMIT;
const net = process.env.LATHRA_NET ? (JSON.parse(readFileSync(process.env.LATHRA_NET, "utf8")) as LathraNetwork) : undefined;
if (net) Config.setAllowHttp(true); // the rehearsal's network is on this computer
const elsewhere = net && {
  LATHRA_PRACTICE_HUB: net.practiceHub, LATHRA_BEACON: net.beacon, LATHRA_RPC_URL: net.rpcUrl, LATHRA_NETWORK_PASSPHRASE: net.passphrase,
  LATHRA_READ_ACCOUNT: net.readAccount, LATHRA_TOKEN: net.usdcToken, LATHRA_ORACLE: net.oracle,
};
/** for the hour in which the page changes: people whose tab has the old one can finish */
const old = !!process.env.LATHRA_OLD_SDK;
/** the server with encrypted accounts: one round of perps at a time, and nothing else */
const perpsOnly = !!process.env.LATHRA_PERPS_ONLY;
const recording = process.env.LATHRA_RECORDING || undefined;
const say = (line: string) => console.log(`${new Date().toISOString().slice(0, 19)}Z ${line}`);

const stopping = new AbortController();
const apps = process.env.LATHRA_APPS_DIR;
/** Names of files and a sum, handed on as they are. Without the first two the server says "Setup required" to whoever wants a random number. */
const random = perpsOnly ? {} : Object.fromEntries(["LATHRA_VRF_KEY_FILE", "LATHRA_VRF_PAYER_FILE", "LATHRA_VRF_DAILY_XLM", "LATHRA_VRF"].flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])));
/** how long its rounds last, and how many processors it takes: handed on if somebody set them */
const terms = Object.fromEntries(["LATHRA_BATCH_SECS", "LATHRA_TIMEOUT_SECS", "LATHRA_SETTLE_SECS", "RAYON_NUM_THREADS"].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : [])));
const sequencer = spawn(bin, ["--unattested-dev"], { env: { PATH: process.env.PATH, PORT: String(INSIDE), LATHRA_BIND: "127.0.0.1", RUST_LOG: "warn", ...terms, ...random, ...(old && { LATHRA_OLD_SDK: "1" }), ...(apps && { LATHRA_APPS_DIR: apps }), ...elsewhere }, stdio: ["ignore", "inherit", "inherit"] });
function stop(code: number, why: string) {
  if (stopping.signal.aborted) return;
  say(why);
  stopping.abort();
  sequencer.kill("SIGTERM");
  setTimeout(() => process.exit(code), 500);
}
sequencer.on("exit", (code) => stop(1, `the sequencer stopped (exit ${code})`));
sequencer.on("error", (e) => stop(1, `the sequencer could not start: ${e.message}`));
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => stop(0, `stopping: ${s}`));

async function main() {
  const inside = new SequencerClient(`http://127.0.0.1:${INSIDE}`);
  for (let i = 0; !(await inside.status().then((s) => s.ready, () => false)); i++) {
    if (i === 120) throw new Error("the sequencer did not come up within a minute");
    await new Promise((r) => setTimeout(r, 500));
  }
  const open = (url: string, bots: House[], more: Partial<GateOptions>) =>
    new Gate({ url, bots, net, origin: (o) => o === page, limits: { ...PUBLIC, seats: Number(process.env.LATHRA_SEATS ?? PUBLIC.seats) }, commit, ...more });
  const seat = (url: string, at: Gate, names: string, signal: AbortSignal) =>
    Promise.all(Array.from({ length: Number(process.env.LATHRA_BOTS ?? 4) }, (_, i) => `${names} ${i + 1}`).map((name) => House.open({
      kp: Keypair.random(), sequencerUrl: url, net, markets: at.markets, sessions: at.sessions, signal,
      log: (l) => say(`${name}: ${l}`),
      onTx: (label, tx) => say(`${name}: ${label} ${tx}`),
    })));
  const near = process.env.LATHRA_NEIGHBOUR;
  const wait = near ? neighbour({ url: near, signal: stopping.signal, say }) : undefined;
  const address = process.env.LATHRA_MACHINE?.replace(/\/$/, "");
  const [bots, there]: House[][] = [[], []];
  const machine = address ? open(address, there, { apps }) : undefined;
  const dir = process.env.LATHRA_PAYOUTS_DIR ?? "target/payouts";
  const payouts = perpsOnly || net ? undefined : practicePayouts(dir, stopping.signal, say);
  const gate = open(inside.url, bots, { remember: payouts?.remember, machine, old, perpsOnly, wait, recording, encrypted: process.env.LATHRA_ENCRYPTED || undefined });
  bots.push(...(await seat(inside.url, gate, "bot", stopping.signal)));
  const port = Number(process.env.PORT ?? 8790);
  await gate.listen(port, "0.0.0.0");
  say(`Lathra's practice venue is open for ${page}, with ${bots.length} bots${perpsOnly ? ", for private perps on encrypted accounts" : ""}. Not attested.`);
  if (perpsOnly && recording) void keepRecorded(recording, { url: `http://127.0.0.1:${port}`, net, commit, say, signal: stopping.signal, free: () => !gate.playing && !gate.draining && !wait?.() });
  if (address && machine) void beside({ url: address, net, gate: machine, bots: there, seat: (signal) => seat(address, machine, "bot at the machine", signal), say, signal: stopping.signal }).catch((e: Error) => say(`machine: ${e.message}`));
  process.on("SIGUSR2", () => {
    for (const g of [gate, machine]) if (g) g.draining = true;
    say("no new rounds from now on");
  });
  let quiet = 0;
  let silent = 0;
  let wrong: string | null = null;
  setInterval(async () => {
    const h = await gate.health();
    if (h.why !== wrong) say(h.why ? `not well: ${h.why}` : "well again");
    wrong = h.why;
    // one that hangs does not exit, so nothing else would start it again
    silent = h.sequencer ? 0 : silent + 1;
    if (silent > 2) return stop(1, "starting anew: no answer from the sequencer for a minute");
    quiet = h.playing === 0 && (payouts?.idle ?? true) && [...bots, ...there].every((b) => b.idle) ? quiet + 1 : 0;
    const old = Date.now() - gate.since > 20 * HOUR || gate.made >= 300 || process.memoryUsage.rss() > 170e6;
    if (quiet > 2 && old && !gate.draining) stop(0, `starting anew after ${gate.made} rounds`);
  }, 20_000).unref();
  await Promise.all(bots.map((b) => b.run()));
}
main().catch((e: Error) => stop(1, e.message));
