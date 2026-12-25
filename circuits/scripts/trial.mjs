/**
 * A key for tests, made here in one go: circuit, prover's files, the contract's vk.rs. `pnpm --dir circuits key:trial`
 * Its secret numbers were on one computer, so nobody else can rely on it. The real one comes out of `pnpm ceremony`.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as snarkjs from "snarkjs";
import { compile, held, install, verify } from "./circuit.mjs";

export const secret = () => randomBytes(64).toString("hex");
/** A file like the public one, whose secret numbers were on this computer. */
export async function trialPtau(dir, name = "trial") {
  const [a, b, done] = ["a.ptau", "b.ptau", "trial.ptau"].map((f) => join(dir, f));
  await snarkjs.powersOfTau.newAccumulator(await snarkjs.curves.getCurveFromName("bn128"), 12, a);
  await snarkjs.powersOfTau.contribute(held(a), b, name, secret());
  await snarkjs.powersOfTau.preparePhase2(held(b), done);
  return done;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = mkdtempSync(join(tmpdir(), "lathra-key-"));
  try {
    const circuit = compile(dir);
    const ptau = await trialPtau(dir);
    const [first, zkey] = [join(dir, "0.zkey"), join(dir, "1.zkey")];
    await snarkjs.zKey.newZKey(held(circuit.r1cs), held(ptau), first);
    await snarkjs.zKey.contribute(held(first), zkey, "trial", secret());
    console.log(await install(circuit, zkey, "trial", await verify(circuit.r1cs, ptau, zkey)));
  } finally {
    rmSync(dir, { recursive: true });
  }
  process.exit(0);
}
