/**
 * `pnpm start`: everything one person needs to play a full round on Stellar
 * testnet, with no keys and no account.
 *
 *   1. builds and runs the sequencer as the UNATTESTED practice venue
 *   2. starts the web app
 *   3. runs the house trader, a labelled bot to trade against
 *
 * Ctrl-C stops all of it. The attested sequencer is not this: it needs an
 * Intel TDX machine (deploy/phala).
 *
 * Environment: LATHRA_WEB_PORT (5180), LATHRA_SEQUENCER_PORT (8790),
 * LATHRA_SEQUENCER_BIN (a prebuilt practice binary, skips cargo),
 * LATHRA_WEB=preview (serve apps/web/dist instead of the dev server).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { SequencerClient, TESTNET, friendbot, txUrl } from "../packages/sdk/src/index.js";
import { House } from "../apps/house/src/house.js";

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

function run(name: string, cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = {}) {
  // own process group: Ctrl-C reaches only this script, which then stops its children in order
  const c = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  children.push(c);
  const tail: string[] = [];
  const keep = (b: Buffer) => tail.push(...b.toString().split("\n").filter(Boolean)) && tail.splice(0, tail.length - 15);
  c.stdout!.on("data", keep);
  c.stderr!.on("data", keep);
  c.on("exit", (code) => {
    if (!stopping.signal.aborted) stop(1, `${name} stopped (exit ${code}):\n${tail.join("\n")}`);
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

async function until(what: string, ok: () => Promise<boolean>, seconds: number) {
  for (let i = 0; i < seconds * 2; i++) {
    if (stopping.signal.aborted) return;
    if (await ok().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${what} did not come up within ${seconds} s`);
}

function sequencerBinary(): string {
  if (process.env.LATHRA_SEQUENCER_BIN) return process.env.LATHRA_SEQUENCER_BIN;
  if (spawnSync("cargo", ["--version"]).status !== 0) {
    throw new Error("Setup required: Rust builds the sequencer. Install it from https://rustup.rs, or run `docker compose up` instead.");
  }
  console.log("Building the sequencer (the first time takes about two minutes)...");
  const args = ["build", "--locked", "--profile", "practice", "-p", "lathra-sequencer", "--bin", "lathra-sequencer", "--no-default-features", "--features", "practice"];
  const cwd = `${ROOT}crates`;
  if (spawnSync("cargo", args, { cwd, stdio: "inherit" }).status !== 0) throw new Error("the sequencer did not build");
  const meta = spawnSync("cargo", ["metadata", "--format-version", "1", "--no-deps"], { cwd, encoding: "utf8", maxBuffer: 1 << 26 });
  return `${(JSON.parse(meta.stdout) as { target_directory: string }).target_directory}/practice/lathra-sequencer`;
}

async function main() {
  for (const [port, name] of [[WEB_PORT, "LATHRA_WEB_PORT"], [SEQ_PORT, "LATHRA_SEQUENCER_PORT"]] as const) {
    if (!(await portFree(port))) throw new Error(`port ${port} is in use; set ${name} to another one`);
  }
  const bin = sequencerBinary();
  const house = Keypair.random();
  run("sequencer", bin, ["--unattested-dev"], ROOT, {
    PORT: String(SEQ_PORT),
    LATHRA_HOUSE: house.publicKey(),
    ...(inDocker ? { LATHRA_BIND: "0.0.0.0" } : {}),
  });
  const seq = new SequencerClient(SEQ_URL);
  await until("the sequencer", async () => (await seq.status()).ready, 40);
  if (stopping.signal.aborted) return;

  const vite = `${ROOT}apps/web/node_modules/vite/bin/vite.js`;
  const mode = inDocker ? ["preview", "--host", "0.0.0.0"] : ["dev"];
  run("web app", process.execPath, [vite, ...mode, "--port", String(WEB_PORT), "--strictPort"], `${ROOT}apps/web`, { VITE_SEQUENCER_URL: SEQ_URL });
  await until("the web app", async () => (await fetch(`http://localhost:${WEB_PORT}`)).ok, 40);

  console.log("Funding the house trader on testnet...");
  await friendbot(TESTNET, house.publicKey());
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
