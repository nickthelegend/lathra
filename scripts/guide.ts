/**
 * Follows docs/BUILD.md from an empty folder, word for word: every `sh` block is run, every block with a file name is written to that file.
 *   pnpm test:guide            as a stranger would, with the released version
 *   pnpm test:guide --local    with this checkout in place of the release
 * It plays one real game on Stellar testnet.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const local = process.argv.includes("--local");
const [, rules, players] = readFileSync(`${ROOT}docs/BUILD.md`, "utf8").split(/^## [12]\. .*$/m);
const from = mkdtempSync(join(tmpdir(), "lathra-guide-"));
const began = Date.now();
const say = (line: string) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${line}`);

/** The guide's own words, with the release swapped for this checkout when asked to. */
function here(command: string): string {
  if (!local) return command;
  if (command.startsWith("cargo add")) return `cargo add lathra-sequencer --rename lathra --path "${ROOT}crates/sequencer" --no-default-features --features practice`;
  return command.replace(/https:\S+\.tgz/, `"${pack()}"`);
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

let server: ChildProcess | undefined;
async function follow(text: string, start: string) {
  let at = start;
  mkdirSync(at, { recursive: true });
  for (const [, info, body] of text.matchAll(/^```(.*)\n([\s\S]*?)^```$/gm)) {
    const [kind, file] = info.split(" ");
    if (file) {
      mkdirSync(dirname(join(at, file)), { recursive: true });
      writeFileSync(join(at, file), body);
      say(`wrote ${file}, ${body.trim().split("\n").length} lines`);
    } else if (kind === "sh") {
      for (const line of body.trim().split("\n")) {
        if (line.startsWith("cd ")) {
          at = join(at, line.slice(3));
          continue;
        }
        const command = here(line);
        say(`$ ${command}`);
        if (command.startsWith("cargo run")) await serve(command, at);
        else await run(command, at);
      }
    }
  }
}
const run = (command: string, cwd: string) =>
  new Promise<void>((ok, no) => {
    const c = spawn(command, { cwd, shell: true, stdio: ["ignore", "inherit", "inherit"] });
    c.on("exit", (code) => (code ? no(new Error(`${command}: exit ${code}`)) : ok()));
  });
const serve = (command: string, cwd: string) =>
  new Promise<void>((ok, no) => {
    server = spawn(command, { cwd, shell: true, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    for (const s of [server.stdout!, server.stderr!]) s.on("data", (b: Buffer) => /listening on 127\.0\.0\.1:8790/.test((said += b)) && ok());
    server.on("exit", (code) => no(new Error(`the server stopped (exit ${code}):\n${said.slice(-3000)}`)));
  });

async function main() {
  await follow(rules, join(from, "one"));
  say("the server is ready");
  await follow(players, join(from, "two"));
  say("done");
}
main()
  .catch((e: Error) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => {
    if (server?.pid) process.kill(-server.pid, "SIGTERM");
    rmSync(from, { recursive: true, force: true });
    setTimeout(() => process.exit(), 1000).unref();
  });
