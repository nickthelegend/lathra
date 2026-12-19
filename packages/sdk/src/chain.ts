/** Thin wrapper over @stellar/stellar-sdk's contract client: reads simulate, writes sign + send. */
import { Keypair, SorobanDataBuilder, contract, rpc } from "@stellar/stellar-sdk";
import { explain, LathraError } from "./errors.js";
import type { LathraNetwork } from "./networks.js";

export interface Signer {
  publicKey: string;
  signTransaction: contract.SignTransaction;
  signAuthEntry?: contract.SignAuthEntry;
}

export function keypairSigner(kp: Keypair, passphrase: string): Signer {
  return { publicKey: kp.publicKey(), ...contract.basicNodeSigner(kp, passphrase) };
}


export interface Sent<T> {
  result: T;
  txHash: string;
}

export class ContractHandle {
  private constructor(
    readonly net: LathraNetwork,
    readonly contractId: string,
    readonly client: contract.Client,
    private readonly errors: Record<number, string>,
  ) {}

  static async connect(net: LathraNetwork, contractId: string, errors: Record<number, string>, signer?: Signer) {
    const client = await contract.Client.from({
      contractId,
      networkPassphrase: net.passphrase,
      rpcUrl: net.rpcUrl,
      publicKey: signer?.publicKey ?? net.readAccount,
      signTransaction: signer?.signTransaction,
      signAuthEntry: signer?.signAuthEntry,
    });
    return new ContractHandle(net, contractId, client, errors);
  }

  private method(name: string) {
    const fn = (this.client as unknown as Record<string, unknown>)[name];
    if (typeof fn !== "function") throw new Error(`contract ${this.contractId} has no method ${name}`);
    return fn as (args?: object, opts?: object) => Promise<contract.AssembledTransaction<unknown>>;
  }

  /** A contract error in simulation, with its code (the spec only carries doc text). */
  private simError(tx: contract.AssembledTransaction<unknown>): LathraError | null {
    const sim = tx.simulation;
    if (sim && rpc.Api.isSimulationError(sim)) return explain(sim.error, this.errors);
    return null;
  }

  private unwrap<T>(v: unknown): T {
    if (v && typeof v === "object" && "isErr" in v && typeof (v as { isErr: unknown }).isErr === "function") {
      const r = v as { isErr(): boolean; unwrap(): T; unwrapErr(): { message?: string } };
      if (r.isErr()) {
        const err = r.unwrapErr();
        throw explain(err?.message ?? JSON.stringify(err), this.errors);
      }
      return r.unwrap();
    }
    return v as T;
  }

  /** Simulates a call and returns its value (no transaction). */
  async read<T>(name: string, args?: object): Promise<T> {
    try {
      const tx = await this.method(name)(args, { simulate: true });
      const err = this.simError(tx);
      if (err) throw err;
      return this.unwrap<T>(tx.result);
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
  }

  /**
   * Simulates, signs and sends a call; resolves when the transaction is in a
   * ledger. `force` sends calls that write nothing (verification proofs).
   */
  async write<T>(name: string, args?: object, opts?: { force?: boolean }): Promise<Sent<T>> {
    let tx: contract.AssembledTransaction<unknown>;
    try {
      tx = await this.method(name)(args);
      // surface a simulated contract error before asking anyone to sign
      const err = this.simError(tx);
      if (err) throw err;
      this.unwrap<T>(tx.result);
      addFeeMargin(tx);
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
    try {
      // force: send a call that only reads (e.g. to put a verification on chain)
      const sent = await tx.signAndSend({ force: opts?.force ?? false });
      const resp = sent.getTransactionResponse as rpc.Api.GetSuccessfulTransactionResponse | undefined;
      const txHash = resp?.txHash ?? sent.sendTransactionResponse?.hash ?? "";
      // Included but failed (e.g. another call changed the storage the simulation saw, such as
      // two sessions opened at once taking the same id): say so with the hash, instead of letting
      // the result parser trip over the missing return value.
      if (resp && (resp.status as string) === rpc.Api.GetTransactionStatus.FAILED) {
        throw new LathraError(
          "TxFailed",
          `${name} was included in ledger ${resp.ledger} but failed on chain (tx ${txHash}); the state its simulation read may have changed meanwhile, so retry it`,
        );
      }
      // a successful call that returns () can come back without a returnValue
      if (resp?.status === rpc.Api.GetTransactionStatus.SUCCESS && resp.returnValue === undefined) {
        return { result: undefined as T, txHash };
      }
      return { result: this.unwrap<T>(sent.result), txHash };
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
  }
}

/**
 * Rent for TTL bumps can grow between simulation and inclusion; testnet then
 * fails the tx with insufficient_refundable_fee. Adds 25% to the resource fee
 * (unused refundable fee is refunded).
 */
function addFeeMargin(tx: contract.AssembledTransaction<unknown>) {
  // sign() rebuilds the tx from simulationData.transactionData, so the margin goes there
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = tx as any;
  const data = t.simulationData?.transactionData;
  if (!data) return;
  const fee = BigInt(data.resourceFee ?? data.resourceFee?.());
  t.simulationTransactionData = new SorobanDataBuilder(data).setResourceFee(fee + fee / 4n).build();
}

/** Funds a testnet account with friendbot (retries on network errors). */
export async function friendbot(net: LathraNetwork, address: string): Promise<void> {
  if (!net.friendbot) throw new Error(`${net.name} has no friendbot`);
  let last = "";
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(`${net.friendbot}?addr=${encodeURIComponent(address)}`);
      if (res.ok) return;
      const body = await res.text();
      if (res.status === 400 && /createAccountAlreadyExist|already funded/i.test(body)) return;
      last = `HTTP ${res.status}: ${body.slice(0, 200)}`;
      if (res.status < 500) break;
    } catch (e) {
      last = (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  throw new Error(`friendbot could not fund ${address}: ${last}`);
}
