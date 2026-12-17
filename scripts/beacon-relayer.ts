/**
 * Beacon relayer: posts drand quicknet rounds to the beacon contract, where
 * each one is checked with a BLS12-381 pairing before it is stored. Anyone can
 * run it; a bad round is rejected on chain, so the relayer is not trusted.
 *
 *   pnpm relayer                 # every 60 s: the latest round + rounds open sessions wait on
 *   pnpm relayer --once          # one pass, then exit
 *   pnpm relayer --interval 30
 *
 * Signs with a fresh friendbot-funded testnet account (no key on disk).
 */
import { appendFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import {
  BeaconContract,
  SessionHub,
  TESTNET,
  fetchRound,
  friendbot,
  keypairSigner,
  roundAt,
  txUrl,
} from "../packages/sdk/src/index.js";

const args = process.argv.slice(2);
const once = args.includes("--once");
const i = args.indexOf("--interval");
const intervalS = i >= 0 ? Number(args[i + 1]) : 60;
const RUNS = new URL("../deployments/testnet-runs.jsonl", import.meta.url);

const kp = Keypair.random();
await friendbot(TESTNET, kp.publicKey());
const signer = keypairSigner(kp, TESTNET.passphrase);
const beacon = await BeaconContract.connect(TESTNET, signer);
const hub = await SessionHub.connect(TESTNET);
console.log(`relayer ${kp.publicKey()} -> beacon ${TESTNET.beacon}`);

async function post(round: number | "latest", why: string) {
  const r = await beacon.submit(round);
  console.log(`round ${r.drand.round} (${why}): ${txUrl(TESTNET, r.txHash)}`);
  appendFileSync(
    RUNS,
    JSON.stringify({
      at: new Date().toISOString(),
      label: `relayer: beacon.submit round ${r.drand.round} (${why}), verified on chain by pairing check`,
      tx: r.txHash,
      result: { round: r.drand.round, randomness: r.result.randomness },
    }) + "\n",
  );
}

async function pass() {
  const nowRound = roundAt(Math.floor(Date.now() / 1000));
  // rounds that open sessions are waiting on (settle needs them on chain)
  const sessions = await hub.listSessions(25);
  for (const s of sessions) {
    const round = Number(s.beaconRound);
    if (s.status !== "open" || round > nowRound) continue;
    if (await beacon.getRound(round)) continue;
    await post(round, `session #${s.id}`);
  }
  await post("latest", "latest");
}

for (;;) {
  try {
    await pass();
  } catch (e) {
    console.error(`relayer pass failed: ${(e as Error).message}`);
    if (once) process.exit(1);
  }
  if (once) break;
  await new Promise((r) => setTimeout(r, intervalS * 1000));
}
