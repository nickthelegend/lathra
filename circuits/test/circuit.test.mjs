/** The circuit's rules, both ways: what is right has wires, and what is wrong has none. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { poseidon2 } from "poseidon-lite";
import * as snarkjs from "snarkjs";
import { compile } from "../scripts/circuit.mjs";
import { commit, hammer, inputs } from "../scripts/rules.mjs";

const dir = mkdtempSync(join(tmpdir(), "lathra-circuit-"));
after(() => { rmSync(dir, { recursive: true }); setTimeout(() => process.exit(), 100); });
const { r1cs, wasm } = compile(dir);
// circom's own program; its file is CommonJS and this package is not
copyFileSync(join(dirname(wasm), "witness_calculator.js"), join(dir, "calculator.cjs"));
const program = await createRequire(import.meta.url)(join(dir, "calculator.cjs"))(readFileSync(wasm));
async function wires(a) {
  const [log, error] = [console.log, console.error];
  console.log = console.error = () => {};
  try { return await program.calculateWitness(a, true); } catch { return null; } finally { [console.log, console.error] = [log, error]; }
}
const rnd = (n) => BigInt("0x" + randomBytes(n).toString("hex"));
const S = 200n;
const auction = (bids, reserve = 0n, stake = S) => ({ session: rnd(31), stake, reserve, bids, blindings: bids.map(() => rnd(31)) });
const right = async (a, winner, price) => {
  const x = inputs(a);
  assert.deepEqual([x.winner, x.price], [BigInt(winner), BigInt(price)]);
  assert.ok(await wires(x));
  for (let w = 0n; w <= 6n; w++) if (w !== x.winner) assert.equal(await wires({ ...x, winner: w }), null, `seat ${w} was taken as the winner`);
  for (const p of [0n, 1n, x.price + 1n, x.price - 1n, ...a.bids, a.reserve, a.stake]) if (p !== x.price && p >= 0n) assert.equal(await wires({ ...x, price: p }), null, `${p} was taken as the price`);
};

test("the hash is the one everybody calls Poseidon", () => {
  assert.equal(poseidon2([1n, 2n]), 7853200120776062878684798364095072458815029376092732009249414926327459813530n);
});
test("the highest wins and pays the second highest", () => right(auction([120n, 75n, 30n]), 1, 75));
test("in any seat", () => right(auction([10n, 20n, 30n, 40n, 50n]), 5, 40));
test("equal highest bids: the lowest seat, and it pays its own bid", () => right(auction([40n, 90n, 90n, 90n]), 2, 90));
test("equal second bids", () => right(auction([50n, 90n, 50n]), 2, 50));
test("one bidder pays the reserve", () => right(auction([80n], 25n), 1, 25));
test("one bidder without a reserve pays nothing", () => right(auction([80n]), 1, 0));
test("a second bid below the reserve does not count", () => right(auction([80n, 24n], 25n), 1, 25));
test("a bid of exactly the reserve counts", () => right(auction([25n, 10n], 25n), 1, 25));
test("all below the reserve: not sold", () => right(auction([24n, 10n], 25n), 0, 0));
test("everybody passes: not sold, also without a reserve", () => right(auction([0n, 0n, 0n]), 0, 0));
test("a bid of the whole stake", () => right(auction([S, S, 1n]), 1, S));
test("the largest amounts", () => right(auction([2n ** 64n - 1n, 2n ** 64n - 2n], 1n, 2n ** 64n - 1n), 1, 2n ** 64n - 2n));

test("a bid above the stake has no proof, even if nobody claims it won", async () => {
  const x = inputs(auction([S + 1n, 50n]));
  for (const claim of [{}, { winner: 2n, price: 0n }, { winner: 1n, price: 50n }, { winner: 0n, price: 0n }]) assert.equal(await wires({ ...x, ...claim }), null);
});
test("a bid of more than 64 bits has none either", async () => {
  assert.equal(await wires(inputs(auction([2n ** 64n, 50n], 0n, 2n ** 64n - 1n))), null);
  // "minus one", as the field writes it
  assert.equal(await wires(inputs(auction([21888242871839275222246405745257275088548364400416034343698204186575808495616n, 50n]))), null);
});
test("a commitment opens to its own bid only", async () => {
  const x = inputs(auction([120n, 75n, 30n]));
  assert.equal(await wires({ ...x, bid: [119n, ...x.bid.slice(1)] }), null);
  assert.equal(await wires({ ...x, blinding: [x.blinding[0] + 1n, ...x.blinding.slice(1)] }), null);
});
test("commitments of another session, and of swapped seats", async () => {
  const a = auction([120n, 75n]);
  const x = inputs(a);
  assert.equal(await wires({ ...x, session: x.session + 1n }), null);
  const [one, two, ...none] = x.commitment;
  assert.equal(await wires({ ...x, commitment: [two, one, ...none] }), null);
  // even if the bids are swapped with them: a commitment names its seat
  const swap = ([p, q, ...rest]) => [q, p, ...rest];
  assert.equal(await wires({ ...x, commitment: swap(x.commitment), bid: swap(x.bid), blinding: swap(x.blinding), winner: 2n }), null);
});
test("nobody is left out and nobody added", async () => {
  const a = auction([120n, 75n, 30n]);
  const x = inputs(a);
  for (const players of [0n, 1n, 2n, 3n, 5n, 6n, 7n, 8n]) assert.equal(await wires({ ...x, players }), null);
  // a seat that is not there can't bid, with or without its commitment
  const ghost = { ...x, bid: [120n, 75n, 30n, 150n, 0n], blinding: [...a.blindings, 7n, 0n], winner: 4n, price: 120n };
  assert.equal(await wires(ghost), null);
  assert.equal(await wires({ ...ghost, commitment: [...x.commitment.slice(0, 3), commit(a.session, 4, 150n, 7n), 0n] }), null);
});
test("200 auctions by chance", async () => {
  for (let i = 0; i < 200; i++) {
    const stake = 1n + rnd(i % 2 ? 1 : 7);
    const a = auction(Array.from({ length: 1 + (i % 5) }, () => (rnd(1) % 6n ? rnd(8) % (stake + 1n) : 0n)), i % 3 ? rnd(8) % (stake + 1n) : 0n, stake);
    const { winner, price } = hammer(a.bids, a.reserve);
    await right(a, winner, price);
  }
});
test("every wire is held: change any one of them, and a constraint breaks", async () => {
  // no zero among them: the inverse of a zero is a wire that may hold anything, because 0 times it is 0
  const w = await wires(inputs(auction([120n, 75n, 30n, 60n, 75n], 20n)));
  const { constraints, prime } = await snarkjs.r1cs.exportJson(r1cs, { debug() {}, info() {} });
  const P = BigInt(prime);
  const lc = (c, at, by) => Object.entries(c).reduce((sum, [s, k]) => sum + BigInt(k) * (Number(s) === at ? w[s] + by : w[s]), 0n);
  const breaks = ([a, b, c], at = -1, by = 0n) => (lc(a, at, by) * lc(b, at, by) - lc(c, at, by)) % P !== 0n;
  assert.ok(!constraints.some((c) => breaks(c)));
  const uses = w.map(() => []);
  for (const c of constraints) for (const s of new Set(c.flatMap(Object.keys))) uses[s].push(c);
  for (let i = 0; i < w.length; i++) for (const by of [1n, P - 1n]) assert.ok(uses[i].some((c) => breaks(c, i, by)), `wire ${i} is free`);
});
