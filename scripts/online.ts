/**
 * The practice venue on a public server: the sequencer, several bots, and the gate in front with limits (deploy/practice).
 * Unattested, like `pnpm start`: whoever runs this can read the orders.
 *
 * Every start makes new keys, for the sequencer and for the bots. They are only in memory, never on a disk or in a log. A new
 * sequencer key is registered on the practice contract by the first visitor's page; a key counts for 24 hours there.
 *
 * It ends itself when nobody plays and it is a day old or has had many rounds, or when a part of it breaks, and Docker starts it
 * anew: the sequencer keeps every round in memory, and a new bot has new test money. Only the apps people handed in stay.
 *
 * Environment: PORT (8790), LATHRA_SEQUENCER_BIN, LATHRA_ORIGIN (the page that may use it), LATHRA_COMMIT, LATHRA_BOTS (4),
 * LATHRA_APPS_DIR (where the apps people hand in stay; without it they are gone after a start).
 * `kill -USR2`: takes no new rounds, so that it can be replaced when /health says `playing: 0`.
 */
import { spawn } from "node:child_process";
import { Keypair } from "@stellar/stellar-sdk";
import { SequencerClient } from "../packages/sdk/src/index.js";
import { Gate, PUBLIC } from "../apps/house/src/gate.js";
import { House } from "../apps/house/src/house.js";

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
/** for the hour in which the page changes: people whose tab has the old one can finish */
const old = !!process.env.LATHRA_OLD_SDK;
const say = (line: string) => console.log(`${new Date().toISOString().slice(0, 19)}Z ${line}`);

const stopping = new AbortController();
const apps = process.env.LATHRA_APPS_DIR;
const sequencer = spawn(bin, ["--unattested-dev"], { env: { PATH: process.env.PATH, PORT: String(INSIDE), LATHRA_BIND: "127.0.0.1", RUST_LOG: "warn", ...(old && { LATHRA_OLD_SDK: "1" }), ...(apps && { LATHRA_APPS_DIR: apps }) }, stdio: ["ignore", "inherit", "inherit"] });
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
  const bots: House[] = [];
  const gate = new Gate({ port: INSIDE, bots, origin: (o) => o === page, limits: { ...PUBLIC, seats: Number(process.env.LATHRA_SEATS ?? PUBLIC.seats) }, commit: process.env.LATHRA_COMMIT, old });
  const names = Array.from({ length: Number(process.env.LATHRA_BOTS ?? 4) }, (_, i) => `bot ${i + 1}`);
  bots.push(...(await Promise.all(names.map((name) => House.open({
    kp: Keypair.random(), sequencerUrl: inside.url, markets: gate.markets, sessions: gate.sessions, signal: stopping.signal,
    log: (l) => say(`${name}: ${l}`),
    onTx: (label, tx) => say(`${name}: ${label} ${tx}`),
  })))));
  await gate.listen(Number(process.env.PORT ?? 8790), "0.0.0.0");
  say(`Lathra's practice venue is open for ${page}, with ${bots.length} bots. Not attested.`);
  process.on("SIGUSR2", () => ((gate.draining = true), say("no new rounds from now on")));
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
    quiet = gate.playing === 0 && bots.every((b) => b.idle) ? quiet + 1 : 0;
    const old = Date.now() - gate.since > 20 * HOUR || gate.made >= 300 || process.memoryUsage.rss() > 170e6;
    if (quiet > 2 && old && !gate.draining) stop(0, `starting anew after ${gate.made} rounds`);
  }, 20_000).unref();
  await Promise.all(bots.map((b) => b.run()));
}
main().catch((e: Error) => stop(1, e.message));
