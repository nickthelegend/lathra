/** snarkjs as a second opinion on a proof our own prover made: takes the JSON of `examples/prove.rs` on stdin. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as snarkjs from "snarkjs";
import { KEY, verifyingKey } from "./circuit.mjs";
import { BIDDERS } from "./rules.mjs";

const a = JSON.parse(readFileSync(0, "utf8"));
const n = (hex) => String(BigInt(`0x${hex}`));
const w = Array.from({ length: 8 }, (_, i) => n(a.proof.slice(i * 64, i * 64 + 64)));
const proof = { protocol: "groth16", curve: "bn128", pi_a: [w[0], w[1], "1"], pi_b: [[w[3], w[2]], [w[5], w[4]], ["1", "0"]], pi_c: [w[6], w[7], "1"] };
const signals = [n(a.session), String(a.commitments.length + 1), ...a.commitments.map(n), ...Array(BIDDERS - a.commitments.length).fill("0"), a.stake, a.reserve, String(a.winner), a.price];
const vk = await verifyingKey(join(KEY, "auction.zkey"));
if (!(await snarkjs.groth16.verify(vk, signals, proof))) throw new Error("snarkjs refuses this proof");
if (await snarkjs.groth16.verify(vk, signals.with(9, "2"), proof)) throw new Error("snarkjs takes it for another winner, too");
console.log("snarkjs agrees");
process.exit(0);
