/**
 * Apps somebody makes and hands to a server as one wasm file (docs/BUILD.md). Such an app's address is `name@code`, the code being the
 * sha256 of the file: the name is for people, the code is the app.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { u64be } from "./digest.js";

const words = (s: string) => new TextEncoder().encode(s);
const hash = (...parts: Uint8Array[]) => sha256(new Uint8Array(parts.flatMap((p) => [...p])));
/** Nothing, for the apps a server has of its own. */
const code = (app: string) => (app.includes("@") ? [hexToBytes(app.split("@")[1])] : []);

export function appAddress(name: string, wasm: Uint8Array): string {
  if (!/^[a-z0-9-]{1,40}$/.test(name)) throw new Error("an app's name is 1 to 40 of a-z, 0-9 and -");
  return `${name}@${bytesToHex(sha256(wasm))}`;
}

/** What the opener puts on Stellar before the stakes move (`commitment` in crates/sequencer/src/session.rs). */
export function seedCommitment(app: string, seedHash: string): string {
  const [c] = code(app);
  return c ? bytesToHex(hash(words("lathra/seed/v2"), hexToBytes(seedHash), c)) : seedHash;
}

/** What the machine signs at the end: the log, hashed from the front, with the app's code before it (`log_root`, same file). */
export function logRoot(session: bigint, log: string[], app = ""): string {
  const c = code(app);
  let r = hash(words(c.length ? "lathra/log/v2" : "lathra/log/v1"), u64be(session), ...c);
  for (const h of log) r = hash(r, hexToBytes(h));
  return bytesToHex(r);
}
