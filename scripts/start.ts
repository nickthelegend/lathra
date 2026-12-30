/**
 * `pnpm start`: everything one person needs to play every app on Stellar
 * testnet, with no keys and no account.
 *
 *   1. runs the sequencer as the UNATTESTED practice venue: the binary CI built
 *      from this source, after checking its hash, or one compiled here
 *   2. puts the gate in front of it (apps/house/src/gate.ts): a trader's orders are for them and for you, its operator
 *   3. starts the web app
 *   4. runs three labelled bots to play against: one of them trades, all of them bid
 *
 * One thing isn't made here: the contract for random numbers takes the proofs of one key only, and Lathra's public server has it.
 * Questions about them (`/vrf`) go there, unless LATHRA_VRF_KEY_FILE names a key of your own (docs/VRF.md).
 *
 * `pnpm start:encrypted` is the same with a server that keeps every account of Private perps encrypted and calculates on it (TFHE).
 * A match then takes seconds instead of a moment (25 s on an Apple M4), and the trading page shows what the server holds meanwhile.
 *
 * Nothing is sent to Stellar until someone opens a round.
 *
 * Ctrl-C stops all of it. The attested sequencer is not this: it needs an
 * Intel TDX machine (deploy/phala).
 *
 * Environment: LATHRA_WEB_PORT (5180), LATHRA_SEQUENCER_PORT (8790): each, or the next one no other app has,
 * LATHRA_BUILD=source (compile the sequencer here), LATHRA_SEQUENCER_BIN (your own practice binary),
 * LATHRA_WEB=preview (serve apps/web/dist instead of the dev server).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { PUBLIC_SERVER, SequencerClient, TESTNET, txUrl } from "../packages/sdk/src/index.js";
import { Gate } from "../apps/house/src/gate.js";
import { practicePayouts } from "../apps/house/src/payouts.js";
import { House } from "../apps/house/src/house.js";
import { freePort } from "./lib/port.js";
import { sequencerBinary } from "./lib/sequencer.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const inDocker = process.env.LATHRA_WEB === "preview";
const encrypted = process.argv.includes("--encrypted");

const children: ChildProcess[] = [];
const stopping = new AbortController();
let exitCode = 0;

function stop(code = 0, why?: string) {
  if (stopping.signal.aborted) return;
  exitCode = code;
  console.log(why ? `\n${why}` : "\nStopping.");
  stopping.abort();
  for (const c of children) c.kill("SIGTERM");
  // a child that ignores SIGTERM must not keep the terminal
  setTimeout(() => process.exit(exitCode), 3000).unref();
}
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
process.on("SIGHUP", () => stop());

/** `again` may answer an exit by starting it once more. */
function run(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}, again?: (said: string) => boolean) {
  // own process group: Ctrl-C reaches only this script, which then stops its children in order
  const c = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  children.push(c);
  const tail: string[] = [];
  said.set(name, tail);
  const keep = (b: Buffer) => tail.push(...b.toString().split("\n").filter(Boolean)) && tail.splice(0, tail.length - 15);
  c.stdout!.on("data", keep);
  c.stderr!.on("data", keep);
  c.on("exit", (code) => {
    if (stopping.signal.aborted || again?.(tail.join("\n"))) return;
    stop(1, `${name} stopped (exit ${code}):\n${tail.join("\n")}`);
  });
  c.on("error", (e) => stop(1, `${name} could not start: ${e.message}`));
  return c;
}

/** The port for `what`: the one asked for, or the next free one. A container publishes only the ports it was given. */
async function portFor(what: string, name: string, usual: number): Promise<number> {
  const asked = Number(process.env[name] ?? usual);
  const port = await freePort(asked, inDocker ? 0 : 20);
  if (port === undefined) throw new Error(`${inDocker ? `Port ${asked} is` : `Ports ${asked} to ${asked + 20} are all`} taken. Set ${name} to a free one.`);
  if (port !== asked) console.log(`Port ${asked} is taken by another app, so ${what} uses ${port}.`);
  return port;
}

