/** One claim, one transaction: /proof, the README and the submission form may not drift apart. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { CLAIMS, MAIN } from "../../apps/web/src/lib/claims.js";
import { MACHINE, machineOf } from "../../apps/web/src/lib/machines.js";
import { REFUSED } from "../lib/refused.js";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const hashes = (text: string) => [...text.matchAll(/\/tx\/([0-9a-f]{64})/g)].map((m) => m[1]);
/** The part of a document under one heading. */
function under(path: string, heading: string) {
  const text = read(path);
  const from = text.indexOf(`\n${heading}\n`);
  expect(from, `${path} has "${heading}"`).toBeGreaterThan(-1);
  const to = text.indexOf("\n## ", from + 5);
  return text.slice(from, to < 0 ? undefined : to);
}
const main = CLAIMS.slice(0, MAIN).map((c) => c.tx);

it("the README and the form show the first twelve claims of /proof, in the same order", () => {
  expect(hashes(under("README.md", "## Proof"))).toEqual(main);
  expect(hashes(under("HACKATHON_SUBMISSION_FORM.md", "## Transactions"))).toEqual(main);
});

it("docs/PROOF.md has every claim of /proof, above the part about replaced contracts", () => {
  const live = hashes(read("docs/PROOF.md").split("\n## On contracts since replaced")[0]!);
  expect(CLAIMS.filter((c) => !live.includes(c.tx)).map((c) => c.say)).toEqual([]);
});

it("no claim uses a transaction from before the live contracts were deployed", () => {
  const d = JSON.parse(read("deployments/testnet.json")) as Record<"sessionHub" | "practiceHub" | "beacon", { deployedAt: string }>;
  const live = [d.sessionHub, d.practiceHub, d.beacon].map((c) => c.deployedAt).sort().at(0)!;
  const runs = read("deployments/testnet-runs.jsonl").trim().split("\n").map((l) => JSON.parse(l) as { at: string; tx: string | null });
  for (const c of CLAIMS) expect(runs.find((r) => r.tx === c.tx)?.at ?? "not in the list of runs", c.say).toMatch(/^2026/);
  expect(CLAIMS.filter((c) => runs.find((r) => r.tx === c.tx)!.at < live).map((c) => c.say)).toEqual([]);
});

it("every run the list calls refused names the contract's error, which `pnpm verify` compares with the ledger's", () => {
  expect(REFUSED.length).toBeGreaterThan(25);
  expect(REFUSED.filter((r) => !r.says)).toEqual([]);
});

it("a short hash in the text is the hash it links to", () => {
  const wrong = ["README.md", "docs/PROOF.md"].flatMap((path) => [...read(path).matchAll(/\[`([0-9a-f]+)…([0-9a-f]+)`\]\([^)]*\/tx\/([0-9a-f]{64})\)/g)])
    .filter(([, from, to, hash]) => !hash!.startsWith(from!) || !hash!.endsWith(to!));
  expect(wrong.map((m) => m[0])).toEqual([]);
});

it("no transaction is used for two claims", () => {
  expect(new Set(CLAIMS.map((c) => c.tx)).size).toBe(CLAIMS.length);
});

it("the Verify page's two quotes are the machine's own and Intel's sample, byte for byte", () => {
  const file = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url)).toString("hex");
  const { quote } = JSON.parse(read("docs/proof/2026-12-23/attestation.json")) as { quote: string };
  expect(file("apps/web/public/samples/our_machine_2026-12-23.bin")).toBe(quote.replace(/^0x/, ""));
  expect(file("apps/web/public/samples/tdx_quote_v4.bin")).toBe(file("fixtures/dcap/tdx_quote"));
});

it("the landing's quote is the one of December 25's machine, as Stellar has it", () => {
  const quote = readFileSync(new URL(`../../apps/web/public${MACHINE.quote}`, import.meta.url));
  expect(machineOf(createHash("sha256").update(quote).digest("hex"))?.ran).toBe("Dec 25");
  expect(read("docs/WHAT-IS-REAL.md")).toContain(`/tx/${MACHINE.tx}`);
});
