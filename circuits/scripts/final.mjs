/**
 * Closes the key of the proven auction and puts it everywhere: prover, contract, Stellar, SDK, server and page. For whoever runs the ceremony.
 *
 *   pnpm final A <last file> --outside "Ada,Grace Hopper"    people from outside took part: these are their names in the file
 *   pnpm final B [<last file>]                               nobody did. The file has only our own part; without one the key is made here
 *
 * Both need drand's number of the last step, so they work from the time that was fixed for it. `--from <step>` goes on after a step that failed,
 * `--to <step>` stops after one. `--settings <file>` takes another ceremony.json (a rehearsal does).
 * Needs what a deployment needs (scripts/deploy-testnet.sh) and Rust. Nothing is committed.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const at = (f) => join(ROOT, f);
const { values: o, positionals: [way, last] } = parseArgs({ allowPositionals: true, options: {
  outside: { type: "string" }, from: { type: "string" }, to: { type: "string" }, settings: { type: "string", default: at("circuits/ceremony.json") },
} });
const stop = (why) => {
  console.error(`\n${why}`);
  process.exit(1);
};
const file = last && resolve(process.env.INIT_CWD ?? ".", last);
const outside = (o.outside ?? "").split(",").map((n) => n.trim()).filter(Boolean);
if (!(way === "A" && file && outside.length) && !(way === "B" && !outside.length)) stop('Two ways: pnpm final A <last file> --outside "their names", or pnpm final B [<last file>]');

const json = (f) => JSON.parse(readFileSync(f, "utf8"));
const save = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2) + "\n");
function run(cmd, args, cwd = ROOT, env = {}) {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, CARGO_TERM_COLOR: "never", ...env } });
  if (r.status !== 0) throw new Error(`${[cmd, ...args].join(" ")} failed`);
}
const node = (script, ...args) => run(process.execPath, [at(script), ...args]);
const tsx = (script, args = [], env = {}) => run(process.execPath, [at("node_modules/tsx/dist/cli.mjs"), at(script), ...args], ROOT, env);
function change(f, from, to) {
  const text = readFileSync(at(f), "utf8");
  if (!from.test(text)) throw new Error(`${f} has no place for this: ${from}`);
  writeFileSync(at(f), text.replace(from, to));
}
const KEY_JSON = at("crates/auction-proof/key/key.json");
const DEPLOYED = at("deployments/testnet.json");
delete process.env.CARGO_TARGET_DIR; // each of the two workspaces has its own

/** Our own key: the same steps as a ceremony, all on this computer. */
async function own() {
  const snarkjs = await import("snarkjs");
  const { compile, held, install, verify } = await import("./circuit.mjs");
  const { secret, trialPtau } = await import("./trial.mjs");
  const drand = await import("./drand.mjs");
  const { drandRound } = json(o.settings);
  const number = await drand.number(drandRound ?? Infinity); // first, so that nothing is made before its time
  const dir = mkdtempSync(join(tmpdir(), "lathra-own-"));
  try {
    const circuit = compile(dir);
    const ptau = await trialPtau(dir, "Lathra");
    const [first, second, done] = ["0.zkey", "1.zkey", "2.zkey"].map((f) => join(dir, f));
    await snarkjs.zKey.newZKey(held(circuit.r1cs), held(ptau), first);
    await snarkjs.zKey.contribute(held(first), second, "Lathra", secret());
    await snarkjs.zKey.beacon(held(second), done, `drand quicknet ${drandRound}`, number, 10);
    await install(circuit, done, "own", await verify(circuit.r1cs, ptau, done));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const STEPS = {
  async key() {
    if (file) node("circuits/scripts/ceremony.mjs", "--finish", file, "--settings", o.settings);
    else await own();
    const about = json(KEY_JSON);
    const names = about.contributions.filter((c) => !c.beacon).map((c) => c.name);
    const not = outside.filter((n) => !names.includes(n));
    if (not.length) throw new Error(`${not.join(", ")} did not take part; these did: ${names.join(", ")}`);
    save(KEY_JSON, { ...about, outside });
    change("apps/web/src/lib/proofKey.ts", /(KEY_MADE: [^=]*= )"\w+"/, `$1"${way}"`);
  },
  tests() {
    run(process.execPath, ["--test", at("circuits/test/key.test.mjs")], at("circuits"));
    run("cargo", ["test", "--locked", "-p", "lathra-auction-proof"], at("crates"));
    run("cargo", ["test", "--locked", "-p", "lathra-proven-auction"], at("contracts"));
  },
  deploy() {
    const old = json(DEPLOYED).provenAuction.contract;
    run("bash", [at("scripts/deploy-testnet.sh"), "proven"]);
    const d = json(DEPLOYED);
    const { contract } = d.provenAuction;
    d.provenAuction.note = way === "A" ? `key of the ceremony, with ${outside.join(", ")} from outside` : "key made by Lathra's makers themselves";
    save(DEPLOYED, d);
    for (const f of ["packages/sdk/src/networks.ts", "crates/sequencer/src/proven.rs"]) change(f, new RegExp(old), contract);
    if (file) save(o.settings, { ...json(o.settings), contract });
  },
  storage: () => tsx("scripts/extend-storage.ts", ["--only", "proven auction", "--send"]),
  server: () => run("cargo", ["build", "--locked", "--profile", "practice", "-p", "lathra-sequencer", "--bin", "lathra-sequencer", "--no-default-features", "--features", "practice"], at("crates")),
  /** One real auction with all six seats, whose end the site and `pnpm verify` ask about. */
  async end() {
    const port = "8890";
    const server = spawn(process.execPath, [at("scripts/run.mjs"), "start"], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, LATHRA_SEQUENCER_BIN: at("target/crates/practice/lathra-sequencer"), LATHRA_SEQUENCER_PORT: port, LATHRA_WEB_PORT: "5290" } });
    const url = `http://localhost:${port}`;
    try {
      for (let i = 0; !(await fetch(`${url}/status`).then((r) => r.json(), () => null))?.ready; i++) {
        if (i === 60 || server.exitCode !== null) throw new Error("the server did not start");
        await new Promise((r) => setTimeout(r, 1000));
      }
      tsx("scripts/proven-end.ts", [], { LATHRA_SEQUENCER_URL: url });
    } finally {
      server.kill("SIGINT");
    }
  },
  verify() {
    if (json(KEY_JSON).kind === "ceremony") node("circuits/scripts/ceremony.mjs", "--check", "--settings", o.settings);
    tsx("scripts/verify.ts", ["--live"]);
  },
};

const names = Object.keys(STEPS);
for (const s of [o.from, o.to]) if (s && !names.includes(s)) stop(`The steps are: ${names.join(", ")}`);
const todo = names.slice(o.from ? names.indexOf(o.from) : 0, o.to ? names.indexOf(o.to) + 1 : undefined);
const start = Date.now();
for (const name of todo) {
  console.log(`\n── ${name}, ${Math.round((Date.now() - start) / 1000)} s`);
  try {
    await STEPS[name]();
  } catch (e) {
    stop(`${e.message}\nWhen that is put right: the same command with --from ${name}`);
  }
}
console.log(`\nDone in ${Math.round((Date.now() - start) / 1000)} s. Way ${way}, contract ${json(DEPLOYED).provenAuction.contract}. Nothing is committed yet: look at git diff.`);
process.exit(0);
