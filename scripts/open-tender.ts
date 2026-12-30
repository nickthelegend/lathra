/** pnpm exec tsx scripts/open-tender.ts — a real round, including a ledger refusal. */
import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { BeaconContract, TESTNET, decryptBid, fetchRound, friendbot, futureRound, keypairSigner,
  openBids, openTender, readTender, roundTime, sealBid, settleTender, tenderHandle, toStroops } from "../packages/sdk/src/index.js";

const [buyer, alice, bob] = await Promise.all(Array.from({ length: 3 }, async () => {
  const kp = Keypair.random();
  await friendbot(TESTNET, kp.publicKey());
  return keypairSigner(kp, TESTNET.passphrase, () => {});
}));
const round = futureRound(90);
const terms = { job: "Supply 200 school chairs", budget: toStroops("20"), deposit: toStroops("1"), round, window: 120 };
const { result: tender, txHash } = await openTender(buyer, terms);
const id = tender.toString(16).padStart(16, "0");
const txs: Record<string, string> = {};
function record(step: string, tx: string, result: string) {
  const label = `open tender ${id} ${step}`;
  txs[step] = tx;
  console.log(label, tx, result);
  appendFileSync("deployments/testnet-runs.jsonl", JSON.stringify({ at: new Date().toISOString(), label, tx, result }) + "\n");
}
record("create", txHash, String(round));
for (const [bidder, price] of [[alice, "8"], [bob, "6.5"]] as const) {
  record("bid " + bidder.publicKey, (await sealBid(bidder, tender, toStroops(price), terms.deposit)).txHash, "sealed");
}
const state = await readTender(tender);
assert.equal(state.bids.length, 2);
const beacon = await BeaconContract.connect(TESTNET, buyer);
async function waitFor(at: bigint) {
  const ms = Number(at) * 1000 - Date.now();
  console.log("Waiting until", new Date(Number(at) * 1000).toISOString());
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
  for (let i = 0; i < 30; i++) {
    if (roundTime(Number(await beacon.currentRound())) >= Number(at)) return;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("The ledger clock has not reached the deadline.");
}
await waitFor(state.release);
const signature = await fetchRound(Number(round));
if (!(await beacon.getRound(round))) record("beacon", (await beacon.submit(signature)).txHash, signature.randomness);
const h = await tenderHandle(buyer);
const first = state.bids[0];
const { sigma, message } = decryptBid(signature.signature, tender, first.bidder, first);
const truth = { tender, bidder: first.bidder, sigma: Buffer.from(sigma), message: Buffer.from(message) };
const changed = Buffer.from(message);
changed[7] ^= 1;
const refused = await h.refusedBeside("open", truth, { ...truth, message: changed });
assert.equal(refused.code, "WrongOpening");
record("REFUSED", refused.txHash, refused.code);
const refusal = await new rpc.Server(TESTNET.rpcUrl).getTransaction(refused.txHash);
if (refusal.status !== rpc.Api.GetTransactionStatus.FAILED || !refusal.diagnosticEventsXdr?.length) throw new Error("Missing ledger diagnostics.");
const events = refusal.diagnosticEventsXdr.map((x) => x.toXDR("base64"));
const opened = await openBids(buyer, tender, { sent: (step, hash, bidder) => record(step + " " + bidder, hash, "accepted") });
assert.deepEqual(opened.malformed, []);
assert.deepEqual(opened.prices.map((p) => p.price), [toStroops("8"), toStroops("6.5")]);
await waitFor(state.close);
const paid = await settleTender(alice, tender);
record("settle", paid.txHash, String(paid.result));
const end = await readTender(tender);
assert.ok(end.settled && end.winner === bob.publicKey);
assert.equal(end.bids[1].price, toStroops("6.5"));
assert.equal(end.owed.length, 0);
writeFileSync("deployments/open-tender.json", JSON.stringify({ id, round: Number(round), winner: end.winner, price: "6.5", txs, events }, null, 2) + "\n");
