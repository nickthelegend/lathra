/**
 * Refunds a timed-out session (anyone may call; funds go back to the depositors).
 *   pnpm tsx scripts/refund.ts <session> [...]
 * A session is 16 hex characters, as in a link to it, or the number Stellar has. It is looked for on both contracts.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { SessionHub, TESTNET, friendbot, keypairSigner, practiceNet, type LathraError } from "../packages/sdk/src/index.js";
import { appendFileSync } from "node:fs";

const kp = Keypair.random();
await friendbot(TESTNET, kp.publicKey());
const hubs = await Promise.all([practiceNet(TESTNET), TESTNET].map((net) => SessionHub.connect(net, keypairSigner(kp, TESTNET.passphrase))));
for (const arg of process.argv.slice(2)) {
  const id = BigInt(/^[0-9a-f]{16}$/.test(arg) ? `0x${arg}` : arg);
  const found = await Promise.all(hubs.map((hub) => hub.getSession(id).then((s) => ({ hub, s }), (e: LathraError) => (e.code === "UnknownSession" ? null : Promise.reject(e)))));
  const at = found.find(Boolean);
  if (!at) throw new Error(`#${arg}: neither contract knows this session`);
  const { hub, s } = at;
  if (s.status !== "open") {
    console.log(`#${id}: already ${s.status}`);
    continue;
  }
  if (Date.now() / 1000 < s.timeoutAt) {
    console.log(`#${id}: the stakes can come back from ${new Date(s.timeoutAt * 1000).toISOString()} on`);
    process.exitCode = 1;
    continue;
  }
  const r = await hub.refund(id);
  console.log(`#${id}: refunded ${r.result} stroops, tx ${r.txHash}`);
  appendFileSync(
    new URL("../deployments/testnet-runs.jsonl", import.meta.url),
    JSON.stringify({ at: new Date().toISOString(), label: `refund #${id}: timed-out session from an earlier test run, deposits returned (called by a fresh account)`, tx: r.txHash, result: String(r.result) }) + "\n",
  );
}
