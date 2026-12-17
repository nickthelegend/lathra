/** Thin wrapper over @stellar/stellar-sdk's contract client: reads simulate, writes sign + send. */
import { Keypair, contract, rpc } from "@stellar/stellar-sdk";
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

  /** Simulates, signs and sends a call; resolves when the transaction is in a ledger. */
  async write<T>(name: string, args?: object): Promise<Sent<T>> {
    let tx: contract.AssembledTransaction<unknown>;
    try {
      tx = await this.method(name)(args);
      // surface a simulated contract error before asking anyone to sign
      const err = this.simError(tx);
      if (err) throw err;
      this.unwrap<T>(tx.result);
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
    try {
      const sent = await tx.signAndSend();
      const resp = sent.getTransactionResponse as rpc.Api.GetSuccessfulTransactionResponse | undefined;
      const txHash = resp?.txHash ?? sent.sendTransactionResponse?.hash ?? "";
      return { result: this.unwrap<T>(sent.result), txHash };
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
  }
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
