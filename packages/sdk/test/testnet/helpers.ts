import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, friendbot, keypairSigner } from "../../src/index.js";

export const RUNS = new URL("../../../../deployments/testnet-runs.jsonl", import.meta.url);

/** Appends a confirmed testnet transaction to deployments/testnet-runs.jsonl. */
export function record(label: string, tx: string | null, result: unknown) {
  const line = { at: new Date().toISOString(), label, tx, result };
  appendFileSync(RUNS, JSON.stringify(line, (_k, v) => (typeof v === "bigint" ? String(v) : v)) + "\n");
}

export async function fundedAccount() {
  const kp = Keypair.random();
  await friendbot(TESTNET, kp.publicKey());
  return { kp, signer: keypairSigner(kp, TESTNET.passphrase) };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs an operator call through the stellar CLI with the deployer identity,
 * so its secret never enters this process. Returns the tx hash.
 */
export function adminInvokeTx(fn: string, args: string[]): string {
  const r = spawnSync(
    "stellar",
    [
      "contract", "invoke", "--id", TESTNET.sessionHub,
      "--source", process.env.LATHRA_ADMIN ?? "lathra-deployer",
      "--network", "testnet", "--", fn, ...args,
    ],
    { encoding: "utf8", env: { ...process.env, STELLAR_NO_UPDATE_CHECK: "1" } },
  );
  if (r.status !== 0) {
    const why = (r.stderr || "").split("\n").filter((l) => /error/i.test(l)).join(" ").slice(0, 400);
    throw new Error(`stellar ${fn} failed: ${why}`);
  }
  const m = /Signing transaction: ([0-9a-f]{64})/.exec(r.stderr);
  if (!m) throw new Error(`no tx hash in the CLI output for ${fn}`);
  return m[1];
}
