import { describe, expect, it } from "vitest";
import { Account, BASE_FEE, Contract, FeeBumpTransaction, Keypair, Networks, SorobanDataBuilder, Transaction, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { FEE_LIMIT, hashesOf, payWith } from "../../src/fee-bump.js";
import { TESTNET } from "../../src/networks.js";

const payer = Keypair.random();
const INCLUSION = Number(BASE_FEE);
/** The most a plain transaction can offer for resources: its fee field also holds the inclusion fee. */
const MOST = FEE_LIMIT - INCLUSION;

const call = () =>
  new TransactionBuilder(new Account(payer.publicKey(), "41"), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(TESTNET.sessionHub).call("get_session", xdr.ScVal.scvU64(1n)))
    .setTimeout(60)
    .build();
/** A simulation's answer, in the SDK's parsed form. */
const answer = (fee: number) =>
  ({ _parsed: true, id: "1", events: [], latestLedger: 1, minResourceFee: String(fee), transactionData: new SorobanDataBuilder().setResources(1_000_000, 200, 200).setResourceFee(fee), result: { auth: [], retval: xdr.ScVal.scvVoid() } }) as rpc.Api.SimulateTransactionSuccessResponse;
const priced = (fee: number) => payWith(payer, call(), answer(fee), fee);
const resourceFee = (tx: Transaction) => {
  const env = tx.toEnvelope();
  return env.type === "envelopeTypeTx" && env.value.tx.ext.type === "sorobanData" ? env.value.tx.ext.value.resourceFee : undefined;
};
const signed = (tx: Transaction | FeeBumpTransaction) => payer.verify(tx.hash(), tx.signatures[0].signature);

describe("a fee around the 32-bit limit", () => {
  it("one stroop under and right at it: a plain transaction, as always", () => {
    for (const fee of [MOST - 1, MOST]) {
      const tx = priced(fee) as Transaction;
      expect(tx).toBeInstanceOf(Transaction);
      expect(tx.fee).toBe(String(fee + INCLUSION));
      expect(resourceFee(tx)).toBe(BigInt(fee));
      expect(signed(tx)).toBe(true);
    }
  });

  it("one stroop over: a fee bump pays, and the transaction inside offers nothing", () => {
    const tx = priced(MOST + 1) as FeeBumpTransaction;
    expect(tx).toBeInstanceOf(FeeBumpTransaction);
    expect(tx.innerTransaction.fee).toBe("0");
    expect(resourceFee(tx.innerTransaction)).toBe(BigInt(MOST + 1));
    expect(BigInt(tx.fee)).toBeGreaterThanOrEqual(BigInt(MOST + 1) + 2n * BigInt(INCLUSION));
    expect(BigInt(tx.fee)).toBeGreaterThan(BigInt(FEE_LIMIT));
    expect([signed(tx), signed(tx.innerTransaction)]).toEqual([true, true]);
    expect(tx.feeSource).toBe(payer.publicKey());
  });

  it("carries a 1,245 XLM fee whole, and survives the wire", () => {
    const tx = priced(12_450_000_000) as FeeBumpTransaction;
    const back = TransactionBuilder.fromXDR(tx.toXDR(), Networks.TESTNET) as FeeBumpTransaction;
    expect(resourceFee(back.innerTransaction)).toBe(12_450_000_000n);
    expect(hashesOf(back)).toEqual(hashesOf(tx));
    expect(new Set(hashesOf(tx)).size).toBe(2);
  });

  it("uses one sequence number, and the same call, either way", () => {
    const [plain, wide] = [priced(MOST) as Transaction, (priced(MOST + 1) as FeeBumpTransaction).innerTransaction];
    expect([plain.sequence, wide.sequence]).toEqual(["42", "42"]);
    expect(wide.operations).toEqual(plain.operations);
  });
});
