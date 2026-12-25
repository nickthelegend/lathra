/**
 * Plays one auction with all six seats, by wallets made here, on Stellar testnet, and writes its end to `deployments/proven-end.json`: the
 * end that `pnpm verify` and the site ask the live contract about. Run it once after a deployment of the proven auction.
 *   pnpm tsx scripts/proven-end.ts
 * Needs a running server: `pnpm start` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { appendFileSync, writeFileSync } from "node:fs";
import { Keypair, rpc, scValToNative } from "@stellar/stellar-sdk";
import { ProvenAuction, TESTNET, connect, fromStroops, toStroops, type LiveSession } from "../packages/sdk/src/index.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
const BIDS = ["6.5", "9.25", "8.1", "3", "7.75"]; // seat 2 wins and pays 8.1
const at = (file: string) => new URL(`../deployments/${file}`, import.meta.url);

const all: LiveSession[] = [];
for (let seat = 0; seat < 6; seat++) {
  const l = await connect(Keypair.random(), { server });
  all.push(await (seat ? l.open(all[0].id) : l.open("auction", { players: [l.address, ...Array<string>(5).fill("free")], stake: 10, params: { item: "A lantern" } })));
}
await Promise.all(all.map((s, seat) => s.deposit(seat ? { bid: BIDS[seat - 1] } : {})));
const [{ txHash, payouts, refunded }] = await Promise.all(all.map((s) => s.settle()));
if (refunded) throw new Error(`auction ${all[0].id} ended in a refund`);

// from the ledger, not from what we were told
const auction = await ProvenAuction.connect(TESTNET);
const [end, on, tx, paid] = await Promise.all([
  auction.endIn(txHash),
  auction.getSession(all[0].number),
  new rpc.Server(TESTNET.rpcUrl).getTransaction(txHash),
  fetch(`https://horizon-testnet.stellar.org/transactions/${txHash}`).then((r) => r.json() as Promise<{ fee_charged: string }>),
]);
if (on.status !== "settled" || end.winner !== 2 || end.price !== toStroops("8.1")) throw new Error(`auction ${all[0].id} ended with ${end.winner} and ${end.price}`);
await auction.check(on.id, end);
if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Stellar's RPC does not have ${txHash}`);
const metric = (tx.diagnosticEventsXdr ?? []).map((e) => e.event.body.v0).map((e) => [...e.topics, e.data].map((v) => scValToNative(v) as unknown)).find(([kind, name]) => kind === "core_metrics" && name === "cpu_insn");
if (!metric) throw new Error("Stellar's RPC does not say how many instructions the payout took");

const price = fromStroops(end.price);
writeFileSync(at("proven-end.json"), `${JSON.stringify({ contract: TESTNET.provenAuction, session: all[0].id, players: 6, stake: fromStroops(on.stake), winner: end.winner, price, proof: end.proof, tx: txHash, instructions: Number(metric[2]), fee: fromStroops(BigInt(paid.fee_charged)) }, null, 2)}\n`);
appendFileSync(at("testnet-runs.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), label: `proven auction ${all[0].id}: settle by the proof, all six seats`, tx: txHash, result: payouts })}\n`);
console.log(`Auction ${all[0].id}: seat ${end.winner} pays ${price} XLM. ${Number(metric[2]).toLocaleString("en")} instructions, ${fromStroops(BigInt(paid.fee_charged))} XLM fee, ${txHash}`);
process.exit(0);
