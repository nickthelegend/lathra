import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { Keypair, rpc } from "@stellar/stellar-sdk";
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
  // Horizon can be a ledger behind Friendbot
  for (let i = 0; i < 20 && !(await fetch(`https://horizon-testnet.stellar.org/accounts/${kp.publicKey()}`)).ok; i++) await sleep(1000);
  return { kp, signer: keypairSigner(kp, TESTNET.passphrase) };
}

/** Waits until Horizon has the ledger that the RPC has now: right after a transaction it can be behind. */
export async function caughtUp() {
  const { sequence } = await new rpc.Server(TESTNET.rpcUrl).getLatestLedger();
  for (let i = 0; i < 30; i++) {
    const { history_latest_ledger } = (await (await fetch("https://horizon-testnet.stellar.org")).json()) as { history_latest_ledger: number };
    if (history_latest_ledger >= sequence) return;
    await sleep(1000);
  }
  throw new Error(`Horizon has no ledger ${sequence} after 30 s`);
}

/** Every fee the network has charged this account, in stroops, from Horizon. */
export async function feesPaid(address: string): Promise<bigint> {
  const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${address}/transactions?limit=200&include_failed=true`);
  if (!r.ok) throw new Error(`Horizon answered ${r.status}`);
  const { _embedded } = (await r.json()) as { _embedded: { records: { fee_account: string; fee_charged: string }[] } };
  return _embedded.records.filter((t) => t.fee_account === address).reduce((sum, t) => sum + BigInt(t.fee_charged), 0n);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs an operator call through the stellar CLI with the identity in LATHRA_ADMIN,
 * so its secret never enters this process. Returns the tx hash.
 */
export function adminInvokeTx(fn: string, args: string[]): string {
  const r = spawnSync(
    "stellar",
    [
      "contract", "invoke", "--id", TESTNET.sessionHub,
      "--source", process.env.LATHRA_ADMIN!,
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
