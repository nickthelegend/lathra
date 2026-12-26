/**
 * What Lathra claims, strongest first, each with its testnet transaction. /proof shows this list.
 * The first twelve are also the README's table and the submission form's list: scripts/test/claims.test.ts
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
export const MAIN = 12;

export const CLAIMS: Claim[] = [
  { say: "A raffle asks for a number nobody knows", art: "feat-beacon", tx: "4a8c8d41f4c2dea0ee0c11e60e1656f016c4879b1ad8cce7e7211eaae38a7e7d", note: "1.3M instructions · 0.3% of the limit" },
  { say: "Our half of it, checked on chain", art: "feat-beacon", tx: "28d206b68f4721c6fec94ad70b43060cd8faf8b4eaeb0afb8cc4f8a77bb93e41", note: "29.3M instructions · 7.3% of the limit" },
  { say: "drand's half, and the number is there", art: "feat-beacon", tx: "da29fa2210141cda7af6ee4b79ee7998aeea1b7462d26f2e0258358d47749cb5", note: "29.8M instructions · 7.5% of the limit" },
  { say: "The raffle pays its winner: 50", art: "feat-settle", tx: "73600d36e64cdb386cc52750da86b0b203e401e1e044d8868fab57fc576afba0", note: "1.6M instructions · 0.4% of the limit" },
  { say: "A secure machine's keys, taken on Intel's proof", art: "feat-tee", chip: ["Dec 25, since deleted", "plain"], tx: "a18e84ea90f039370b99d5c3f1049f6a019c51e79c78d7e43e7ebd2b6bf48c21", note: "22.1M instructions · 5.5% of the limit" },
  { say: "Perps on it, on encrypted accounts: 98.57\u00a0/\u00a0101.43", art: "seen-veil", chip: ["Dec 25, since deleted", "plain"], tx: "f669a34a58f1607eb32f39cdf20311e00c466b3a1436f5fe5a474b7860fed4ad", note: "6.8M instructions · 1.7% of the limit" },
  { say: "A handed-in app on it: 15.5\u00a0/\u00a020\u00a0/\u00a024.5\u00a0/\u00a020", art: "feat-order", chip: ["Dec 25, since deleted", "plain"], tx: "b4be45f098dfad6f1e53954771f21642ee520ac4d937be56242cc405613cb3e2", note: "6.2M instructions · 1.5% of the limit" },
  { say: "Unattested signature? Refused", art: "verify-bad", chip: ["Failed on purpose", "plain"], tx: "8cf4d9e646d0733ba1083aaa20c5083879c09e74a217f49cd1a76a9e36a1f670" },
  { say: "An auction, paid on its zero\u2011knowledge proof", art: "feat-settle", chip: ["Not attested", "warn"], tx: "3c0cd2474425159c690423a67bb5cb6258b86145a3d8b47ab4a30c2ab2ccf2b0", note: "32.7M instructions · 8.2% of the limit" },
  { say: "Wrong winner? Refused", art: "verify-bad", chip: ["Failed on purpose", "plain"], tx: "43a11348fdd1dc20556ca557b88a40d3d6b996b28a0a9f97229382058ac89011" },
  { say: "0.0000001 XLM too much? Refused", art: "seen-veil", chip: ["Failed on purpose", "plain"], tx: "0f333bf30382ee653ba43b77345c3001cf2e7a3e44eca443238393ba055ef6db" },
  { say: "No post-quantum signature? Refused", art: "feat-pq", chip: ["Failed on purpose", "plain"], tx: "6efe51a57db0f990a1661665b6284d818f6dae727671c2ef49f74640a0686cc5" },
  { say: "A signed auction, paid: 27.12\u00a0/\u00a020\u00a0/\u00a012.88\u00a0/\u00a020", art: "feat-order", chip: ["Not attested", "warn"], tx: "fb0a28cc6f773902cc8e8463b4d8ae4a241238ed9c75f27dcaa2982160608e56", note: "6.1M instructions · 1.5% of the limit" },
  { say: "Liquidated, and both paid: 162.23\u00a0/\u00a037.77", art: "error", chip: ["Not attested", "warn"], tx: "3e1d4a68fdb3a893250d9e9990c61118e8fdae358b8c65bec5a44b321f455fc7", note: "We played both sides and overpaid on purpose" },
  { say: "Two signatures, checked on chain", art: "feat-pq", tx: "9b7ec3759083dcaef0f9e5c468f288574d434da6b93b206ceba1218304a4b7e4", note: "4.3M instructions · 1.1% of the limit" },
  { say: "The price comes from Reflector", art: "feat-oracle", tx: "dfb7e1627de4dea6300b59cbc67b73d2d9f48830fffe0f24bdd072b8bf0e8434", note: "1.6M instructions · 0.4% of the limit" },
  { say: "No result? Money back", art: "feat-deposit", tx: "4c52b14f4cb29993f10d0d01fe97ccbfa7029fc4c91a6425983adef5b30647d5" },
  { say: "Unlisted machine? Refused", art: "verify-bad", chip: ["Failed on purpose", "plain"], tx: "d8c408d8940d6606e0869ef848910358910df36979481bbe229df86b72c04c0a" },
  { say: "Commit first, reveal later", art: "feat-order", tx: "8f9d2ce7ff935fc30f6be8bfa62e2b0a9a3f60922bba76373f367f3d32f27b0f" },
  { say: "Two browsers: 100\u00a0/\u00a0100", art: "session-missing", chip: ["Not attested", "warn"], tx: "7cfe852ff64d1bc6af1b6de6427540ea7d4e1faab2831df3c5a0b30b209228a9", note: "The price did not move that minute, so nobody won" },
];
