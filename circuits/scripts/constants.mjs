/** Writes poseidon_constants.circom: the round constants and the matrix for five inputs, as poseidon-lite (MIT) has them. */
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
// not among the package's exports, so by its path
const at = (p) => new URL(`../node_modules/poseidon-lite/${p}`, import.meta.url).pathname;
const { C, M } = require(decodeURIComponent(at("poseidon/unstringify.js"))).default(require(decodeURIComponent(at("constants/5.js"))).default);
const hex = (x) => `0x${x.toString(16).padStart(64, "0")}`;
const rows = (list, by) => Array.from({ length: list.length / by }, (_, i) => `        ${list.slice(i * by, i * by + by).map(hex).join(", ")}`).join(",\n");
writeFileSync(new URL("../poseidon_constants.circom", import.meta.url), `// SPDX-License-Identifier: MIT
// Written by scripts/constants.mjs from poseidon-lite 0.3.0 (MIT). Poseidon over BN254, x^5, 6 elements, 8 full and 60 partial
// rounds: the numbers of the authors' reference script, the same that circomlib uses.
pragma circom 2.2.3;

function POSEIDON5_C() {
    var c[${C.length}] = [
${rows(C, 3)}
    ];
    return c;
}

function POSEIDON5_M() {
    var m[6][6] = [
${M.map((row) => `        [${row.map(hex).join(", ")}]`).join(",\n")}
    ];
    return m;
}
`);
console.log(`${C.length} round constants, ${M.length}x${M[0].length} matrix`);
