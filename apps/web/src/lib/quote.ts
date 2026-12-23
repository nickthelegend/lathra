/** What the contract says about a TDX quote, in words a visitor can read. */
import { LathraError, type Attestation, type TdxQuoteInfo } from "@lathra/sdk";
import { layout, type Part } from "../components/QuotePlate";

export type Result = { ok: true; att: Attestation; info: TdxQuoteInfo } | { ok: false; part: Part | null; why: string; raw: string };

/** The contract's answer in four words, and the part of the quote it is about. */
const WHY: Record<string, [Part, string]> = {
  QeReportDataMismatch: ["signer", "The signer doesn't match."],
  QeIdentityMismatch: ["signer", "Not Intel's signer."],
  QuoteUnknownQeVendor: ["report", "Not made by Intel."],
  PckChainMalformed: ["certificates", "A certificate is damaged."],
  PckIssuerMismatch: ["certificates", "The certificates don't chain."],
  PckIntermediateNotIntelCa: ["certificates", "Not an Intel certificate."],
  PckLeafNotPck: ["certificates", "Wrong certificate."],
  PckRootNotIntel: ["certificates", "The root isn't Intel's."],
  PckCertificateExpired: ["certificates", "A certificate has expired."],
};
export function explain(e: Error, bytes: Uint8Array, flipped: number | null): Result {
  const code = e instanceof LathraError ? e.code : "";
  if (WHY[code]) return { ok: false, part: WHY[code][0], why: WHY[code][1], raw: e.message };
  // the host's P-256 check traps without naming the signature, so point at the byte that changed
  if (/crypto/i.test(e.message)) return { ok: false, part: flipped === null ? null : layout(bytes)(flipped), why: "A signature doesn't match.", raw: e.message };
  if (/^(Quote|quote|not a TDX|unsupported)/.test(code || e.message)) return { ok: false, part: null, why: "Not a TDX quote.", raw: e.message };
  return { ok: false, part: null, why: "Stellar did not answer.", raw: e.message };
}
