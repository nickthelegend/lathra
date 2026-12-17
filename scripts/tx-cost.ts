/**
 * Prints the Soroban resources a confirmed testnet transaction declared
 * (the instruction budget comes from simulating the call) and the fee charged.
 *   pnpm tsx scripts/tx-cost.ts <tx hash> [...]
 */
import { rpc } from "@stellar/stellar-sdk";

const server = new rpc.Server("https://soroban-testnet.stellar.org");
for (const hash of process.argv.slice(2)) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tx: any = await server.getTransaction(hash);
  if (tx.status !== "SUCCESS") {
    console.log(JSON.stringify({ hash, status: tx.status }));
    continue;
  }
  const res = tx.envelopeXdr.v1.tx.ext.sorobanData?.resources;
  console.log(
    JSON.stringify({
      hash,
      ledger: tx.ledger,
      instructions: res?.instructions ?? null,
      diskReadBytes: res?.diskReadBytes ?? null,
      writeBytes: res?.writeBytes ?? null,
      feeChargedStroops: String(tx.resultXdr.feeCharged),
    }),
  );
}
