/** Deploy a fresh immutable contract. No Stellar CLI identity, keys on disk or mainnet option. */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { Address, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { TESTNET, friendbot } from "../packages/sdk/src/index.js";
import { payWith, sendOnce } from "../packages/sdk/src/fee-bump.js";

const wasm = readFileSync("target/contracts/wasm32v1-none/release/lathra_open_tender.wasm");
const server = new rpc.Server(TESTNET.rpcUrl);
const payer = Keypair.random();
await friendbot(TESTNET, payer.publicKey());
async function send(label: string, op: xdr.Operation) {
  const tx = new TransactionBuilder(await server.getAccount(payer.publicKey()), { fee: "1000", networkPassphrase: TESTNET.passphrase })
    .addOperation(op).setTimeout(90).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(sim.error);
  const { hash, got } = await sendOnce(server, payWith(payer, tx, sim, Math.ceil(Number(sim.minResourceFee) * 1.1) + 10_000_000));
  if (got.status !== rpc.Api.GetTransactionStatus.SUCCESS || !got.returnValue) throw new Error(`${label} failed on testnet in ${hash}.`);
  const value = scValToNative(got.returnValue);
  const result = typeof value === "string" ? value : Buffer.from(value).toString("hex");
  console.log(label, hash, result);
  appendFileSync("deployments/testnet-runs.jsonl", JSON.stringify({ at: new Date().toISOString(), label, tx: hash, result }) + "\n");
  return { hash, result };
}
const upload = await send("upload openTender wasm", Operation.uploadContractWasm({ wasm }));
const deploy = await send("deploy openTender", Operation.createCustomContract({
  address: new Address(payer.publicKey()), wasmHash: Buffer.from(upload.result, "hex"),
}));
execFileSync(process.execPath, ["scripts/lib/record-deploy.mjs", "deployments/testnet.json", "openTender",
  deploy.result, upload.result, upload.hash, deploy.hash]);
