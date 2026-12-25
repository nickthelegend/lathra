/**
 * Builds the rehearsal's own hub: contracts/session-hub with a test root where
 * Intel's is pinned. The change is made in a temporary copy of contracts/, so
 * the repository, and every build that ships, only ever knows Intel's root.
 *
 *   tsx deploy/phala/rehearsal/hub.ts <seeded simulator quote, hex file> <output folder>
 */
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { sha256Hex } from "../checks.js";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

export interface Signer {
  rootCertSha256: Buffer;
  rootKey: Buffer;
  mrsigner: Buffer;
  prodId: number;
  attributes: Buffer;
}

/** Who a quote says made it: the last certificate of its chain, and the identity of the quoting enclave. */
export function signerOf(quote: Uint8Array): Signer {
  const q = Buffer.from(quote);
  const pems = q.toString("latin1").match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  if (pems?.length !== 3) throw new Error("the quote does not carry a chain of three certificates");
  const root = new X509Certificate(pems[2]);
  const { x, y } = root.publicKey.export({ format: "jwk" });
  // v4: header 48, report 584, length 4, signature and key 128, certification type and length 6, then the QE report
  const qe = q.subarray(48 + 584 + 4 + 128 + 6);
  return {
    rootCertSha256: Buffer.from(sha256Hex(root.raw), "hex"),
    rootKey: Buffer.concat([Buffer.of(4), Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]),
    mrsigner: qe.subarray(128, 160),
    prodId: qe.readUInt16LE(256),
    attributes: qe.subarray(48, 64),
  };
}

const bytes = (b: Uint8Array) => `[${[...b].map((x) => `0x${x.toString(16).padStart(2, "0")}`).join(", ")}]`;

/** The hub's source with the test signer in place of Intel's, and with nothing left that says "attested". */
export function rehearsalSource(source: string, s: Signer): string {
  const swap = (what: string, pattern: RegExp, by: string) => {
    if (source.match(new RegExp(pattern, "g"))?.length !== 1) throw new Error(`contracts/session-hub changed: ${what} was not found exactly once`);
    source = source.replace(pattern, by);
  };
  const constant = (name: string, type: string, value: string) =>
    swap(name, new RegExp(`pub const ${name}: ${type.replace(/[[\]]/g, "\\$&")} = [^;]*;`), `pub const ${name}: ${type} = ${value};`);
  constant("INTEL_ROOT_PUBKEY", "[u8; 65]", bytes(s.rootKey));
  constant("INTEL_ROOT_CERT_SHA256", "[u8; 32]", bytes(s.rootCertSha256));
  constant("TD_QE_MRSIGNER", "[u8; 32]", bytes(s.mrsigner));
  constant("TD_QE_ISVPRODID", "u16", String(s.prodId));
  constant("TD_QE_ATTRIBUTES", "[u8; 16]", bytes(s.attributes));
  swap("venue()", /symbol_short!\("attested"\)/, 'symbol_short!("rehearsal")');
  swap("the QuoteVerified event", /topics = \["lathra", "attested"\]/, 'topics = ["lathra", "rehearsal"]');
  return source;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [quoteFile, out] = process.argv.slice(2);
  const signer = signerOf(Buffer.from(readFileSync(quoteFile, "utf8").trim(), "hex"));
  const dir = mkdtempSync(`${tmpdir()}/lathra-rehearsal-hub-`);
  // without the auction that pays on a proof: its tests need crates/, which isn't in the copy, and the rehearsal takes that contract from testnet
  cpSync(`${ROOT}contracts`, dir, { recursive: true, filter: (f) => !["target", "proven-auction"].some((x) => f.startsWith(`${ROOT}contracts/${x}`)) });
  cpSync(`${ROOT}deploy/phala/rehearsal/feed`, `${dir}/feed`, { recursive: true });
  const manifest = readFileSync(`${dir}/Cargo.toml`, "utf8");
  const members = 'members = ["session-hub", "beacon", "proven-auction"]';
  if (!manifest.includes(members)) throw new Error("contracts/Cargo.toml changed: its members are not the ones this script knows");
  writeFileSync(`${dir}/Cargo.toml`, manifest.replace(members, 'members = ["session-hub", "beacon", "feed"]'));
  const lib = `${dir}/session-hub/src/lib.rs`;
  writeFileSync(lib, rehearsalSource(readFileSync(lib, "utf8"), signer));
  for (const name of ["lathra-session-hub", "lathra-beacon", "rehearsal-feed"]) {
    const r = spawnSync("stellar", ["contract", "build", "--package", name, "--out-dir", out], { cwd: dir, stdio: "inherit" });
    if (r.status !== 0) throw new Error(`${name} did not build`);
  }
  // the public server's own contract, as it is
  const r = spawnSync("stellar", ["contract", "build", "--package", "lathra-session-hub", "--features", "practice", "--out-dir", `${out}/practice`], { cwd: dir, stdio: "inherit" });
  if (r.status !== 0) throw new Error("the practice hub did not build");
  rmSync(dir, { recursive: true });
}
