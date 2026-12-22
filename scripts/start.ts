/**
 * `pnpm start`: everything one person needs to play a full round on Stellar
 * testnet, with no keys and no account.
 *
 *   1. runs the sequencer as the UNATTESTED practice venue: the binary CI built
 *      from this source, after checking its hash, or one compiled here
 *   2. starts the web app
 *   3. runs the house trader, a labelled bot to trade against
 *
 * Nothing is sent to Stellar until someone opens a round.
 *
 * Ctrl-C stops all of it. The attested sequencer is not this: it needs an
 * Intel TDX machine (deploy/phala).
 *
 * Environment: LATHRA_WEB_PORT (5180), LATHRA_SEQUENCER_PORT (8790),
 * LATHRA_BUILD=source (compile the sequencer here), LATHRA_SEQUENCER_BIN (your own practice binary),
 * LATHRA_WEB=preview (serve apps/web/dist instead of the dev server).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { SequencerClient, TESTNET, txUrl } from "../packages/sdk/src/index.js";
import { House } from "../apps/house/src/house.js";
import { sequencerBinary } from "./lib/sequencer.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WEB_PORT = Number(process.env.LATHRA_WEB_PORT ?? 5180);
const SEQ_PORT = Number(process.env.LATHRA_SEQUENCER_PORT ?? 8790);
const SEQ_URL = `http://localhost:${SEQ_PORT}`;
const inDocker = process.env.LATHRA_WEB === "preview";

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

const portFree = (port: number) =>
  new Promise<boolean>((ok) => {
    const s = createServer()
      .once("error", () => ok(false))
      .once("listening", () => s.close(() => ok(true)))
      .listen(port);
  });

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
  for (const [port, name] of [[WEB_PORT, "LATHRA_WEB_PORT"], [SEQ_PORT, "LATHRA_SEQUENCER_PORT"]] as const) {
    if (!(await portFree(port))) throw new Error(`port ${port} is in use; set ${name} to another one`);
  }
  const house = Keypair.random();
  const seq = new SequencerClient(SEQ_URL);
  const venue = async () => {
    const bin = await sequencerBinary();
    // it reads its contract as it starts, and Stellar's public RPC turns readers away when it is busy
    let tries = 0;
    const launch = () =>
      run("sequencer", bin, ["--unattested-dev"], ROOT, {
        PORT: String(SEQ_PORT),
        LATHRA_HOUSE: house.publicKey(),
        ...(inDocker ? { LATHRA_BIND: "0.0.0.0" } : {}),
      }, (said) => {
        if (!/RPC error|error sending request/i.test(said) || ++tries > 12) return false;
        if (tries === 1) console.log("Stellar's public RPC is busy. Trying again...");
        setTimeout(() => !stopping.signal.aborted && launch(), 3000);
        return true;
      });
    launch();
    await until("The sequencer", "sequencer", async () => (await seq.status()).ready, 60);
  };
  const web = async () => {
    const vite = `${ROOT}apps/web/node_modules/vite/bin/vite.js`;
    // by number: "localhost" is ::1 to Vite and 127.0.0.1 to Node's fetch on some Linux machines, and a browser tries both
    const mode = inDocker ? ["preview", "--host", "0.0.0.0"] : ["dev", "--host", "127.0.0.1"];
    run("web app", process.execPath, [vite, ...mode, "--port", String(WEB_PORT), "--strictPort"], `${ROOT}apps/web`, { VITE_SEQUENCER_URL: SEQ_URL });
    await until("The web app", "web app", async () => (await fetch(`http://127.0.0.1:${WEB_PORT}`)).ok, 40);
  };
  console.log("Starting the sequencer and the web app...");
  await Promise.all([venue(), web()]);
  if (stopping.signal.aborted) return;

  const player = await House.open({
    kp: house,
    sequencerUrl: SEQ_URL,
    signal: stopping.signal,
    log: (l) => console.log(`  ${l}`),
    onTx: (label, tx) => console.log(`  ${label}\n    ${txUrl(TESTNET, tx)}`),
  });
  if (stopping.signal.aborted) return;
  console.log(`
  Lathra is running:  http://localhost:${WEB_PORT}/trade

  UNATTESTED PRACTICE VENUE. Real matching, real testnet USDC, real settlement,
  but this computer runs the sequencer, so whoever runs it can read the orders.
  You trade against the house, a bot: ${house.publicKey()}

  Ctrl-C stops everything.
`);
  await player.run();
}

main()
  .catch((e: Error) => stop(1, e.message))
  .finally(() => process.exitCode ??= exitCode);
