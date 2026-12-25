/**
 * Finds the practice sequencer for `pnpm start`.
 *
 * CI builds it for macOS (Apple silicon) and Linux (x64) and attaches it to a
 * GitHub release (.github/workflows/sequencer-binary.yml). prebuilt.json, which
 * is part of this repo, pins two hashes, and both must match or cargo builds it:
 *   - `source`: the Rust sources, lock file and manifests it was built from
 *   - `sha256`: the binary itself
 *
 * `encrypted` is a second one, for `pnpm start:encrypted`: the same source with the feature `fhe`.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const REPO = "nickthelegend/lathra";
const NAME = "lathra-sequencer";
export const platform = `${process.platform}-${process.arch}`;

export interface Prebuilt {
  source: string;
  files: Record<string, { sha256: string }>;
  /** with encrypted accounts */
  encrypted?: Record<string, { sha256: string }>;
}

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

/** One hash over everything cargo reads to build the practice sequencer. */
export function sourceHash(root = ROOT): string {
  const src = ["crates/app/src", "crates/auction-proof/src", "crates/sequencer/src"]
    .flatMap((dir) => readdirSync(root + dir, { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile() && f.name.endsWith(".rs") && !f.name.startsWith("."))
    .map((f) => `${f.parentPath}/${f.name}`.slice(root.length));
  // with the key of the auction's proof: a binary with another one makes proofs that the contract refuses
  const key = ["auction.wasm", "auction.zkey"].map((f) => `crates/auction-proof/key/${f}`);
  const files = ["crates/Cargo.toml", "crates/Cargo.lock", ...["app", "auction-proof", "sequencer"].map((c) => `crates/${c}/Cargo.toml`), ...key, ...src].sort();
  return sha256(files.map((f) => `${sha256(readFileSync(root + f))}  ${f}\n`).join(""));
}

export const releaseTag = (source: string) => `sequencer-practice-${source.slice(0, 12)}`;

/** The release asset, over plain HTTPS, or through `gh` in a private copy of the repo. */
async function download(tag: string, asset: string, dir: string): Promise<Uint8Array | null> {
  const res = await fetch(`https://github.com/${REPO}/releases/download/${tag}/${asset}`).catch(() => null);
  if (res?.ok) return new Uint8Array(await res.arrayBuffer());
  const gh = spawnSync("gh", ["release", "download", tag, "--repo", REPO, "--pattern", asset, "--dir", dir, "--clobber"], { stdio: "ignore" });
  if (gh.status !== 0) return null;
  return readFileSync(`${dir}/${asset}`);
}

/** What a release calls it. */
export const assetName = (encrypted: boolean) => `${NAME}-${encrypted ? "encrypted-" : ""}${platform}`;

/** Why it has to be compiled here. */
let why = "LATHRA_BUILD=source asks for it";
const without = (reason: string) => ((why = reason), null);

async function prebuilt(encrypted: boolean): Promise<string | null> {
  const pinned = JSON.parse(readFileSync(`${ROOT}scripts/lib/prebuilt.json`, "utf8")) as Prebuilt;
  const want = (encrypted ? pinned.encrypted : pinned.files)?.[platform]?.sha256;
  if (!want) return without(`there is no ready-made sequencer for ${platform}`);
  if (sourceHash() !== pinned.source) {
    return without("the sequencer's source differs from the ready-made one");
  }
  const dir = `${ROOT}target/prebuilt`;
  const bin = `${dir}/${NAME}-${want.slice(0, 12)}`;
  if (existsSync(bin) && sha256(readFileSync(bin)) === want) return bin;
  mkdirSync(dir, { recursive: true });
  const tag = releaseTag(pinned.source);
  const own = mkdtempSync(`${dir}/part-`); // somebody else may be downloading it at the same moment
  try {
    const gz = await download(tag, `${assetName(encrypted)}.gz`, own);
    if (!gz) return without(`the ready-made sequencer (release ${tag} of github.com/${REPO}) could not be downloaded`);
    const bytes = gunzipSync(gz);
    if (sha256(bytes) !== want) {
      throw new Error(`The downloaded sequencer does not match the sha256 pinned in scripts/lib/prebuilt.json, so it was not run. LATHRA_BUILD=source compiles it instead.`);
    }
    writeFileSync(`${own}/${NAME}`, bytes);
    chmodSync(`${own}/${NAME}`, 0o755);
    renameSync(`${own}/${NAME}`, bin);
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
  console.log(`Sequencer: built by CI from this source (release ${tag}), sha256 checked.`);
  return bin;
}

function compile(encrypted: boolean): string {
  if (spawnSync("cargo", ["--version"]).status !== 0) {
    throw new Error(`Setup required: Rust. The sequencer has to be compiled here, because ${why}.\nInstall Rust from https://rustup.rs, open a new terminal and run pnpm start again. Or use Docker instead: docker compose up --build`);
  }
  console.log(`Compiling the sequencer here, because ${why}. The first time takes a few minutes...`);
  // the quick profile makes the encrypted maths many times slower
  const profile = encrypted ? "release" : "practice";
  const args = ["build", "--locked", "--profile", profile, "-p", NAME, "--bin", NAME, "--no-default-features", "--features", encrypted ? "practice,fhe" : "practice"];
  const cwd = `${ROOT}crates`;
  if (spawnSync("cargo", args, { cwd, stdio: "inherit" }).status !== 0) throw new Error("the sequencer did not build");
  const meta = spawnSync("cargo", ["metadata", "--format-version", "1", "--no-deps"], { cwd, encoding: "utf8", maxBuffer: 1 << 26 });
  return `${(JSON.parse(meta.stdout) as { target_directory: string }).target_directory}/${profile}/${NAME}`;
}

/** LATHRA_SEQUENCER_BIN, else the checked prebuilt one, else cargo. LATHRA_BUILD=source always compiles. */
export async function sequencerBinary(encrypted = false): Promise<string> {
  if (process.env.LATHRA_SEQUENCER_BIN) return process.env.LATHRA_SEQUENCER_BIN;
  return (process.env.LATHRA_BUILD !== "source" && (await prebuilt(encrypted))) || compile(encrypted);
}
