/** The rows of deployments/testnet-runs.jsonl that say the contract refused something, and the error each one names. */
import { readFileSync } from "node:fs";
import { HUB_ERRORS } from "../../packages/sdk/src/index.js";

interface Run {
  label: string;
  tx: string | null;
  result: unknown;
}
const rows = readFileSync(new URL("../../deployments/testnet-runs.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Run);
export const REFUSED = rows
  .filter((r) => r.tx && /REFUSED|, refused$/.test(r.label))
  .map((r) => ({ tx: r.tx!, says: Object.values(HUB_ERRORS).find((e) => `${r.label} ${String(r.result)}`.includes(e)) }));
