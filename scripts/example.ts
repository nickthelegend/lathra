/**
 * The page's example app, apps/web/public/hands.wasm: docs/BUILD.md's program, compiled.
 *   pnpm example           compiles it and says whether the file is still that program
 *   pnpm example --write   and replaces the file
 * CI does the first. The bytes are the same for the same compiler on the same system; the file is the one that Linux makes (the workflow
 * keeps it when they differ).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FILE = `${ROOT}apps/web/public/hands.wasm`;
const at = `${ROOT}target/hands`;

const program = /^```rust src\/lib\.rs\n([\s\S]*?)^```$/m.exec(readFileSync(`${ROOT}docs/BUILD.md`, "utf8"))![1];
mkdirSync(`${at}/src`, { recursive: true });
writeFileSync(`${at}/src/lib.rs`, program);
writeFileSync(`${at}/Cargo.toml`, `[package]\nname = "hands"\nedition = "2024"\n[lib]\ncrate-type = ["cdylib"]\n[dependencies]\nlathra-app = { path = "../../crates/app" }\n[workspace]\n`);
// the versions this repository uses, not the newest
copyFileSync(`${ROOT}crates/Cargo.lock`, `${at}/Cargo.lock`);
// a wasm names the source files it was made from, and nobody needs to know whose computer that was
const paths = [[ROOT.slice(0, -1), "/lathra"], [process.env.CARGO_HOME ?? `${homedir()}/.cargo`, "/cargo"]];
const flags = paths.map(([own, said]) => `--remap-path-prefix=${own}=${said}`).join("\x1f");
const cargo = spawnSync("cargo", ["build", "--release", "--target", "wasm32-unknown-unknown", "--target-dir", "out"], { cwd: at, stdio: "inherit", env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags } });
if (cargo.status !== 0) process.exit(1);

const made = readFileSync(`${at}/out/wasm32-unknown-unknown/release/hands.wasm`);
if (process.argv.includes("--write")) writeFileSync(FILE, made);
const same = made.equals(readFileSync(FILE));
console.log(`${made.length} bytes, ${same ? "the page's example is this program" : "the page's example is another program: pnpm example --write"}`);
process.exitCode = same ? 0 : 1;
