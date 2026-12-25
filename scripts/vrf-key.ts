// The key of a Lathra VRF. Makes one if the file is not there yet, readable by its
// owner only, and prints the public key the contract is deployed with. Never the secret.
//   pnpm exec tsx scripts/vrf-key.ts <file outside the repository>
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const file = process.argv[2];
if (!file) throw new Error("Setup required: name the key file, outside the repository");
if (!existsSync(file)) {
  writeFileSync(file, bytesToHex(bls12_381.utils.randomSecretKey()) + "\n", { mode: 0o600, flag: "wx" });
}
if (statSync(file).mode & 0o077) throw new Error(`${file} can be read by others: chmod 600 it first`);
const secret = readFileSync(file, "utf8").trim();
if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error(`${file} does not hold a VRF key`);
console.log(bls12_381.shortSignatures.getPublicKey(hexToBytes(secret)).toHex(false));
