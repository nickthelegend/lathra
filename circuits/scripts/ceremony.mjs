/**
 * The ceremony for the key of the proven auction. A key of this kind is made with secret numbers, and whoever knows all of them could prove a
 * wrong winner. So several people add their own, one after the other, and each forgets theirs: one honest person is enough.
 *
 *   pnpm ceremony <the last file>       takes part: checks the file, adds your secret, writes the next file
 *   pnpm ceremony --check [file]        from the circuit and the public file to the key in the contract, with everybody who took part
 *
 * and for whoever runs it:
 *   pnpm ceremony --drand-at <time>                         fixes the drand number of the last step before anybody knows it
 *   pnpm ceremony --begin <first file>                      makes the file the first person gets
 *   pnpm ceremony --finish <the last file>                  adds that number and puts the key into the prover and the contract
 *
 * Needs Node 22 and nothing else; the packages install themselves. `--settings <file>` takes another ceremony.json (the tests do).
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = fileURLToPath(new URL("..", import.meta.url));
const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  begin: { type: "boolean" }, finish: { type: "boolean" }, check: { type: "boolean" },
  "drand-at": { type: "string" }, settings: { type: "string", default: join(HERE, "ceremony.json") }, contract: { type: "string" },
} });
// pnpm runs this from the repository's folder; the person who typed the name was maybe somewhere else
const file = positionals[0] && resolve(process.env.INIT_CWD ?? ".", positionals[0]);
const settings = JSON.parse(readFileSync(o.settings, "utf8"));
const say = console.log;

function install() {
  if (existsSync(join(HERE, "node_modules/snarkjs"))) return;
  say("Installing four packages. This happens once.");
  const args = ["install", "--ignore-workspace", "--ignore-scripts", "--frozen-lockfile"];
  const run = (cmd, first = []) => spawnSync(cmd, [...first, ...args], { cwd: HERE, encoding: "utf8", shell: process.platform === "win32" });
  let r = run("pnpm");
  if (r.error || r.status === 127) r = run("npx", ["--yes", "pnpm@10.29.2"]);
  if (r.status !== 0) throw new Error(`the packages did not install:\n${r.stdout}${r.stderr}`);
}

/** The public file: 54 people made it in the "perpetual powers of tau". Taken from its address once, and used only if its fingerprint is right. */
async function publicFile() {
  const { url, bytes, blake2b } = settings.ptau;
  const here = settings.ptau.file ?? join(HERE, "build", basename(url));
  if (!existsSync(here)) {
    say(`Fetching the public file (${(bytes / 1e6).toFixed(1)} MB) from ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url} answers ${res.status}`);
    mkdirSync(dirname(here), { recursive: true });
    writeFileSync(`${here}.part`, Buffer.from(await res.arrayBuffer()));
    renameSync(`${here}.part`, here);
  }
  const is = createHash("blake2b512").update(readFileSync(here)).digest("hex");
  if (is !== blake2b) throw new Error(`${here} is not the public file: its fingerprint is ${is}`);
  return here;
}

const people = (list) => list.forEach((p, i) => say(`  ${String(i + 1).padStart(2)}  ${p.beacon ? `${p.name}: ${p.beacon}` : p.name}\n      ${p.hash}`));
const next = (name) => (/(\d+)(?=\.zkey$)/.test(name) ? name.replace(/(\d+)(?=\.zkey$)/, (n) => String(Number(n) + 1).padStart(n.length, "0")) : name.replace(/(\.zkey)?$/, "-next.zkey"));

/** Your name, and something nobody can guess. What you type is not shown. */
async function ask() {
  let hidden = false;
  const output = new Writable({ write: (text, _, next) => (hidden || process.stdout.write(text), next()) });
  const lines = createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY })[Symbol.asyncIterator]();
  const line = async () => {
    const { value, done } = await lines.next();
    if (done) throw new Error("nothing was typed");
    return value;
  };
  process.stdout.write("Your name, as it should stand in the key for everybody to see: ");
  const name = (await line()).trim();
  if (!/^[^\p{C}]{1,60}$/u.test(name)) throw new Error("a name has 1 to 60 characters");
  say("Now type at least 40 random characters, then Enter. They are not shown, and your computer adds its own.");
  hidden = true;
  const typed = await line();
  if (typed.length < 40) throw new Error(`that were ${typed.length} characters; start once more and type at least 40`);
  return { name, secret: typed + randomBytes(64).toString("hex") };
}

