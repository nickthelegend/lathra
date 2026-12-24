/**
 * What Lathra claims, strongest first, each with its testnet transaction. /proof shows this list.
 * The first six are also the README's table and the submission form's list: scripts/test/claims.test.ts
 * holds the three to the same transactions, and none may come from a retired contract.
 */
import type { V2Name } from "../components/Art";

export interface Claim {
  say: string;
  tx: string;
  art: V2Name;
  chip?: [string, "warn" | "plain"];
  /** what the transaction used (`tsx scripts/tx-cost.ts <tx>`), or why it looks the way it does */
  note?: string;
}
/** How many of them the README and the form repeat. */
export const MAIN = 6;

export const CLAIMS: Claim[] = [
  { say: "A sealed auction, paid: 27.12\u00a0/\u00a020\u00a0/\u00a012.88\u00a0/\u00a020", art: "feat-order", chip: ["Not attested", "warn"], tx: "fb0a28cc6f773902cc8e8463b4d8ae4a241238ed9c75f27dcaa2982160608e56", note: "6.1M instructions · 1.5% of the limit" },
  { say: "0.0000001 XLM too much? Refused", art: "seen-veil", chip: ["Failed on purpose", "plain"], tx: "0f333bf30382ee653ba43b77345c3001cf2e7a3e44eca443238393ba055ef6db" },
  { say: "No post-quantum signature? Refused", art: "feat-pq", chip: ["Failed on purpose", "plain"], tx: "6efe51a57db0f990a1661665b6284d818f6dae727671c2ef49f74640a0686cc5" },
  { say: "A secure machine's key, taken on Intel's proof", art: "feat-tee", chip: ["Dec 23, private perps only", "plain"], tx: "459f02ac8bbd92e9a7f14c2a74abf540ce8aa4dff904f07611b33b6308b48199", note: "22.0M instructions · 5.5% of the limit" },
  { say: "Private perps on it, paid: 98.80\u00a0/\u00a0101.20", art: "feat-settle", chip: ["Dec 23, since deleted", "plain"], tx: "70d42d63420bd58ca558c36e46d90b8c8bfba5c2c35bee1901e2012cb57ec72a", note: "6.7M instructions · 1.7% of the limit" },
  { say: "Unattested signature? Refused", art: "seen-veil", chip: ["Failed on purpose", "plain"], tx: "8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670" },
  { say: "Liquidated, and both paid: 162.23\u00a0/\u00a037.77", art: "error", chip: ["Not attested", "warn"], tx: "3e1d4a68fdb3a893250d9e9990c61118e8fdae358b8c65bec5a44b321f455fc7", note: "We played both sides and overpaid on purpose" },
  { say: "Two signatures, checked on chain", art: "feat-pq", tx: "9b7ec3759083dcaef0f9e5c468f288574d434da6b93b206ceba1218304a4b7e4", note: "4.3M instructions · 1.1% of the limit" },
  { say: "The price comes from Reflector", art: "feat-oracle", tx: "dfb7e1627de4dea6300b59cbc67b73d2d9f48830fffe0f24bdd072b8bf0e8434", note: "1.6M instructions · 0.4% of the limit" },
  { say: "No result? Money back", art: "feat-deposit", tx: "4c52b14f4cb29993f10d0d01fe97ccbfa7029fc4c91a6425983adef5b30647d5" },
  { say: "Unlisted machine? Refused", art: "verify-bad", chip: ["Failed on purpose", "plain"], tx: "d8c408d8940d6606e0869ef848910358910df36979481bbe229df86b72c04c0a" },
  { say: "drand's number, checked on chain", art: "feat-beacon", tx: "3d3ef6af6743838fa6fbcc8cfbe5ac489317a3e8b081cc7f982ab6fb7c00f42e", note: "29.3M instructions · 7.3% of the limit" },
  { say: "Commit first, reveal later", art: "feat-order", tx: "8f9d2ce7ff935fc30f6be8bfa62e2b0a9a3f60922bba76373f367f3d32f27b0f" },
  { say: "Two browsers: 100\u00a0/\u00a0100", art: "session-missing", chip: ["Not attested", "warn"], tx: "7cfe852ff64d1bc6af1b6de6427540ea7d4e1faab2831df3c5a0b30b209228a9", note: "The price did not move that minute, so nobody won" },
];
