/** What the other scripts share: the circuit compiled in Node, its key in every shape it is needed in, and who made it. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import { g1, g2 } from "./bytes.mjs";

export const HERE = fileURLToPath(new URL("..", import.meta.url));
/** beside the prover, so that whoever builds the server has the key with it */
export const KEY = join(HERE, "../crates/auction-proof/key");
export const VK_RS = join(HERE, "../contracts/proven-auction/src/vk.rs");
const PLACES = { KEY, VK_RS };
const SOURCES = ["auction.circom", "bits.circom", "poseidon.circom", "poseidon_constants.circom"];

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const read = (dir, name) => readFileSync(join(dir, name));
/** One number for the four files the circuit is written in. */
export const sourcesHash = () => sha256(SOURCES.map((f) => `${f} ${sha256(read(HERE, f))}\n`).join(""));

/** Compiles the circuit with circom 2.2.3 (as WebAssembly, the same output byte for byte as the native one) into `dir`. */
export function compile(dir) {
  mkdirSync(dir, { recursive: true });
  const cli = createRequire(import.meta.url).resolve("circom2/cli.js");
  const r = spawnSync(process.execPath, ["--no-warnings", cli, "auction.circom", "--r1cs", "--wasm", "--O1", "-o", dir], { cwd: HERE, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`the circuit does not compile:\n${r.stdout}${r.stderr}`);
  return { r1cs: join(dir, "auction.r1cs"), wasm: join(dir, "auction_js/auction.wasm") };
}

/** A file as snarkjs takes it from memory. It leaves some files open that it opens itself, and Node 26 ends a program for that. */
export const held = (file) => new Uint8Array(readFileSync(file));

/** Does this key belong to the circuit and to the public file, through every contribution? Answers with those, first one first. */
export async function verify(r1cs, ptau, zkey) {
  const said = [];
  const log = { debug() {}, info: (m) => said.push(m), warn: (m) => said.push(m), error: (m) => said.push(m) };
  if (!(await snarkjs.zKey.verifyFromR1cs(...[r1cs, ptau, zkey].map(held), log))) throw new Error(`this key does not belong to the circuit: ${said.at(-1) ?? "no reason given"}`);
  const people = [];
  for (const line of said) {
    const [, n, name, hash] = /^contribution #(\d+) ([^\n]*):\n([\s\S]+)$/.exec(line) ?? [];
    if (!n && /^contribution #/.test(line)) throw new Error("somebody's name in this key has a line break in it");
    if (n) people.unshift({ name, hash: hash.replace(/\s/g, "") });
    const beacon = /^Beacon generator: ([0-9a-f]+)$/.exec(line)?.[1];
    if (beacon) people[0].beacon = beacon;
    const exp = /^Beacon iterations Exp: (\d+)$/.exec(line)?.[1];
    if (exp) people[0].iterations = Number(exp);
  }
  return people;
}

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
export const verifyingKey = (zkey) => snarkjs.zKey.exportVerificationKey(held(zkey), quiet);

/** The key as the contract gives it out: alpha, beta, gamma, delta, then one point for each public number and one more. */
export const keyBytes = (vk) => Buffer.concat([g1(vk.vk_alpha_1), g2(vk.vk_beta_2), g2(vk.vk_gamma_2), g2(vk.vk_delta_2), ...vk.IC.map(g1)]);

const KINDS = {
  trial: "TRIAL. One computer made it, for tests: whoever ran that could forge a proof. Not for a contract people use.",
  own: "OWN. Lathra's makers made it on one computer and say that they kept none of its secret numbers. Nobody can check that.",
  ceremony: "ceremony. crates/auction-proof/key/key.json names everybody who took part; `pnpm ceremony --check` checks it.",
};
export function keyRs(vk, circuit, kind) {
  const rs = (b) => `[\n${Array.from({ length: b.length / 16 }, (_, i) => "    " + [...b.subarray(i * 16, i * 16 + 16)].map((x) => `0x${x.toString(16).padStart(2, "0")},`).join(" ")).join("\n")}\n]`;
  return `//! The verifying key of circuits/auction.circom. Written by circuits/scripts, never by hand.
//! Kind: ${KINDS[kind]}

/// sha256 of the compiled circuit (auction.r1cs) this key was made for
pub const CIRCUIT: [u8; 32] = ${rs(Buffer.from(circuit, "hex"))};
/// How many public numbers the proof is about.
pub const PUBLIC: usize = ${vk.nPublic};
pub const ALPHA: [u8; 64] = ${rs(g1(vk.vk_alpha_1))};
pub const BETA: [u8; 128] = ${rs(g2(vk.vk_beta_2))};
pub const GAMMA: [u8; 128] = ${rs(g2(vk.vk_gamma_2))};
pub const DELTA: [u8; 128] = ${rs(g2(vk.vk_delta_2))};
pub const IC: [[u8; 64]; PUBLIC + 1] = [
${vk.IC.map((p) => rs(g1(p))).join(",\n")},
];
`;
}

/** Puts a key where the server's prover, the contract and the tests take it from. */
export async function install({ r1cs, wasm }, zkey, kind, contributions, { KEY, VK_RS } = PLACES) {
  mkdirSync(KEY, { recursive: true });
  const [circuit, program, key] = [r1cs, wasm, zkey].map((f) => readFileSync(f));
  writeFileSync(join(KEY, "auction.wasm"), program);
  writeFileSync(join(KEY, "auction.zkey"), key);
  const about = { kind, sources: sourcesHash(), circuit: sha256(circuit), program: sha256(program), key: sha256(key), contributions };
  writeFileSync(join(KEY, "key.json"), JSON.stringify(about, null, 2) + "\n");
  writeFileSync(VK_RS, keyRs(await verifyingKey(join(KEY, "auction.zkey")), about.circuit, kind));
  return about;
}
