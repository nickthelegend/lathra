/**
 * Makes the proving key for auction.r1cs, by ourselves alone: powers of tau, then the circuit's own part.
 *   node scripts/setup.mjs <folder with auction.r1cs>
 * The secret numbers come from the system's random source, stay in this process and are gone when it ends: no file holds them.
 * What it writes can be checked by anybody against the circuit (scripts/check-setup.mjs), except that they are really gone.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import * as snarkjs from "snarkjs";

const dir = process.argv[2];
if (!dir) throw new Error("usage: node scripts/setup.mjs <folder with auction.r1cs>");
const f = (name) => join(dir, name);
const secret = () => randomBytes(64).toString("hex");
const curve = await snarkjs.curves.getCurveFromName("bn128");

const t0 = Date.now();
await snarkjs.powersOfTau.newAccumulator(curve, 12, f("tau-0.ptau"));
await snarkjs.powersOfTau.contribute(f("tau-0.ptau"), f("tau-1.ptau"), "Lathra", secret());
await snarkjs.powersOfTau.preparePhase2(f("tau-1.ptau"), f("auction.ptau"));
console.log(`powers of tau (2^12): ${Date.now() - t0} ms`);
const t1 = Date.now();
await snarkjs.zKey.newZKey(f("auction.r1cs"), f("auction.ptau"), f("auction-0.zkey"));
await snarkjs.zKey.contribute(f("auction-0.zkey"), f("auction.zkey"), "Lathra", secret());
console.log(`the circuit's part: ${Date.now() - t1} ms`);
writeFileSync(f("vk.json"), JSON.stringify(await snarkjs.zKey.exportVerificationKey(f("auction.zkey")), null, 1) + "\n");
for (const name of ["tau-0.ptau", "tau-1.ptau", "auction-0.zkey"]) rmSync(f(name));

const t2 = Date.now();
if (!(await snarkjs.zKey.verifyFromR1cs(f("auction.r1cs"), f("auction.ptau"), f("auction.zkey")))) throw new Error("the key does not belong to the circuit");
console.log(`checked against the circuit: ${Date.now() - t2} ms`);
await curve.terminate();
process.exit(0);
