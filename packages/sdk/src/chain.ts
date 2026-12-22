/** Thin wrapper over @stellar/stellar-sdk's contract client: reads simulate, writes sign + send. */
import { throttled } from "./throttle.js";
import { Address, Contract, Keypair, SorobanDataBuilder, TransactionBuilder, contract, rpc, xdr } from "@stellar/stellar-sdk";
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

/** A transaction the contract refused: it is in the ledger, marked failed, and changed nothing. */
export interface Refused {
  txHash: string;
  ledger: number;
  /** the contract's error, from the simulation of the same call */
  code: string;
}

/** A persistent storage key written as a Rust enum variant with one value, e.g. `Key::Session(id)`. */
export type StorageKey = [variant: string, value: xdr.ScVal];

export class ContractHandle {
  private constructor(
    readonly net: LathraNetwork,
    readonly contractId: string,
    readonly client: contract.Client,
    private readonly errors: Record<number, string>,
    private readonly signer?: Signer,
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
    return new ContractHandle(net, contractId, client, errors, signer);
  }

  /** Does this deployment have the method? (Older hubs lack the newer views.) */
  has(name: string): boolean {
    return typeof (this.client as unknown as Record<string, unknown>)[name] === "function";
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
      return await throttled(async () => {
        const tx = await this.method(name)(args, { simulate: true });
        const err = this.simError(tx);
        if (err) throw err;
        return this.unwrap<T>(tx.result);
      });
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
  }

  /**
   * Persistent entries read straight from the ledger, all in one request, decoded as the contract's own `type`.
   * An entry the ledger no longer keeps live comes back as undefined.
   */
  async entries<T>(type: string, keys: StorageKey[]): Promise<(T | undefined)[]> {
    if (!keys.length) return [];
    const want = keys.map((k) => storageKey(this.contractId, k));
    const { entries } = await throttled(() => new rpc.Server(this.net.rpcUrl).getLedgerEntries(...want));
    const udt = xdr.ScSpecTypeDef.scSpecTypeUdt(new xdr.ScSpecTypeUdt({ name: type }));
    const found = new Map(entries.map((e) => [e.key.toXDR("base64"), e.val]));
    return want.map((k) => {
      const e = found.get(k.toXDR("base64"));
      return e?.type === "contractData" ? this.client.spec.scValToNative<T>(e.contractData.val, udt) : undefined;
    });
  }

  /**
   * Simulates, signs and sends a call; resolves when the transaction is in a
   * ledger. `force` sends calls that write nothing (verification proofs).
   */
  async write<T>(name: string, args?: object, opts?: { force?: boolean }): Promise<Sent<T>> {
    let sent = await this.send<T>(name, args, opts?.force ?? false, MARGIN);
    // the rent outgrew the margin: nothing was changed, so simulate again at today's price and leave more room
    if (rentShort(sent.resp)) sent = await this.send<T>(name, args, opts?.force ?? false, MARGIN * 10n);
    const { resp, txHash } = sent;
    // Included but failed (e.g. another call changed the storage the simulation saw, such as
    // two sessions opened at once taking the same id): say so with the hash, instead of letting
    // the result parser trip over the missing return value.
    if (resp?.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new LathraError(
        "TxFailed",
        rentShort(resp)
          ? `${name} failed on chain in ledger ${resp.ledger} (tx ${txHash}): the network's storage rent rose past the fee it was sent with, twice`
          : `${name} was included in ledger ${resp.ledger} but failed on chain (tx ${txHash}); the state its simulation read may have changed meanwhile, so retry it`,
      );
    }
    try {
      return { result: sent.result(), txHash };
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
  }

  /** What the call would cost right now, in stroops (1 XLM is 10^7). Simulates only: nothing is signed or sent. */
  async cost(name: string, args?: object): Promise<bigint> {
    try {
      return simulatedFee(await throttled(() => this.simulated(name, args, true)));
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
  }

  /** The call with its simulation. A contract error, or a fee no transaction can carry, surfaces here: before anyone signs. */
  private async simulated(name: string, args?: object, anyFee = false): Promise<contract.AssembledTransaction<unknown>> {
    const tx = await this.method(name)(args, { simulate: false });
    let failed: unknown;
    // a fee over the limit does not fit the transaction being built here, so simulate() throws after it learned the fee
    await tx.simulate().catch((e: unknown) => (failed = e));
    const err = this.simError(tx);
    if (err) throw err;
    if (simulatedFee(tx) > MAX_FEE) {
      if (!anyFee) throw tooDear(name, simulatedFee(tx));
    } else if (failed) throw failed;
    return tx;
  }

  private async send<T>(name: string, args: object | undefined, force: boolean, margin: bigint) {
    try {
      const tx = await this.simulated(name, args);
      this.unwrap<T>(tx.result);
      addFeeMargin(tx, margin);
      // force: send a call that only reads (e.g. to put a verification on chain)
      const sent = await tx.signAndSend({ force });
      const resp = sent.getTransactionResponse;
      return {
        resp,
        txHash: resp?.txHash ?? sent.sendTransactionResponse?.hash ?? "",
        // a successful call that returns () can come back without a returnValue
        result: () => (resp?.status === rpc.Api.GetTransactionStatus.SUCCESS && resp.returnValue === undefined ? (undefined as T) : this.unwrap<T>(sent.result)),
      };
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
  }

  /**
   * Sends a call that the contract refuses, so the refusal lands on the ledger.
   * Wallet libraries stop at the failed simulation, and a failed simulation
   * returns no footprint, so the storage the call touches before it is refused
   * is passed in. Throws if the simulation does NOT refuse the call.
   */
  async sendRefused(name: string, args: object, touches: { reads?: StorageKey[]; writes?: StorageKey[] }): Promise<Refused> {
    if (!this.signer) throw new Error("a signer is needed to send a transaction");
    const code = await this.read(name, args).then(
      () => {
        throw new Error(`${name} was expected to be refused, but its simulation succeeds`);
      },
      (e: LathraError) => {
        if (!(e instanceof LathraError) || e.code === "Rpc") throw e;
        return e.code;
      },
    );
    const server = new rpc.Server(this.net.rpcUrl);
    const target = new Contract(this.contractId);
    const entry = (await server.getLedgerEntries(target.getFootprint())).entries[0]?.val;
    const val = entry?.type === "contractData" ? entry.contractData.val : undefined;
    const executable = val?.type === "scvContractInstance" ? val.instance.executable : undefined;
    if (executable?.type !== "contractExecutableWasm") throw new Error(`contract ${this.contractId} was not found`);
    const wasm = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.wasmHash }));
    const keys = (list: StorageKey[] = []) => list.map((k) => storageKey(this.contractId, k));
    const data = new SorobanDataBuilder()
      .setReadOnly([target.getFootprint(), wasm, ...keys(touches.reads)])
      .setReadWrite(keys(touches.writes))
      .setResources(60_000_000, 0, touches.writes?.length ? 4_000 : 0)
      .setResourceFee(12_000_000)
      .build();
    const op = target.call(name, ...this.client.spec.funcArgsToScVals(name, args));
    const tx = new TransactionBuilder(await server.getAccount(this.signer.publicKey), { fee: "1000", networkPassphrase: this.net.passphrase })
      .addOperation(op)
      .setSorobanData(data)
      .setTimeout(60)
      .build();
    const { signedTxXdr } = await this.signer.signTransaction(tx.toXDR(), { networkPassphrase: this.net.passphrase, address: this.signer.publicKey });
    const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signedTxXdr, this.net.passphrase));
    if (sent.status === "ERROR") throw new LathraError("Rpc", `the network did not take the transaction: ${sent.errorResult?.result.type ?? "unknown error"}`);
    const done = await server.pollTransaction(sent.hash, { attempts: 40 });
    if (done.status === rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`${name} was expected to fail but succeeded (tx ${sent.hash})`);
    if (done.status !== rpc.Api.GetTransactionStatus.FAILED) throw new LathraError("Rpc", `transaction ${sent.hash} did not reach a ledger in time`);
    return { txHash: sent.hash, ledger: done.ledger, code };
  }
}

