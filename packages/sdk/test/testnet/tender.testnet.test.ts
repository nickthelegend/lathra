/**
 * The sealed tender of examples/tender, as /demos/tender plays it: a school and three companies, all of them wallets made here. The lowest
 * offer wins, the other two are told to nobody, and between the result and the payout a company that lost tries to take the money.
 *
 * Needs a running server: `pnpm start` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { connect, deploy, settleArgs, toStroops, type Result } from "../../src/index.js";
import { record } from "./helpers.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
const WASM = new Uint8Array(readFileSync(new URL("../../../../apps/web/public/tender.wasm", import.meta.url)));
const OFFERS = ["9.1234567", "4.7654321", "6.3141592"];

it("the lowest of three offers wins, the others stay secret, and nobody else is paid", async () => {
  const app = await deploy(WASM, { name: "tender", server });
  const seats = await Promise.all([0, 1, 2, 3].map(() => connect(Keypair.random(), { server })));
  const school = await seats[0].open(app, { players: [seats[0].address, "free", "free", "free"], stake: 20, params: { job: "200 chairs for a school" } });
  const sessions = [school];
  for (const l of seats.slice(1)) sessions.push(await l.open(school.id));
  const told: string[] = [];
  const given = Promise.all(sessions.map((s) => new Promise((ok) => s.on("message", (m) => (told.push(JSON.stringify(m)), m.type === "given" && ok(m))))));
  const signed = new Promise<Result>((ok) => sessions[1].on("result", ok));
  const [{ txs }] = await Promise.all(sessions.map((s) => s.deposit()));
  for (const t of txs) record(`tender ${school.id}: ${t.what}, by the school`, t.txHash, null);
  await Promise.all(OFFERS.map((price, i) => sessions[i + 1].send({ price })));
  const result = await signed;
  expect(result.payouts).toEqual(["15.2345679", "20", "24.7654321", "20"]);
  expect(await given).toEqual(Array(4).fill({ type: "given", seat: 2, price: "4.7654321" }));
  for (const lost of [OFFERS[0], OFFERS[2]]) expect(told.filter((m) => m.includes(lost))).toEqual([]);
  const open = await (await fetch(`${server}/apps/${app}/sessions/${school.id}`)).text();
  expect([OFFERS[0], OFFERS[2]].filter((o) => open.includes(o))).toEqual([]);

  // the company in seat 1 asks for the winner's money, with the server's own signatures
  const { hub, beacon, enclave } = seats[1];
  if (!(await beacon.getRound(result.drandRound))) await beacon.submit(result.drandRound);
  const stolen = [result.payouts[0], result.payouts[2], result.payouts[1], result.payouts[3]].map(toStroops);
  const no = await hub.refusedSettle({ ...settleArgs(result), payouts: stolen }, enclave);
  expect(no.code).toBe("SignatureInvalid");
  record(`tender ${school.id}: settle with the winner's money for a company that lost, refused`, no.txHash, no.code);
  expect((await hub.getSession(school.number)).status).toBe("open");

  const ends = await Promise.all(sessions.map((s) => s.settle()));
  expect(new Set(ends.map((e) => e.txHash)).size).toBe(1);
  expect(ends[0].payouts).toEqual(result.payouts);
  record(`tender ${school.id}: settle, the lowest offer is paid`, ends[0].txHash, ends[0].payouts);
}, 300_000);
