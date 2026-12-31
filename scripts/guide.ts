/**
 * Follows docs/BUILD.md from an empty folder, word for word: every `sh` block is run, every block with a file name is written to that file,
 * and `hands@…` is the address that the last deploy printed.
 *   pnpm test:guide            as a stranger would, with the released version and Lathra's public server
 *   pnpm test:guide --local    with this checkout in place of the release and of the public server
 * It plays two real games on Stellar testnet: one on that server, one on a server of its own.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sequencerBinary } from "./lib/sequencer.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const local = process.argv.includes("--local");
const from = mkdtempSync(join(tmpdir(), "lathra-guide-"));
const env = { ...process.env };
const servers: ChildProcess[] = [];
const began = Date.now();
const say = (line: string) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${line}`);

/** The guide's own words, with the release swapped for this checkout when asked to. */
function here(command: string): string {
  if (!local) return command;
  const crate = /^cargo add (lathra-app|lathra-sequencer)/.exec(command)?.[1];
  if (crate) return command.replace(/--git \S+ --tag \S+/, `--path "${ROOT}crates/${crate.slice(7)}"`);
  return command.startsWith("npm install") ? command.replace("@lathra/sdk", () => `"${pack()}"`) : command;
}
function pack(): string {
  const to = join(from, "pack");
  mkdirSync(to, { recursive: true });
  for (const args of [["run", "build"], ["pack", "--pack-destination", to]]) {
    const r = spawnSync("pnpm", ["--filter", "@lathra/sdk", ...args], { cwd: ROOT, encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stdout + r.stderr);
  }
  return join(to, readdirSync(to).find((f) => f.endsWith(".tgz"))!);
}

async function follow(text: string) {
  let at = join(from, "guide");
  let address = "";
  mkdirSync(at);
  for (const [, info, body] of text.matchAll(/^```(.*)\n([\s\S]*?)^```$/gm)) {
    const [kind, file] = info.split(" ");
    if (file) {
      mkdirSync(dirname(join(at, file)), { recursive: true });
      writeFileSync(join(at, file), body);
      say(`wrote ${file}, ${body.trim().split("\n").length} lines`);
    } else if (kind === "sh") {
      for (const line of body.trim().split("\n")) {
        const command = here(line).replace("hands@…", address);
        say(`$ ${command}`);
        const file = /^npx lathra deploy (\S+)$/.exec(command)?.[1];
        if (file && readFileSync(join(at, file)).includes(homedir())) throw new Error(`${file} names this computer's home folder`);
        const set = /^export (\w+)=(\S+)$/.exec(command);
        if (line.startsWith("cd ")) at = join(at, line.slice(3));
        else if (set) env[set[1]] = set[2];
        else if (command.startsWith("cargo run")) await serve(command, at, /listening on 127\.0\.0\.1:8790/);
        else address = /^hands@[0-9a-f]{64}$/m.exec(await run(command, at))?.[0] ?? address;
      }
    }
  }
}
const run = (command: string, cwd: string) =>
  new Promise<string>((ok, no) => {
    const c = spawn(command, { cwd, env, shell: true, stdio: ["ignore", "pipe", "inherit"] });
    let said = "";
    c.stdout.on("data", (b: Buffer) => ((said += b), process.stdout.write(b)));
    c.on("close", (code) => (code ? no(new Error(`${command}: exit ${code}`)) : ok(said)));
  });
const serve = (command: string, cwd: string, ready: RegExp, more: object = {}) =>
  new Promise<void>((ok, no) => {
    const server = spawn(command, { cwd, env: { ...env, ...more }, shell: true, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    servers.push(server);
    let said = "";
    for (const s of [server.stdout!, server.stderr!]) s.on("data", (b: Buffer) => ready.test((said += b)) && ok());
    server.on("exit", (code) => no(new Error(`the server stopped (exit ${code}):\n${said.slice(-3000)}`)));
  });

async function main() {
  if (local) {
    // as the public one runs (deploy/practice), limits and all
    const more = { LATHRA_SEQUENCER_BIN: await sequencerBinary(), LATHRA_ORIGIN: "http://localhost", LATHRA_BOTS: "0", LATHRA_INSIDE_PORT: "8796", PORT: "8795", LATHRA_APPS_DIR: join(from, "apps") };
    await serve("pnpm exec tsx scripts/online.ts", ROOT, /practice venue is open/, more);
    env.LATHRA_SERVER = "http://localhost:8795";
    say("a server from this checkout is open");
  }
  await follow(readFileSync(`${ROOT}docs/BUILD.md`, "utf8"));
  say("done");
}
main()
  .catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const s of servers) if (s.pid && s.exitCode === null) process.kill(-s.pid, "SIGTERM");
    rmSync(from, { recursive: true, force: true });
    setTimeout(() => process.exit(), 1000).unref();
  });
