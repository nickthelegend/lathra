/**
 * Off-chain reading of an Intel TDX DCAP quote (v4/v5): the fields a user
 * wants to see before trusting an enclave. Parsing only; the signatures are
 * checked by the SessionHub contract (`checkAttestation` simulates that call).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export interface TdxQuoteInfo {
  version: number;
  teeType: number;
  qeSvn: number;
  pceSvn: number;
  mrtd: string;
  rtmr0: string;
  rtmr1: string;
  rtmr2: string;
  rtmr3: string;
  reportData: string;
  tdAttributes: string;
  debug: boolean;
  /** sha256(MRTD || RTMR0..3): the SessionHub allowlist key */
  measurement: string;
  /** sha256 of the whole quote */
  quoteHash: string;
}

const REPORT_SIZES: Record<number, number> = { 2: 584, 3: 648, 4: 885 };

export function parseTdxQuote(q: Uint8Array): TdxQuoteInfo {
  if (q.length < 48 + 584) throw new Error(`quote too short (${q.length} bytes)`);
  const dv = new DataView(q.buffer, q.byteOffset, q.byteLength);
  const version = dv.getUint16(0, true);
  const teeType = dv.getUint32(4, true);
  if (version !== 4 && version !== 5) throw new Error(`unsupported quote version ${version}`);
  if (teeType !== 0x81) throw new Error(`not a TDX quote (tee type 0x${teeType.toString(16)})`);
  let at = 48;
  if (version === 5) {
    const type = dv.getUint16(48, true);
    const size = dv.getUint32(50, true);
    if (REPORT_SIZES[type] !== size) throw new Error(`unsupported v5 body type ${type} size ${size}`);
    at = 54;
  }
  const f = (a: number, b: number) => q.subarray(at + a, at + b);
  const mrtd = f(136, 184);
  const rtmrs = [f(328, 376), f(376, 424), f(424, 472), f(472, 520)];
  const m = new Uint8Array(48 * 5);
  m.set(mrtd, 0);
  rtmrs.forEach((r, i) => m.set(r, 48 * (i + 1)));
  const attrs = f(120, 128);
  return {
    version,
    teeType,
    qeSvn: dv.getUint16(8, true),
    pceSvn: dv.getUint16(10, true),
    mrtd: bytesToHex(mrtd),
    rtmr0: bytesToHex(rtmrs[0]),
    rtmr1: bytesToHex(rtmrs[1]),
    rtmr2: bytesToHex(rtmrs[2]),
    rtmr3: bytesToHex(rtmrs[3]),
    reportData: bytesToHex(f(520, 584)),
    tdAttributes: bytesToHex(attrs),
    debug: attrs[0] !== 0,
    measurement: bytesToHex(sha256(m)),
    quoteHash: bytesToHex(sha256(q)),
  };
}
