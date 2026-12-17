/**
 * Refunds a timed-out session (anyone may call; funds go back to the depositors).
 *   pnpm tsx scripts/refund.ts <session id> [...]
 */
import { Keypair } from "@stellar/stellar-sdk";
import { SessionHub, TESTNET, friendbot, keypairSigner } from "../packages/sdk/src/index.js";
import { appendFileSync } from "node:fs";

const kp = Keypair.random();
await friendbot(TESTNET, kp.publicKey());
const hub = await SessionHub.connect(TESTNET, keypairSigner(kp, TESTNET.passphrase));
for (const arg of process.argv.slice(2)) {
  const id = BigInt(arg);
  const s = await hub.getSession(id);
  if (s.status !== "open") {
    console.log(`#${id}: already ${s.status}`);
    continue;
  }
  const r = await hub.refund(id);
  console.log(`#${id}: refunded ${r.result} stroops, tx ${r.txHash}`);
  appendFileSync(
    new URL("../deployments/testnet-runs.jsonl", import.meta.url),
    JSON.stringify({ at: new Date().toISOString(), label: `refund #${id}: timed-out session from an earlier test run, deposits returned (called by a fresh account)`, tx: r.txHash, result: String(r.result) }) + "\n",
  );
}