/** Contract storage key of an enum variant holding one value. */
function storageKey(contractId: string, [variant, value]: StorageKey): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(variant), value]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

/** Room left for rent on top of the simulated fee, in stroops: 1 XLM. What is not used is refunded. */
const MARGIN = 10_000_000n;
/** A transaction's fee is a 32-bit number, and the network adds the base fee to the resource fee. */
export const MAX_FEE = 4_294_000_000n;

/** The network fee in the simulation's answer, 0 if it gave none. */
function simulatedFee(tx: contract.AssembledTransaction<unknown>): bigint {
  const sim = tx.simulation;
  return sim && "minResourceFee" in sim ? BigInt(sim.minResourceFee) : 0n;
}

export function tooDear(name: string, fee: bigint): LathraError {
  const xlm = (x: bigint) => (x / 10_000_000n).toLocaleString("en-US");
  return new LathraError("FeeTooHigh", `Stellar storage is unusually expensive right now: ${name} would cost ${xlm(fee)} XLM in network fees, and one transaction can carry ${xlm(MAX_FEE)}. Nothing was sent.`);
}

/**
 * The resource fee to send with. The contract keeps its code and storage alive on every call, so a
 * call that lands a ledger after its simulation owes rent the simulation never saw. A share of the
 * fee cannot cover that when the simulated rent is zero, so a flat amount goes on top of 25%.
 */
export function withMargin(fee: bigint, margin = MARGIN): bigint {
  const padded = fee + fee / 4n + margin;
  return padded < MAX_FEE ? padded : fee > MAX_FEE ? fee : MAX_FEE;
}

function addFeeMargin(tx: contract.AssembledTransaction<unknown>, margin: bigint) {
  // sign() rebuilds the tx from simulationData.transactionData, so the margin goes there
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = tx as any;
  const data = t.simulationData?.transactionData;
  if (!data) return;
  const fee = BigInt(data.resourceFee ?? data.resourceFee?.());
  t.simulationTransactionData = new SorobanDataBuilder(data).setResourceFee(withMargin(fee, margin)).build();
}

/** Did the transaction fail only because its fee did not cover the rent? Such a transaction changed nothing. */
export function rentShort(resp?: Pick<rpc.Api.GetTransactionResponse, "status"> & { resultXdr?: xdr.TransactionResult }): boolean {
  if (resp?.status !== rpc.Api.GetTransactionStatus.FAILED) return false;
  const result = resp.resultXdr?.result;
  const op = result?.type === "txFailed" ? result.results[0] : undefined;
  return op?.type === "opInner" && op.tr.type === "invokeHostFunction" && op.tr.invokeHostFunctionResult.type === "invokeHostFunctionInsufficientRefundableFee";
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