async function main() {
  if (Number(process.versions.node.split(".")[0]) < 22) throw new Error(`Setup required: Node 22 or newer, and this is ${process.version}. Get it from https://nodejs.org`);
  install();
  const snarkjs = await import("snarkjs");
  const { compile, held, install: put, keyBytes, keyRs, read, sha256, verify, verifyingKey, ...places } = await import("./circuit.mjs");
  // where the finished key goes; the tests of this script have their own place
  const { KEY, VK_RS } = settings.out ? { KEY: join(settings.out, "key"), VK_RS: join(settings.out, "vk.rs") } : places;
  const drand = await import("./drand.mjs");
  if (o["drand-at"]) {
    const at = Date.parse(o["drand-at"]) / 1000;
    if (!(at > Date.now() / 1000)) throw new Error("--drand-at takes a time that is still to come, like 2026-12-26T18:30:00Z");
    if (settings.drandRound) throw new Error(`the drand number is fixed already: ${settings.drandRound}`);
    settings.drandRound = drand.roundAt(at);
    writeFileSync(o.settings, JSON.stringify(settings, null, 2) + "\n");
    say(`The last step will use drand's number ${settings.drandRound}, which comes at ${new Date(drand.timeOf(settings.drandRound) * 1000).toISOString()}. Publish ${o.settings} before that.`);
    return;
  }
  if (o.check && !file) {
    const { kind } = JSON.parse(read(KEY, "key.json"));
    if (kind !== "ceremony") throw new Error(`the key in this repository is of the kind "${kind}": one computer made it, so there is no ceremony to check`);
  }
  const over = () => settings.drandRound && drand.timeOf(settings.drandRound) <= Date.now() / 1000;
  const dir = mkdtempSync(join(tmpdir(), "lathra-ceremony-"));
  try {
    const circuit = compile(dir);
    say(`The circuit, compiled here: sha256 ${sha256(readFileSync(circuit.r1cs))}`);
    const ptau = await publicFile();
    say("The public file is the right one.");

    if (o.begin) {
      if (!file || existsSync(file)) throw new Error("name a file that does not exist yet, like auction-00.zkey");
      if (!settings.drandRound) throw new Error("fix the drand number of the last step first: --drand-at <time>");
      if (over()) throw new Error("the number for the last step is out, so nobody can take part any more");
      await snarkjs.zKey.newZKey(held(circuit.r1cs), held(ptau), file);
      say(`${file} is the first file; nobody took part yet.`);
      return;
    }

    const last = file ?? (o.check ? join(KEY, "auction.zkey") : null);
    if (!last || !existsSync(last)) throw new Error("name the file you were given: pnpm ceremony <file>");
    say(`Checking ${basename(last)}. This takes less than a minute.`);
    const before = await verify(circuit.r1cs, ptau, last);
    say(before.length ? "It belongs to this circuit and to the public file. Who took part:" : "It belongs to this circuit and to the public file. Nobody took part yet.");
    people(before);
    const done = before.findIndex((p) => p.beacon);

    if (o.check) {
      if (done < 0 || done !== before.length - 1) throw new Error("the last step is missing: this is no finished key");
      const { beacon, iterations } = before[done];
      if (!settings.drandRound || beacon !== (await drand.number(settings.drandRound)) || iterations !== 10) throw new Error("the last step is not the drand number that was fixed beforehand");
      say("The names are what the file says. Whether somebody really took part, they alone can say, with the number under their name.");
      say(`The last step is drand's number ${settings.drandRound}, checked with drand's signature.`);
      const vk = await verifyingKey(last);
      if (readFileSync(VK_RS, "utf8") !== keyRs(vk, sha256(readFileSync(circuit.r1cs)), "ceremony")) throw new Error("the contract's source has another key");
      if (!read(KEY, "auction.wasm").equals(readFileSync(circuit.wasm)) || !read(KEY, "auction.zkey").equals(readFileSync(last))) throw new Error("the prover's files are others");
      say("The contract's source and the prover have this key.");
      const contract = o.contract ?? settings.contract;
      if (!contract) throw new Error("no contract is named in ceremony.json yet: --contract C...");
      const { contractKey } = await import("./onchain.mjs");
      if (!(await contractKey(contract)).equals(keyBytes(vk))) throw new Error(`${contract} has another key`);
      say(`And so has the contract on Stellar, ${contract}.\nWith one honest person among the ${before.length - 1} above, and one among those who made the public file, nobody can prove a wrong winner.`);
      return;
    }
    if (done >= 0) throw new Error("this key is finished; nobody can add to it");

    if (o.finish) {
      const beacon = await drand.number(settings.drandRound ?? Infinity);
      const out = join(dir, "final.zkey");
      await snarkjs.zKey.beacon(held(last), out, `drand quicknet ${settings.drandRound}`, beacon, 10);
      const all = await verify(circuit.r1cs, ptau, out);
      const about = await put(circuit, out, "ceremony", all, { KEY, VK_RS });
      say("The finished key is in the prover's folder and in the contract's source:");
      people(all);
      say(`  sha256 ${about.key}`);
      return;
    }

    // whoever adds something after that number is known could choose it to fit
    if (over()) throw new Error("the number for the last step is out, so nobody can take part any more");
    const { name, secret } = await ask();
    const out = join(dirname(last), next(basename(last)));
    if (existsSync(out)) throw new Error(`${out} exists already`);
    say("Adding yours.");
    await snarkjs.zKey.contribute(held(last), out, name, secret);
    const after = await verify(circuit.r1cs, ptau, out);
    say(`\nDone. Send back this file:\n  ${out}\n  sha256 ${sha256(readFileSync(out))}\nYour contribution's fingerprint. Publish it somewhere under your own name: a name inside the file proves nothing, this number does.\n  ${after.at(-1).hash}\nYour secret was only in this program's memory and is gone when it ends.`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
main().then(() => process.exit(0), (e) => {
  console.error(`\n${e.message}`);
  process.exit(1);
});
