/** Writes the verifying key into the contract: node scripts/vk.mjs <vk.json> <vk.rs> */
import { readFileSync, writeFileSync } from "node:fs";
import { g1, g2 } from "./bytes.mjs";
const [from, to] = process.argv.slice(2);
const vk = JSON.parse(readFileSync(from, "utf8"));
const rs = (b) => `[\n${Array.from({ length: b.length / 16 }, (_, i) => "    " + [...b.subarray(i * 16, i * 16 + 16)].map((x) => `0x${x.toString(16).padStart(2, "0")},`).join(" ")).join("\n")}\n]`;
writeFileSync(to, `//! The verifying key of circuits/auction.circom. Written by circuits/scripts/vk.mjs from vk.json; don't edit.

/// How many public numbers the proof is about.
pub const PUBLIC: usize = ${vk.nPublic};
pub const ALPHA: [u8; 64] = ${rs(g1(vk.vk_alpha_1))};
pub const BETA: [u8; 128] = ${rs(g2(vk.vk_beta_2))};
pub const GAMMA: [u8; 128] = ${rs(g2(vk.vk_gamma_2))};
pub const DELTA: [u8; 128] = ${rs(g2(vk.vk_delta_2))};
pub const IC: [[u8; 64]; PUBLIC + 1] = [
${vk.IC.map((p) => rs(g1(p))).join(",\n")},
];
`);
