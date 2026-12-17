/**
 * drand quicknet beacon: fetch rounds, convert them to the uncompressed point
 * encoding Soroban's BLS12-381 host functions take, and check them off chain
 * with the same maths the `lathra-beacon` contract runs on chain.
 *
 * This is beacon randomness, not a VRF: a drand round is public as soon as it
 * is published, so an app must commit to a round that is still in the future.
 */
import { bls12_381 } from "@noble/curves/bls12-381.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

/** drand quicknet, verified against https://api.drand.sh/<chain>/info. */
export const QUICKNET = {
  chainHash: "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
  publicKey:
    "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a",
  period: 3,
  genesisTime: 1692803367,
  scheme: "bls-unchained-g1-rfc9380",
  dst: "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_",
} as const;

export const DRAND_ENDPOINTS = [
  "https://api.drand.sh",
  "https://api2.drand.sh",
  "https://api3.drand.sh",
  "https://drand.cloudflare.com",
];

export interface DrandRound {
  round: number;
  /** compressed 48-byte G1 signature, hex */
  signature: string;
  /** sha256(compressed signature), hex: drand's published randomness */
  randomness: string;
}

/** The round that is (or was) current at a unix time in seconds. */
export function roundAt(unixSeconds: number): number {
  if (unixSeconds < QUICKNET.genesisTime) return 0;
  return Math.floor((unixSeconds - QUICKNET.genesisTime) / QUICKNET.period) + 1;
}

/** Unix time (seconds) at which a round is published. */
export function roundTime(round: number): number {
  return QUICKNET.genesisTime + (round - 1) * QUICKNET.period;
}

/** The 32-byte message drand quicknet signs for a round: sha256(u64 big-endian). */
export function roundMessage(round: number | bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(round), false);
  return sha256(b);
}

/** Compressed 48-byte G1 signature -> 96-byte uncompressed (what Soroban takes). */
export function uncompressG1(compressedHex: string): Uint8Array {
  return bls12_381.G1.Point.fromHex(compressedHex).toBytes(false);
}

/** Compressed 96-byte G2 key -> 192-byte uncompressed (x.c1||x.c0||y.c1||y.c0). */
export function uncompressG2(compressedHex: string): Uint8Array {
  return bls12_381.G2.Point.fromHex(compressedHex).toBytes(false);
}

/** Off-chain check of a quicknet round (the same pairing equation the contract runs). */
export function verifyRound(r: DrandRound): boolean {
  const sigs = bls12_381.shortSignatures;
  const msg = sigs.hash(roundMessage(r.round), QUICKNET.dst);
  const ok = sigs.verify(hexToBytes(r.signature), msg, hexToBytes(QUICKNET.publicKey));
  const randomness = bytesToHex(sha256(hexToBytes(r.signature)));
  return ok && randomness === r.randomness.toLowerCase();
}

async function getJson(path: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  const errors: string[] = [];
  for (const base of DRAND_ENDPOINTS) {
    try {
      const res = await fetchImpl(`${base}/${QUICKNET.chainHash}${path}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return await res.json();
      errors.push(`${base}: HTTP ${res.status}`);
    } catch (e) {
      errors.push(`${base}: ${(e as Error).message}`);
    }
  }
  throw new Error(`drand quicknet unreachable for ${path}: ${errors.join("; ")}`);
}

function toRound(j: unknown): DrandRound {
  const o = j as { round?: number; signature?: string; randomness?: string };
  if (typeof o.round !== "number" || typeof o.signature !== "string" || typeof o.randomness !== "string") {
    throw new Error(`drand returned an unexpected body: ${JSON.stringify(j).slice(0, 200)}`);
  }
  return { round: o.round, signature: o.signature, randomness: o.randomness };
}

export async function fetchRound(round: number | "latest", fetchImpl?: typeof fetch): Promise<DrandRound> {
  const r = toRound(await getJson(`/public/${round}`, fetchImpl));
  if (round !== "latest" && r.round !== round) throw new Error(`drand returned round ${r.round}, wanted ${round}`);
  if (!verifyRound(r)) throw new Error(`drand round ${r.round} failed the BLS check`);
  return r;
}

export async function fetchInfo(fetchImpl?: typeof fetch): Promise<Record<string, unknown>> {
  return (await getJson("/info", fetchImpl)) as Record<string, unknown>;
}

export { bytesToHex, hexToBytes };
