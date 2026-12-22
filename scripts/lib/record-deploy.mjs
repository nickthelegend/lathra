// Records one deployment in deployments/testnet.json; the contract it replaces moves to `history`.
//   node record-deploy.mjs <file> <name> <contract> <wasmHash> <uploadTx> <deployTx>
import { readFileSync, writeFileSync } from "node:fs";

const [file, name, contract, wasmHash, uploadTx, deployTx] = process.argv.slice(2);
const d = JSON.parse(readFileSync(file, "utf8"));
const old = d[name];
if (old) (d.history ??= []).push({ name, ...old, retiredBy: contract });
d[name] = { contract, wasmHash, uploadTx, deployTx, deployedAt: new Date().toISOString() };
writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
