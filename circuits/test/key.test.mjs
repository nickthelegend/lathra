/** Do the circuit, the prover's files and the contract's key belong together? Fails as soon as one of them is changed alone. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import * as snarkjs from "snarkjs";
import { HERE, KEY, VK_RS, compile, keyRs, read, sha256, sourcesHash, verifyingKey } from "../scripts/circuit.mjs";
import { inputs } from "../scripts/rules.mjs";

const dir = mkdtempSync(join(tmpdir(), "lathra-key-"));
after(() => { rmSync(dir, { recursive: true }); setTimeout(() => process.exit(), 100); });
const about = JSON.parse(read(KEY, "key.json"));
const AGAIN = "the circuit was changed after its key was made: pnpm --dir circuits key:trial, or a new ceremony";

test("the circuit is the one the key was made for", () => {
  assert.equal(sourcesHash(), about.sources, AGAIN);
  const { r1cs, wasm } = compile(dir);
  assert.equal(sha256(readFileSync(r1cs)), about.circuit, AGAIN);
  assert.equal(sha256(readFileSync(wasm)), about.program, AGAIN);
  assert.equal(sha256(read(KEY, "auction.wasm")), about.program, "the prover's program is another one");
  assert.equal(sha256(read(KEY, "auction.zkey")), about.key, "the proving key is another one");
});
test("the contract has the verifying key of that proving key", async () => {
  assert.equal(readFileSync(VK_RS, "utf8"), keyRs(await verifyingKey(join(KEY, "auction.zkey")), about.circuit, about.kind));
});
test("the page says who made this key, and no more than that", () => {
  const { kind, outside = [], contributions } = about;
  const page = /KEY_MADE: [^=]*= "(\w+)"/.exec(readFileSync(join(HERE, "../apps/web/src/lib/proofKey.ts"), "utf8"))?.[1];
  assert.equal(page, kind === "trial" ? "trial" : outside.length ? "A" : "B");
  // who is named as somebody from outside is in the key, and only a ceremony has such people
  if (kind !== "ceremony") assert.deepEqual(outside, []);
  for (const name of outside) assert.ok(contributions.some((c) => c.name === name && !c.beacon), name);
});
test("a proof made with these files holds, and for another claim it does not", async () => {
  const a = inputs({ session: 7n, stake: 200n, reserve: 20n, bids: [120n, 75n, 0n], blindings: [11n, 12n, 13n] });
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(a, join(KEY, "auction.wasm"), join(KEY, "auction.zkey"));
  const vk = await verifyingKey(join(KEY, "auction.zkey"));
  assert.ok(await snarkjs.groth16.verify(vk, publicSignals, proof));
  for (let i = 0; i < publicSignals.length; i++) assert.ok(!(await snarkjs.groth16.verify(vk, publicSignals.with(i, String(BigInt(publicSignals[i]) + 1n)), proof)), `public number ${i} is free`);
});
