/** The whole ceremony once, with a public file made here in place of the real one, and what must not get through. About two minutes. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { trialPtau } from "../scripts/trial.mjs";

const dir = mkdtempSync(join(tmpdir(), "lathra-people-"));
const f = (name) => join(dir, name);
const settings = f("ceremony.json");
const run = (args, typed) => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/ceremony.mjs", import.meta.url)), ...args, "--settings", settings], { encoding: "utf8", input: typed ?? "", timeout: 120_000, env: { ...process.env, INIT_CWD: dir } });
  return { ok: r.status === 0, said: r.stdout + r.stderr };
};
const keys = "k3j4h5kj34h5kj3h45kjh3k4j5hk3jh45kjh3k45jh3k4j5";
const change = (from, to, at) => { const b = readFileSync(f(from)); b[at < 0 ? b.length + at : at] ^= 1; writeFileSync(f(to), b); };

before(async () => {
  const file = await trialPtau(dir);
  const blake2b = createHash("blake2b512").update(readFileSync(file)).digest("hex");
  writeFileSync(settings, JSON.stringify({ ptau: { url: "none", bytes: 0, blake2b, file }, drandRound: null, out: dir }));
}, { timeout: 200_000 });
after(() => { rmSync(dir, { recursive: true }); setTimeout(() => process.exit(), 100); });

test("it begins with nobody, and with a drand number that is fixed", () => {
  const at = new Date(Date.now() + 86_400_000).toISOString();
  assert.match(run(["--begin", "auction-00.zkey"]).said, /fix the drand number/);
  assert.match(run(["--drand-at", "2024-01-01T00:00:00Z"]).said, /still to come/);
  assert.ok(run(["--drand-at", at]).ok);
  assert.ok(JSON.parse(readFileSync(settings, "utf8")).drandRound > 34_000_000);
  assert.match(run(["--drand-at", at]).said, /fixed already/);
  const r = run(["--begin", "auction-00.zkey"]);
  assert.ok(r.ok, r.said);
});
test("two people take part, one after the other", () => {
  const first = run(["auction-00.zkey"], `Ada\n${keys}\n`);
  assert.ok(first.ok, first.said);
  assert.match(first.said, /Nobody took part yet[\s\S]*auction-01\.zkey/);
  assert.ok(!first.said.includes(keys));
  const second = run(["auction-01.zkey"], `Grace Hopper\n${keys}\n`);
  assert.ok(second.ok, second.said);
  assert.match(second.said, / 1 {2}Ada\n/);
});
test("too little typed, no name, or a file that is there already", () => {
  assert.match(run(["auction-02.zkey"], "Eve\nabc\n").said, /at least 40/);
  assert.match(run(["auction-02.zkey"], `\n${keys}\n`).said, /1 to 60 characters/);
  assert.match(run(["auction-01.zkey"], `Eve\n${keys}\n`).said, /exists already/);
});
test("a file somebody changed is refused", () => {
  const size = readFileSync(f("auction-02.zkey")).length;
  change("auction-02.zkey", "points.zkey", Math.floor(size * 0.8));
  change("auction-02.zkey", "history.zkey", -60); // what the last one signed with their secret
  for (const bad of ["points.zkey", "history.zkey"]) assert.ok(!run([bad], `Eve\n${keys}\n`).ok, bad);
});
test("another public file is refused", () => {
  const right = readFileSync(settings, "utf8");
  writeFileSync(settings, right.replace(/"blake2b": ?"../, (x) => x.slice(0, -2) + (x.endsWith("00") ? "11" : "00")));
  assert.match(run(["auction-02.zkey"], `Eve\n${keys}\n`).said, /is not the public file/);
  writeFileSync(settings, right);
});
test("an unfinished key does not pass the check", () => assert.match(run(["--check", "auction-02.zkey"]).said, /the last step is missing/));
test("the drand number ends it, and the check goes through to the contract", () => {
  assert.match(run(["--finish", "auction-02.zkey"]).said, /comes at/);
  // a day later: here with a number that is long out
  writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, "utf8")), drandRound: 3754612 }));
  assert.match(run(["auction-02.zkey"], `Eve\n${keys}\n`).said, /is out, so nobody/);
  const r = run(["--finish", "auction-02.zkey"]);
  assert.ok(r.ok, r.said);
  const check = run(["--check"]);
  assert.match(check.said, /Ada[\s\S]*Grace Hopper[\s\S]*drand quicknet 3754612[\s\S]*checked with drand's signature[\s\S]*source and the prover have this key[\s\S]*no contract is named/);
  const { kind, contributions } = JSON.parse(readFileSync(f("key/key.json"), "utf8"));
  assert.deepEqual([kind, contributions.map((c) => c.name)], ["ceremony", ["Ada", "Grace Hopper", "drand quicknet 3754612"]]);
  assert.match(run([f("key/auction.zkey")], `Eve\n${keys}\n`).said, /finished/);
  writeFileSync(f("vk.rs"), readFileSync(f("vk.rs"), "utf8").replace("0x", "0x1"));
  assert.match(run(["--check"]).said, /source has another key/);
});
