// Writes fixtures/vrf/vectors.json: proofs made with @noble/curves and a key
// everybody can see, so the contract, the server and the SDK are held to a
// signer none of them wrote.   pnpm exec tsx scripts/vrf-vectors.ts
import { writeFileSync } from "node:fs";
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

const DST = "LATHRA-VRF-V01-with-BLS12381G1_XMD:SHA-256_SSWU_RO_";
const TEST_KEY = "00000000000000000000000000000000000000000000000000004c6174687261";
const bls = bls12_381.shortSignatures;
const secret = hexToBytes(TEST_KEY);

const proofs = [0, 1, 2, 3].map((n) => {
  const id = sha256(utf8ToBytes(`lathra vrf vector ${n}`));
  const proof = bls.sign(bls.hash(id, utf8ToBytes(DST)), secret);
  return { id: bytesToHex(id), proof: proof.toHex(false), proof_compressed: proof.toHex(true) };
});
// A point on G2's curve that is not in its subgroup (the library won't encode one).
const { Fp2 } = bls12_381.fields;
const x = Fp2.fromBigTuple([2n, 0n]);
const y = Fp2.sqrt(Fp2.add(Fp2.mul(Fp2.sqr(x), x), Fp2.fromBigTuple([4n, 4n])));
if (bls12_381.G2.Point.fromAffine({ x, y }).isTorsionFree()) throw new Error("x = 2 is in the subgroup");
const outside = [x.c1, x.c0, y.c1, y.c0].map((c) => c.toString(16).padStart(96, "0")).join("");

const out = {
  note: "A test key, public on purpose. It guards nothing.",
  dst: DST,
  secret_key: TEST_KEY,
  public_key: bls.getPublicKey(secret).toHex(false),
  proofs,
  g2_outside_the_subgroup: outside,
};
writeFileSync(new URL("../fixtures/vrf/vectors.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log(`${proofs.length} proofs written`);
