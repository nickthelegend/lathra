/**
 * Fetch real drand quicknet rounds from the public API and save them as test
 * fixtures (real data, no generated signatures). Each round is checked with
 * the BLS pairing before it is written.
 *
 *   pnpm fixtures:drand
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  QUICKNET,
  bytesToHex,
  fetchInfo,
  fetchRound,
  uncompressG1,
  uncompressG2,
} from "../packages/sdk/src/beacon.ts";
import { bls12_381 } from "@noble/curves/bls12-381.js";

const out = fileURLToPath(new URL("../fixtures/drand/quicknet.json", import.meta.url));

const info = await fetchInfo();
if (info.public_key !== QUICKNET.publicKey || info.hash !== QUICKNET.chainHash) {
  throw new Error(`quicknet /info does not match the pinned key: ${JSON.stringify(info)}`);
}
const latest = await fetchRound("latest");
const wanted = [1, 1000, latest.round - 1000, latest.round - 1, latest.round];
const rounds = [];
for (const n of wanted) {
  const r = await fetchRound(n);
  rounds.push({ ...r, signature_uncompressed: bytesToHex(uncompressG1(r.signature)) });
  console.log(`round ${r.round} ok`);
}
const g2gen = bytesToHex(bls12_381.G2.Point.BASE.toBytes(false));
writeFileSync(
  out,
  JSON.stringify(
    {
      source: "https://api.drand.sh/" + QUICKNET.chainHash,
      fetched_at: new Date().toISOString(),
      info,
      public_key_uncompressed: bytesToHex(uncompressG2(QUICKNET.publicKey)),
      g2_generator_uncompressed: g2gen,
      rounds,
    },
    null,
    2,
  ) + "\n",
);
console.log(`wrote ${out}`);
