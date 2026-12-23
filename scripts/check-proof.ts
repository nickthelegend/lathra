/**
 * Checks the saved proof of a secure machine that ran Lathra. The machine itself is not needed: everything
 * comes from the folder and from Stellar.
 *
 *   pnpm proof [docs/proof/2026-12-23]
 *
 * Two checks need other programs, and the folder's README has their commands: Intel's current lists
 * (lathra-verifier) and the operating system's measurements, recomputed (dstack's own verifier).
 */
import { readFileSync } from "node:fs";
import { bootEvents, measuredApp, sha256Hex } from "../deploy/phala/checks.js";
import { SessionHub, TESTNET, checkAttestationKeys, hexToBytes, parseTdxQuote, type SequencerAttestation } from "../packages/sdk/src/index.js";

const dir = process.argv[2] ?? "docs/proof/2026-12-23";
const read = (f: string) => readFileSync(`${dir}/${f}`, "utf8");
let bad = 0;
function check(what: string, holds: () => boolean | string) {
  let r: boolean | string;
  try {
    r = holds();
  } catch (e) {
    r = false;
    what += `: ${(e as Error).message}`;
  }
  if (r === false) bad++;
  console.log(`  ${r === false ? "FAIL" : "ok  "}    ${what}${typeof r === "string" ? `: ${r}` : ""}`);
}

const att = JSON.parse(read("attestation.json")) as SequencerAttestation;
const q = parseTdxQuote(hexToBytes(att.quote));
const about = JSON.parse(read("about.json")) as { image: string; os: { name: string; hash: string }; rounds: string[] };

console.log(`Quote ${att.quoteHash}\n\nFrom the saved files`);
check("the quote is the one that names this fingerprint", () => sha256Hex(hexToBytes(att.quote)) === att.quoteHash);
check("the machine was not in debug mode", () => !q.debug);
check("the quote covers the signing keys and the key orders were locked to", () => { const k = checkAttestationKeys(att); return k.enclaveBound && k.orderKeyBound; });
let events = new Map<string, string>();
check("the boot record adds up to the quote's RTMR3", () => { events = bootEvents(att.eventLog, q.rtmr3); return `${events.size} events`; });
check(`the operating system is ${about.os.name}, by the hash dstack publishes`, () => events.get("os-image-hash") === about.os.hash);
check("the machine was started with exactly these settings, and they name our program", () => {
  const app = measuredApp(read("app-compose.json"), events);
  if (Object.keys(app.extras).length) throw new Error(`they also hold ${Object.keys(app.extras).join(", ")}`);
  const images = [...app.compose.matchAll(/^\s*image:\s*(\S+)$/gm)].map((m) => m[1]);
  return images.length === 1 && images[0] === about.image && about.image;
});

console.log("\nFrom Stellar");
const hub = await SessionHub.connect(TESTNET);
const [recorded, enclave, ...rounds] = await Promise.all([hub.getAttestation(att.quoteHash), hub.getEnclave(att.sessionKey), ...about.rounds.map((id) => hub.getSession(BigInt(id)))]);
check("the contract verified this quote: Intel signed it", () => !!recorded && recorded.measurement === q.measurement && new Date(recorded.verifiedAt * 1000).toISOString());
check("the contract took the machine's key because of this quote", () => !!enclave?.attested && enclave.quoteHash === att.quoteHash && (enclave.revoked ? "and refuses it by now, because the machine is deleted" : true));
about.rounds.forEach((id, i) => check(`round ${id} was settled with that key`, () => rounds[i].status === "settled" && rounds[i].enclave === att.sessionKey && `paid ${rounds[i].payouts.map((p) => (Number(p) / 1e7).toFixed(2)).join(" and ")} USDC`));
console.log(bad ? `\n${bad} did not hold.` : "\nEverything holds. The machine is not needed for any of this.");
process.exit(bad ? 1 : 0);
