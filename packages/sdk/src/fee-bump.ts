// Soroban transactions that cost more than 429 XLM, and sending them without ever paying twice.
//
// A transaction's own fee field is 32 bits of stroops, so it stops at 429.4967295 XLM. A fee bump's field is 64 bits, and
// since protocol 23 the transaction inside one may offer less than it costs. So a dearer transaction goes inside a fee
// bump: the inner one names the resource fee and offers 0, the outer one pays. A cheaper one is sent as it always was.
//
// Nothing here belongs to one project: it needs @stellar/stellar-sdk 17 and nothing else, so copy the file.
//   const sim = await server.simulateTransaction(tx);
//   if (BigInt(sim.minResourceFee) > await spendable(server, payer.publicKey())) ...  // say so, send nothing
//   const { hash, got } = await sendOnce(server, payWith(payer, tx, sim, Number(sim.minResourceFee) + margin));
// Copyright (c) 2026 Nivesh Gajengi. MIT License.
import { Transaction, TransactionBuilder, rpc, xdr, type FeeBumpTransaction, type Keypair } from "@stellar/stellar-sdk";

/** What a normal transaction can offer, in stroops. */
export const FEE_LIMIT = 4_294_967_295;
export type Payable = Transaction | FeeBumpTransaction;

/** The simulated transaction, offering `resourceFee` stroops on top of its own inclusion fee, signed and ready to send.
 *  It is wrapped only when that doesn't fit. `payer` is its source and pays for it either way. */
export function payWith(payer: Keypair, tx: Transaction, sim: rpc.Api.SimulateTransactionSuccessResponse, resourceFee: number): Payable {
  const inclusion = Number(tx.fee), wide = resourceFee + inclusion > FEE_LIMIT;
  sim.transactionData.setResourceFee(wide ? 0 : resourceFee);
  const ready = rpc.assembleTransaction(tx, sim).build();
  if (!wide) {
    ready.sign(payer);
    return ready;
  }
  // the builder puts the resource fee in the 32-bit field too and stops there, so the two are set by hand
  const env = ready.toEnvelope();
  if (env.type !== "envelopeTypeTx" || env.value.tx.ext.type !== "sorobanData") throw new Error("not a Soroban transaction");
  const data = new xdr.SorobanTransactionData({ ...env.value.tx.ext.value, resourceFee: BigInt(resourceFee) });
  const body = new xdr.Transaction({ ...env.value.tx, fee: 0, ext: xdr.TransactionExt.sorobanData(data) });
  const inner = new Transaction(xdr.TransactionEnvelope.envelopeTypeTx(new xdr.TransactionV1Envelope({ tx: body, signatures: [] })), tx.networkPassphrase);
  inner.sign(payer);
  // the bid is per operation, and a fee bump counts as one more
  const outer = TransactionBuilder.buildFeeBumpTransaction(payer, String(Math.max(100, Math.ceil(inclusion / 2))), inner, tx.networkPassphrase);
  outer.sign(payer);
  return outer;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
/** The hashes the network may file it under: its own, then the wrapped one's. */
export const hashesOf = (tx: Payable): string[] => ["innerTransaction" in tx ? [tx, tx.innerTransaction] : [tx]].flat().map((t) => hex(t.hash()));

/** What an account can spend on a fee, in stroops: the network takes the whole offer first and gives back the rest. */
export async function spendable(s: rpc.Server, publicKey: string): Promise<bigint> {
  const a = await s.getAccountEntry(publicKey);
  const v1 = a.ext.type === "v1" ? a.ext.value : undefined, v2 = v1?.ext.type === "v2" ? v1.ext.value : undefined;
  const entries = 2 + a.numSubEntries + (v2?.numSponsoring ?? 0) - (v2?.numSponsored ?? 0);
  const free = BigInt(a.balance) - BigInt(entries) * 5_000_000n - BigInt(v1?.liabilities.selling ?? 0);
  return free > 0n ? free : 0n;
}

/** It may be on the ledger and nobody can say yet. Never "try again": that could pay twice. */
export class SentError extends Error {
  constructor(readonly hash: string, why: string) {
    super("Testnet stopped answering. It may have gone through. Check before sending again.", { cause: why });
  }
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const said = (e: unknown) => (e as Error)?.message ?? String(e);

/** Asks the ledger about every hash in turn until one is there. A lost connection is no answer, so it is asked again. */
export async function follow(s: rpc.Server, hashes: string[], timeoutMs = 90_000): Promise<{ hash: string; got: rpc.Api.GetSuccessfulTransactionResponse | rpc.Api.GetFailedTransactionResponse }> {
  for (const t0 = Date.now(); ; await pause(1500)) {
    let why = "";
    for (const hash of hashes) {
      try {
        const got = await s.getTransaction(hash);
        if (got.status !== rpc.Api.GetTransactionStatus.NOT_FOUND) {
          if (hash === hashes[0]) return { hash, got };
          // a ledger closed between two questions: by now it is there under its own name too, the one an explorer shows
          const own = await s.getTransaction(hashes[0]).catch(() => null);
          return own && own.status !== rpc.Api.GetTransactionStatus.NOT_FOUND ? { hash: hashes[0], got: own } : { hash, got };
        }
        why = got.status;
      } catch (e) {
        why = said(e);
      }
    }
    if (Date.now() - t0 > timeoutMs) throw new SentError(hashes[0], `not seen after ${timeoutMs} ms (${why})`);
  }
}

/** Sends a signed transaction and follows it until the ledger answers. Throws a plain Error when the network turned it
 *  down at the door (nothing was sent), and SentError when nobody can tell. */
export async function sendOnce(s: rpc.Server, tx: Payable, onSent?: (hash: string) => void) {
  const hashes = hashesOf(tx);
  let sent: rpc.Api.SendTransactionResponse | undefined, unsure = false;
  // If the reply is lost, the network may still have it. The same signed transaction can only land once, so it is offered
  // again. After that only the ledger knows: the answer to the second offer is about the second offer.
  for (let i = 0; !sent; i++) {
    try {
      sent = await s.sendTransaction(tx);
    } catch (e) {
      if (i === 4) throw new SentError(hashes[0], said(e));
      unsure = true;
      await pause(2000);
    }
  }
  if (!unsure && (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER")) // DUPLICATE: it already has this very one
    throw new Error(`sendTransaction ${sent.status}: ${JSON.stringify([sent.errorResult, sent.diagnosticEvents], (_k, v) => (typeof v === "bigint" ? String(v) : v instanceof Uint8Array ? hex(v) : v))}`);
  onSent?.(hashes[0]);
  return follow(s, hashes);
}
