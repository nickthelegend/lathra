/**
 * Two programs of this repository as the files a server takes: docs/BUILD.md's (public/hands.wasm, which the tests hand in) and
 * examples/tender (public/tender.wasm, which the page hands in and plays).
 *   pnpm example           compiles them and says whether the files are still those programs
 *   pnpm example --write   and replaces the files
 * CI does the first. The bytes are the same for the same compiler on the same system; the files are the ones that Linux makes (the workflow
 * keeps them when they differ).
 */
import { appAddress } from "../packages/sdk/src/index.js";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(`${ROOT}${path}`, "utf8");
const PROGRAMS = {
  hands: () => /^```rust src\/lib\.rs\n([\s\S]*?)^```$/m.exec(read("docs/BUILD.md"))![1],
  tender: () => read("examples/tender/src/lib.rs"),
};
// a wasm names the source files it was made from, and nobody needs to know whose computer that was
const paths = [[ROOT.slice(0, -1), "/lathra"], [process.env.CARGO_HOME ?? `${homedir()}/.cargo`, "/cargo"]];
const flags = paths.map(([own, said]) => `--remap-path-prefix=${own}=${said}`).join("\x1f");

for (const [name, program] of Object.entries(PROGRAMS)) {
  const at = `${ROOT}target/${name}`, file = `${ROOT}apps/web/public/${name}.wasm`;
  mkdirSync(`${at}/src`, { recursive: true });
  writeFileSync(`${at}/src/lib.rs`, program());
  writeFileSync(`${at}/Cargo.toml`, `[package]\nname = "${name}"\nedition = "2024"\n[lib]\ncrate-type = ["cdylib"]\n[dependencies]\nlathra-app = { path = "../../crates/app" }\n[workspace]\n`);
  // the versions this repository uses, not the newest
  copyFileSync(`${ROOT}crates/Cargo.lock`, `${at}/Cargo.lock`);
  const cargo = spawnSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "--target-dir", "out"], { cwd: at, stdio: "inherit", env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags } });
  if (cargo.status !== 0) process.exit(1);

  const made = readFileSync(`${at}/out/wasm32-unknown-unknown/release/${name}.wasm`);
  if (process.argv.includes("--write")) writeFileSync(file, made);
  const same = made.equals(readFileSync(file));
  console.log(`${name}: ${made.length} bytes, ${same ? "the page's file is this program" : "the page's file is another program: pnpm example --write"}`);
  if (!same) process.exitCode = 1;
}
// the page opens rounds by this address
const address = appAddress("tender", new Uint8Array(readFileSync(`${ROOT}apps/web/public/tender.wasm`)));
const known = /TENDER = "(.*)"/.exec(read("apps/web/src/lib/hosted.ts"))![1];
if (address !== known) (console.log(`TENDER in apps/web/src/lib/hosted.ts has to be ${address}`), (process.exitCode = 1));
