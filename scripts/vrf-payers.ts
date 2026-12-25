// The accounts a server pays `prove` and `finish` with (crates/sequencer/src/vrf.rs). Makes them on testnet, one secret seed a line in a
// file only its owner can read, and prints their addresses. Never the seeds. If the file is there, it only prints.
//   pnpm exec tsx scripts/vrf-payers.ts <file outside the repository> [how many: 5]
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, balances, friendbot } from "../packages/sdk/src/index.js";

const [file, many = "5"] = process.argv.slice(2);
if (!file) throw new Error("Setup required: name the file, outside the repository");
if (!existsSync(file)) {
  const made = Array.from({ length: Number(many) }, () => Keypair.random());
  writeFileSync(file, made.map((k) => `${k.secret()}\n`).join(""), { mode: 0o600, flag: "wx" });
}
if (statSync(file).mode & 0o077) throw new Error(`${file} can be read by others: chmod 600 it first`);
for (const [i, line] of readFileSync(file, "utf8").trim().split("\n").entries()) {
  let address: string;
  try {
    address = Keypair.fromSecret(line.trim()).publicKey();
  } catch {
    throw new Error(`line ${i + 1} of ${file} is not a secret seed`);
  }
  const has = () => balances(address).catch(() => null);
  let have = await has();
  if (!have) {
    await friendbot(TESTNET, address);
    for (let n = 0; n < 20 && !have; n++) have = (await has()) ?? (await new Promise((r) => setTimeout(r, 1500)), null);
  }
  console.log(address, have ? `${have.xlm} XLM` : "not on Stellar yet");
}
