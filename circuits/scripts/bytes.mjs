/** snarkjs' numbers as the bytes Stellar's BN254 functions take: big-endian, and for G2 the imaginary part first (CAP-74). */
const be = (x) => Buffer.from(BigInt(x).toString(16).padStart(64, "0"), "hex");
export const g1 = ([x, y]) => Buffer.concat([be(x), be(y)]);
export const g2 = ([x, y]) => Buffer.concat([be(x[1]), be(x[0]), be(y[1]), be(y[0])]);
/** 256 bytes: A, B, C */
export const proofBytes = (p) => Buffer.concat([g1(p.pi_a), g2(p.pi_b), g1(p.pi_c)]);
export const fr = be;
