/** drand's public random numbers (quicknet), checked with drand's own key. */
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { createHash } from "node:crypto";

const CHAIN = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
const KEY = "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a";
const [GENESIS, PERIOD] = [1692803367, 3];
const sha256 = (b) => createHash("sha256").update(b).digest();
const bytes = (hex) => Uint8Array.from(Buffer.from(hex, "hex"));

export const roundAt = (seconds) => Math.ceil((seconds - GENESIS) / PERIOD) + 1;
export const timeOf = (round) => GENESIS + (round - 1) * PERIOD;

export async function number(round) {
  if (timeOf(round) > Date.now() / 1000) throw new Error(`drand's number ${round} comes at ${new Date(timeOf(round) * 1000).toISOString()}`);
  const why = [];
  for (const at of ["https://api.drand.sh", "https://drand.cloudflare.com"]) {
    try {
      const { signature } = await (await fetch(`${at}/${CHAIN}/public/${round}`, { signal: AbortSignal.timeout(10_000) })).json();
      const n = Buffer.alloc(8);
      n.writeBigUInt64BE(BigInt(round));
      const sigs = bls12_381.shortSignatures;
      const message = sigs.hash(Uint8Array.from(sha256(n)), "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_");
      if (!sigs.verify(bytes(signature), message, bytes(KEY))) throw new Error("not drand's signature");
      return sha256(bytes(signature)).toString("hex");
    } catch (e) {
      why.push(`${at}: ${e.message}`);
    }
  }
  throw new Error(`drand's number ${round} could not be fetched: ${why.join("; ")}`);
}