/** What each program printed last, for when it does not come up. */
const said = new Map<string, string[]>();
async function until(what: string, name: string, ok: () => Promise<boolean>, seconds: number) {
  for (let i = 0; i < seconds * 2; i++) {
    if (stopping.signal.aborted) return;
    if (await ok().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error([`${what} did not come up within ${seconds} s. The last thing it said:`, ...(said.get(name) ?? ["(nothing)"])].join("\n"));
}

async function main() {
  const webPort = await portFor("the web app", "LATHRA_WEB_PORT", 5180);
  const sequencerPort = await portFor("the sequencer", "LATHRA_SEQUENCER_PORT", 8790);
  const sequencerUrl = `http://localhost:${sequencerPort}`;
  // the gate has the port people know; the sequencer behind it is for this computer only
  const inside = await freePort(sequencerPort + 1000, 200);
  if (inside === undefined) throw new Error(`Ports ${sequencerPort + 1000} to ${sequencerPort + 1200} are all taken.`);
  const keys = [Keypair.random(), Keypair.random(), Keypair.random()];
  const seq = new SequencerClient(`http://127.0.0.1:${inside}`);
  const bots: House[] = [];
  const prover = process.env.LATHRA_VRF_KEY_FILE ? undefined : PUBLIC_SERVER;
  const gate = new Gate({
    url: seq.url,
    prover,
    remember: practicePayouts(`${ROOT}target/payouts-${sequencerPort}`, stopping.signal, console.log).remember,
    bots: keys.map((k, i) => ({ address: k.publicKey(), get trouble() { return bots[i]?.trouble ?? false; } })),
    // a web app on this computer, on whatever port
    origin: (o) => /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o),
  });
  const venue = async () => {
    const bin = await sequencerBinary(encrypted);
    // it reads its contract as it starts, and Stellar's public RPC turns readers away when it is busy
    let tries = 0;
    const launch = () =>
      run("sequencer", bin, ["--unattested-dev"], ROOT, {
        PORT: String(inside),
        LATHRA_BIND: "127.0.0.1",
        // one player on their own computer: no need to let it rest between two matches
        ...(encrypted && { LATHRA_BATCH_SECS: process.env.LATHRA_BATCH_SECS ?? "6" }),
      }, (said) => {
        if (!/RPC error|error sending request/i.test(said) || ++tries > 12) return false;
        if (tries === 1) console.log("Stellar's public RPC is busy. Trying again...");
        setTimeout(() => !stopping.signal.aborted && launch(), 3000);
        return true;
      });
    launch();
    await until("The sequencer", "sequencer", async () => (await seq.status()).ready, 60);
    await gate.listen(sequencerPort, inDocker ? "0.0.0.0" : "127.0.0.1");
  };
  const web = async () => {
    const vite = `${ROOT}apps/web/node_modules/vite/bin/vite.js`;
    // by number: "localhost" is ::1 to Vite and 127.0.0.1 to Node's fetch on some Linux machines, and a browser tries both
    const mode = inDocker ? ["preview", "--host", "0.0.0.0"] : ["dev", "--host", "127.0.0.1"];
    run("web app", process.execPath, [vite, ...mode, "--port", String(webPort), "--strictPort"], `${ROOT}apps/web`, { VITE_SEQUENCER_URL: sequencerUrl });
    await until("The web app", "web app", async () => (await fetch(`http://127.0.0.1:${webPort}`)).ok, 40);
  };
  console.log("Starting the sequencer and the web app...");
  await Promise.all([venue(), web()]);
  if (stopping.signal.aborted) return;

  for (const [i, kp] of keys.entries()) {
    bots.push(await House.open({
      kp,
      sequencerUrl: seq.url,
      markets: gate.markets,
      sessions: gate.sessions,
      signal: stopping.signal,
      log: (l) => console.log(`  bot ${i + 1}: ${l}`),
      onTx: (label, tx) => console.log(`  bot ${i + 1}: ${label}\n    ${txUrl(TESTNET, tx)}`),
    }));
  }
  if (stopping.signal.aborted) return;
  console.log(`
  Lathra is running:  http://localhost:${webPort}
  For your own code:  ${sequencerUrl}  (docs/SDK.md)

  UNATTESTED PRACTICE VENUE. Real rules, real testnet stakes, real settlement,
  but this computer runs the server, so whoever runs it can read every message.
${encrypted ? "  Accounts are encrypted while it calculates. The key is in the same program.\n" : ""}${prover ? "  Only random numbers come from our public server: the contract takes the proofs of its key.\n" : ""}  You play against bots:
${keys.map((k) => `    ${k.publicKey()}`).join("\n")}

  Ctrl-C stops everything.
`);
  await Promise.all(bots.map((b) => b.run()));
}

main()
  .catch((e: Error) => stop(1, e.message))
  .finally(() => process.exitCode ??= exitCode);
