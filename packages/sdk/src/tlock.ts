// Quicknet's 32-byte IBE payload, compatible with tlock-js 0.9.0's
// encryptOnG2RFC9380 / decryptOnG2. No age envelope around the payload.
import { bls12_381 as bls } from "@noble/curves/bls12-381.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { Address } from "@stellar/stellar-sdk";
import { QUICKNET, bytesToHex, roundMessage } from "./beacon.js";

export interface BidCipher { u: Uint8Array; v: Uint8Array; w: Uint8Array }
const xor = (a: Uint8Array, b: Uint8Array) => Uint8Array.from(a, (x, i) => x ^ b[i]);
const digest = (tag: string, ...data: Uint8Array[]) => sha256(concatBytes(utf8ToBytes(tag), ...data));

// Kilic serializes coefficients in descending order at each level of the tower.
function h2(gt: ReturnType<typeof bls.pairing>) {
  const fields = [gt.c1, gt.c0].flatMap((x) => [x.c2, x.c1, x.c0]).flatMap((x) => [x.c1, x.c0]);
  return digest("IBE-H2", ...fields.map((x) => bls.fields.Fp.toBytes(x)));
}

function h3(sigma: Uint8Array, message: Uint8Array) {
  const seed = digest("IBE-H3", sigma, message);
  for (let i = 1; i < 65535; i++) {
    const data = sha256(concatBytes(Uint8Array.of(i, i >> 8), seed));
    data[0] >>= 1;
    const n = BigInt("0x" + bytesToHex(data));
    if (n < bls.fields.Fr.ORDER) return n;
  }
  throw new Error("No valid tlock scalar was found.");
}

function context(tender: bigint, bidder: string) {
  const id = new Uint8Array(8);
  new DataView(id.buffer).setBigUint64(0, tender);
  return sha256(concatBytes(id, new Address(bidder).toScVal().toXDR())).slice(0, 12);
}

/** All randomness stays here. No price or opening material goes to a server. */
export function encryptBid(round: bigint, tender: bigint, bidder: string, price: bigint): BidCipher {
  if (price < 1n || price >= 1n << 64n) throw new Error("The price must fit in a positive 64-bit amount.");
  const message = randomBytes(32);
  new DataView(message.buffer, message.byteOffset).setBigUint64(0, price);
  message.set(context(tender, bidder), 20);
  const sigma = randomBytes(32);
  const r = h3(sigma, message);
  const q = bls.shortSignatures.hash(roundMessage(round), QUICKNET.dst);
  const gid = bls.pairing(q, bls.G2.Point.fromHex(QUICKNET.publicKey));
  return {
    u: bls.G2.Point.BASE.multiply(r).toBytes(),
    v: xor(sigma, h2(bls.fields.Fp12.pow(gid, r))),
    w: xor(message, digest("IBE-H4", sigma)),
  };
}

/** Use a verified quicknet signature. Check the binding and commitment before submitting. */
export function decryptBid(signature: string, tender: bigint, bidder: string, { u, v, w }: BidCipher) {
  if (u.length !== 96 || v.length !== 32 || w.length !== 32) throw new Error("The sealed price has the wrong length.");
  const point = bls.G2.Point.fromBytes(u);
  const sigma = xor(v, h2(bls.pairing(bls.G1.Point.fromHex(signature), point)));
  const message = xor(w, digest("IBE-H4", sigma));
  const price = new DataView(message.buffer, message.byteOffset).getBigUint64(0);
  if (!price || bytesToHex(message.slice(20)) !== bytesToHex(context(tender, bidder)) || !point.equals(bls.G2.Point.BASE.multiply(h3(sigma, message)))) {
    throw new Error("The sealed price does not open for this bidder and tender.");
  }
  return { sigma, message, price };
}
