/**
 * What /cheat does, on testnet with a wallet made here and no server at all: a finished auction and a finished draw are asked about again,
 * falsely. Every refusal is a transaction in a ledger with the contract's own reason, and the truth beside it is accepted.
 */
import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { ProvenAuction, TESTNET, Vrf, fetchRound, toStroops, type By, type Signer } from "../../src/index.js";
import { fundedAccount, record } from "./helpers.js";

const old = JSON.parse(readFileSync(new URL("../../../../deployments/proven-end.json", import.meta.url), "utf8")) as { session: string; winner: number; price: string; proof: string };
const AUCTION = BigInt(`0x${old.session}`), END = { winner: old.winner, price: toStroops(old.price), proof: old.proof };
const DRAW = "629c5d1c125e926c1c5f9566fb642f2aad4b105d3d4e8ad75be172f06edfce1d";
let signer: Signer;
beforeAll(async () => void ({ signer } = await fundedAccount()), 60_000);

it("another winner and another price are refused on the ledger, the truth is accepted there", async () => {
  const auction = await ProvenAuction.connect(TESTNET, signer);
  for (const [what, lie] of [["another winner", { winner: 4 }], ["a price 0.0000001 too high", { price: END.price + 1n }]] as const) {
    let accepted = false;
    const no = await auction.refusedCheck(AUCTION, { ...END, ...lie }, END, () => (accepted = true));
    expect([no.code, accepted]).toEqual(["ProofRefused", true]);
    record(`proven auction ${old.session}: check with ${what}, refused`, no.txHash, no.code);
  }
  // a lie that is none is not sent
  await expect(auction.refusedCheck(AUCTION, END, END)).rejects.toThrow("expected to be refused");
  // and beside a truth that is none nothing is sent either
  await expect(auction.refusedCheck(AUCTION, { ...END, winner: 4 }, { ...END, winner: 5 })).rejects.toMatchObject({ code: "ProofRefused" });
  const yes = await auction.checkTx(AUCTION, END);
  record(`proven auction ${old.session}: check with the true end`, yes.txHash, "accepted");
}, 180_000);

it("a proof with one changed bit and another drand round are refused on the ledger", async () => {
  const vrf = await Vrf.connect(TESTNET, signer);
  const { proof, round, value } = await vrf.checked(DRAW);
  const [{ signature }, before] = await Promise.all([fetchRound(round), fetchRound(round - 1)]);
  const truth: By = { proof, round, signature };
  const bent = proof.slice(0, -1) + (parseInt(proof.at(-1)!, 16) ^ 1).toString(16);
  for (const [what, lie, code] of [["one bit of the proof changed", { proof: bent }, "BadProof"], ["drand's round before", { signature: before.signature }, "InvalidRoundSignature"]] as const) {
    const no = await vrf.refusedCheck(DRAW, { ...truth, ...lie }, truth);
    expect(no.code).toBe(code);
    record(`vrf check with ${what}, refused`, no.txHash, code);
  }
  const yes = await vrf.checkTx(DRAW, truth);
  expect(yes.result).toBe(value);
  record("vrf check with the true proof and round", yes.txHash, yes.result);
}, 180_000);
