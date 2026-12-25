/** Proves one auction with made-up bids: node scripts/prove.mjs <folder with auction.wasm, auction.zkey, vk.json> <out.json> */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as snarkjs from "snarkjs";
import { proofBytes } from "./bytes.mjs";
import { inputs } from "./rules.mjs";

const [dir, out] = process.argv.slice(2);
const rnd = () => BigInt("0x" + randomBytes(31).toString("hex"));
const xlm = (x) => BigInt(Math.round(x * 1e7));
const bids = [12, 7.5, 0].map(xlm);
const a = inputs({ session: rnd(), stake: xlm(20), reserve: xlm(2), bids, blindings: bids.map(rnd) });
const times = [];
let made;
for (let i = 0; i < 4; i++) {
  const t = performance.now();
  made = await snarkjs.groth16.fullProve(a, join(dir, "auction_js/auction.wasm"), join(dir, "auction.zkey"));
  times.push(Math.round(performance.now() - t));
}
const good = await snarkjs.groth16.verify(JSON.parse(readFileSync(join(dir, "vk.json"), "utf8")), made.publicSignals, made.proof);
if (!good) throw new Error("our own proof does not hold");
const hex = (x) => x.toString(16).padStart(64, "0");
writeFileSync(out, JSON.stringify({
  session: hex(a.session), commitments: a.commitment.slice(0, bids.length).map(hex), stake: String(a.stake), reserve: String(a.reserve),
  winner: Number(a.winner), price: String(a.price), proof: proofBytes(made.proof).toString("hex"), provedInMs: times,
}, null, 1) + "\n");
console.log({ winner: Number(a.winner), price: String(a.price), provedInMs: times, memoryMb: Math.round(process.memoryUsage().rss / 1e6) });
process.exit(0);
