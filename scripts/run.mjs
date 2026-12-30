/**
 * `pnpm start`, `pnpm verify` and the server for AI agents come through here, so that each works as the first command after `git clone`:
 * it installs the packages when they are missing or the lock file changed, then runs scripts/<name>.ts in this process.
 * Plain Node, because nothing is installed yet.
 */
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const name = process.argv[2];
const fail = (why) => {
  console.error(`\n${why}`);
  process.exit(1);
};

if (Number(process.versions.node.split(".")[0]) < 22) fail(`Setup required: Lathra needs Node 22 or newer, and this is ${process.version}. Get it from https://nodejs.org`);

const changed = (file) => (existsSync(ROOT + file) ? statSync(ROOT + file).mtimeMs : 0);
if (changed("node_modules/.modules.yaml") < changed("pnpm-lock.yaml")) {
  console.error("Installing the packages. This happens once."); // not to stdout: an AI agent reads that one (scripts/mcp.ts)
  const args = ["install", "--frozen-lockfile", "--reporter=append-only"];
  // pnpm tells its scripts where it is; Corepack and `npm install -g` both give a .cjs that Node runs
  const self = process.env.npm_execpath;
  const [cmd, first] = self && /pnpm\.c?js$/.test(self) ? [process.execPath, [self]] : ["pnpm", []];
  const r = spawnSync(cmd, [...first, ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.error) fail("Setup required: pnpm installs the packages. Get it with: npm install -g pnpm@10");
  if (r.status !== 0) fail(`The packages did not install:\n${`${r.stdout}${r.stderr}`.trim().split("\n").slice(-20).join("\n")}`);
}

(await import("tsx/esm/api")).register();
await import(`./${name}.ts`);
