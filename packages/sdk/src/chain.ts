/** Thin wrapper over @stellar/stellar-sdk's contract client: reads simulate, writes sign + send. */
import { throttled } from "./throttle.js";
import { Address, BASE_FEE, Contract, Keypair, SorobanDataBuilder, TransactionBuilder, contract, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { explain, LathraError } from "./errors.js";
import { payWith, sendOnce, spendable, SentError } from "./fee-bump.js";
import { HORIZON_TESTNET } from "./usdc.js";
import type { LathraNetwork } from "./networks.js";
import { EACH, MOST, topUp, topUpsUsed } from "./top-up.js";

export interface Signer {
  publicKey: string;
  signTransaction: contract.SignTransaction;
  signAuthEntry?: contract.SignAuthEntry;
  /** Held in this process: it can also sign the fee bump that carries a fee no plain transaction can. */
  keypair?: Keypair;
  /** Set when a fee this wallet cannot pay may bring more test XLM first. Told when that starts and ends. */
  topUp?: (now: boolean) => void;
}

export function keypairSigner(kp: Keypair, passphrase: string, topUp?: Signer["topUp"]): Signer {
  return { publicKey: kp.publicKey(), keypair: kp, topUp, ...contract.basicNodeSigner(kp, passphrase) };
}

export interface Sent<T> {
  result: T;
  txHash: string;
}

/** A transaction the contract refused: it is in the ledger, marked failed, and changed nothing. */
export interface Refused {
  txHash: string;
  ledger: number;
  /** the contract's error, from the ledger's record of this transaction */
  code: string;
}

/**
 * Why a transaction failed, from the events the network recorded while it ran: the name of the contract's own error, or `Rpc` with the
 * network's words. A failed transaction has one last word (`host_fn_failed`); the others say how it came to that.
 */
export function reasonOf(events: xdr.DiagnosticEvent[], errors: Record<number, string>): LathraError {
  const words: string[] = [];
  let last: string | undefined;
  for (const { event } of events) {
    const { topics, data } = event.body.v0;
    const error = topics.find((t) => t.type === "scvError");
    if (error?.type !== "scvError") continue;
    const e = error.error;
    const said = e.type === "sceContract" ? `Error(Contract, #${e.contractCode})` : `Error(${e.type.slice(3)}, ${e.code.name.replace(/^scec/, "")})`;
    const first = data.type === "scvVec" ? data.vec?.[0] : data;
    if (first?.type === "scvString") words.push(String(scValToNative(first)));
    if (topics[0]?.type === "scvSymbol" && String(scValToNative(topics[0])) === "host_fn_failed") last = said;
  }
  if (!last) throw new Error("the node kept no reason for this failure");
  return explain(`${last} ${words.join("; ")}`, errors);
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
    const client = await throttled(() => contract.Client.from({
      contractId,
      networkPassphrase: net.passphrase,
      rpcUrl: net.rpcUrl,
      publicKey: signer?.publicKey ?? net.readAccount,
      signTransaction: signer?.signTransaction,
      signAuthEntry: signer?.signAuthEntry,
    }));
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

  /** Simulates a call and returns its value (no transaction). Nobody pays, so it works at any price of storage. */
  async read<T>(name: string, args?: object): Promise<T> {
    try {
      return await throttled(async () => {
        const tx = await this.simulated(name, args);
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
   * `margin` is the room for rent on top of the fee, in stroops; what is not used comes back.
   */
  async write<T>(name: string, args?: object, opts?: { force?: boolean; margin?: bigint }): Promise<Sent<T>> {
    let sent = await this.send<T>(name, args, opts?.force ?? false, opts?.margin ?? MARGIN);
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
      return simulatedFee(await throttled(() => this.simulated(name, args)));
    } catch (e) {
      if (e instanceof LathraError) throw e;
      throw explain(e, this.errors);
    }
  }

  /** Everything a call reads and writes on the ledger, from its simulation. */
  async footprint(name: string, args?: object): Promise<xdr.LedgerKey[]> {
    const sim = (await throttled(() => this.simulated(name, args))).simulation;
    if (!sim || !rpc.Api.isSimulationSuccess(sim)) throw new Error(`the simulation of ${name} gave no footprint`);
    return [...sim.transactionData.getReadOnly(), ...sim.transactionData.getReadWrite()];
  }

  /**
   * Sends a false version of a call that only reads, beside the true one. The true one is asked before, by simulation, and has to be accepted:
   * it tells what the call touches on the ledger, and that the contract doesn't refuse everything. `accepted` is called when it has said yes.
   */
  async refusedBeside(name: string, truth: object, lie: object, o: { accepted?: () => void; instructions?: number } = {}): Promise<Refused> {
    const others = await this.footprint(name, truth);
    o.accepted?.();
    return this.sendRefused(name, lie, { others, instructions: o.instructions });
  }

  /** The call with its simulation. A contract error surfaces here: before anyone signs. */
  private async simulated(name: string, args?: object, tries = 6): Promise<contract.AssembledTransaction<unknown>> {
    let tx: contract.AssembledTransaction<unknown>;
    try {
      tx = await this.method(name)(args, { simulate: false });
    } catch (e) {
      // the RPC is many machines: one can be behind and not know a new account yet
      if (!tries || !/^Account not found/.test((e as Error).message)) throw e;
      await new Promise((r) => setTimeout(r, 1000));
      return this.simulated(name, args, tries - 1);
    }
    let failed: unknown;
    // a fee over the limit does not fit the transaction being built here, so simulate() throws after it learned the fee
    await tx.simulate().catch((e: unknown) => (failed = e));
    const err = this.simError(tx);
    if (err) throw err;
    if (failed && simulatedFee(tx) <= MAX_FEE) throw failed;
    return tx;
  }

  private async send<T>(name: string, args: object | undefined, force: boolean, margin: bigint) {
    // nothing is sent yet, so a node that is too busy to simulate is asked again
    const simulate = () => throttled(() => this.simulated(name, args));
    try {
      let tx = await simulate();
      const payer = this.signer?.keypair;
      let has = payer ? await this.purse(payer) : MAX_FEE;
      if (payer && this.signer?.topUp && simulatedFee(tx) > has) {
        await this.fill(name, payer, simulatedFee(tx), has, margin);
        // that took some seconds, and the price moves with every ledger
        [tx, has] = [await simulate(), await this.purse(payer)];
      }
      const fee = simulatedFee(tx);
      if (fee > has && payer) throw tooDear(name, fee, has, "this wallet can spend");
      if (offerFor(fee, margin) > MAX_FEE && payer) return await this.sendWide<T>(payer, name, args, margin);
      if (fee > MAX_FEE) throw tooDear(name, fee, MAX_FEE, "a plain transaction can carry");
      this.unwrap<T>(tx.result);
      addFeeMargin(tx, margin, has);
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
      // SentError: it may be on the ledger, and its hash says where to look
      if (e instanceof LathraError || e instanceof SentError) throw e;
      throw explain(e, this.errors);
    }
  }

  /** What this wallet can offer for a fee, in stroops. */
  private async purse(payer: Keypair): Promise<bigint> {
    const free = (await throttled(() => spendable(new rpc.Server(this.net.rpcUrl), payer.publicKey()))) - 2n * BigInt(BASE_FEE);
    return free > 0n ? free : 0n;
  }

  /** Gets the wallet the test XLM it is missing for this fee, or says that it cannot. */
  private async fill(name: string, payer: Keypair, fee: bigint, has: bigint, margin: bigint) {
    const who = payer.publicKey();
    const short = missing(name, fee, has, await topUpsUsed(who, this.net.horizon ?? HORIZON_TESTNET), margin);
    this.signer?.topUp?.(true);
    try {
      await topUp(new rpc.Server(this.net.rpcUrl), who, short, { horizon: this.net.horizon ?? HORIZON_TESTNET });
    } finally {
      this.signer?.topUp?.(false);
    }
  }

  /** The same call when its fee does not fit a plain transaction: inside a fee bump, paid by the signer. */
  private async sendWide<T>(payer: Keypair, name: string, args: object | undefined, margin: bigint) {
    const server = new rpc.Server(this.net.rpcUrl);
    const tx = new TransactionBuilder(await server.getAccount(payer.publicKey()), { fee: BASE_FEE, networkPassphrase: this.net.passphrase })
      .addOperation(new Contract(this.contractId).call(name, ...this.client.spec.funcArgsToScVals(name, args ?? {})))
      .setTimeout(60)
      .build();
    const sim = await throttled(() => server.simulateTransaction(tx));
    if (!rpc.Api.isSimulationSuccess(sim)) throw explain(sim.error, this.errors);
    const fee = BigInt(sim.minResourceFee);
    // the network takes the whole offer first and gives back what it did not use
    const most = await this.purse(payer);
    if (fee > most) throw tooDear(name, fee, most, "this wallet can spend");
    const offer = offerFor(fee, margin);
    const { hash, got } = await sendOnce(server, payWith(payer, tx, sim, Number(offer < most ? offer : most)));
    return {
      resp: got,
      txHash: hash,
      result: () => (got.status === rpc.Api.GetTransactionStatus.SUCCESS && got.returnValue ? this.unwrap<T>(this.client.spec.funcResToNative(name, got.returnValue)) : (undefined as T)),
    };
  }

  /**
   * Sends a call that the contract refuses, so the refusal lands on the ledger.
   * Wallet libraries stop at the failed simulation, and a failed simulation
   * returns no footprint, so the storage the call touches before it is refused
   * is passed in: this contract's own keys, and `others` as they are. Throws if
   * the simulation does NOT refuse the call, and if the ledger's reason is
   * another one: a transaction that lacks a key fails too, and proves nothing.
   */
  async sendRefused(name: string, args: object, touches: { reads?: StorageKey[]; writes?: StorageKey[]; others?: xdr.LedgerKey[]; instructions?: number; /** what it means when the host's own check of a signature or a point stops the call */ crypto?: string }): Promise<Refused> {
    const named = (e: LathraError) => (e.code === "Rpc" && touches.crypto && /Error\(Crypto, /.test(e.message) ? touches.crypto : e.code);
    if (!this.signer) throw new Error("a signer is needed to send a transaction");
    const code = await this.read(name, args).then(
      () => {
        throw new Error(`${name} was expected to be refused, but its simulation succeeds`);
      },
      (e: LathraError) => {
        if (!(e instanceof LathraError) || named(e) === "Rpc") throw e;
        return named(e);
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
    const writes = keys(touches.writes);
    const seen = new Set(writes.map((k) => k.toXDR("base64")));
    const reads = [target.getFootprint(), wasm, ...keys(touches.reads), ...(touches.others ?? [])].filter((k) => !seen.has(k.toXDR("base64")) && seen.add(k.toXDR("base64")));
    const data = new SorobanDataBuilder()
      .setReadOnly(reads)
      .setReadWrite(writes)
      .setResources(touches.instructions ?? 60_000_000, 0, touches.writes?.length ? 4_000 : 0)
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
    const why = reasonOf(done.diagnosticEventsXdr ?? [], this.errors);
    if (named(why) !== code) throw new Error(`transaction ${sent.hash} failed, but for another reason than ${code}: ${why.message}`);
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
/** A plain transaction's fee is a 32-bit number, and the network adds the base fee to the resource fee. Above it goes a fee bump. */
export const MAX_FEE = 4_294_000_000n;

/** The network fee in the simulation's answer, 0 if it gave none. */
function simulatedFee(tx: contract.AssembledTransaction<unknown>): bigint {
  const sim = tx.simulation;
  return sim && "minResourceFee" in sim ? BigInt(sim.minResourceFee) : 0n;
}

/** `most` stroops, and why: what a plain transaction can carry, or what the wallet has. */
export function tooDear(name: string, fee: bigint, most: bigint, why: string): LathraError {
  const xlm = (x: bigint) => (x / 10_000_000n).toLocaleString("en-US");
  return new LathraError("FeeTooHigh", `Stellar storage is unusually expensive right now: ${name} would cost ${xlm(fee)} XLM in network fees, and ${why} ${xlm(most)}. Nothing was sent.`);
}

/**
 * The resource fee to send with. The contract keeps its code and storage alive on every call, so a
 * call that lands a ledger after its simulation owes rent the simulation never saw. A share of the
 * fee cannot cover that when the simulated rent is zero, so it is 5% or a flat amount, whichever is more.
 * The price of storage moves with every ledger, but by far less than 5% in a minute.
 */
export const offerFor = (fee: bigint, margin = MARGIN): bigint => fee + (fee / 20n > margin ? fee / 20n : margin);

/** The same offer, held inside what a plain transaction can carry and what the wallet has. */
export function withMargin(fee: bigint, margin = MARGIN, has = MAX_FEE): bigint {
  const most = has < MAX_FEE ? has : MAX_FEE;
  const padded = offerFor(fee, margin);
  return padded < most ? padded : fee > most ? fee : most;
}

/** What a wallet gets for a fee, all top-ups included: `has` now, after `used` of them. */
export const reach = (has: bigint, used: number): bigint => has + EACH * BigInt(Math.max(0, MOST - used));

/** How much a wallet with `has` is missing for `fee`: 0, or enough for the fee and its margin. Throws when it can never have that much. */
export function missing(name: string, fee: bigint, has: bigint, used: number, margin = MARGIN): bigint {
  if (fee <= has) return 0n;
  const most = reach(has, used);
  if (fee > most) throw tooDear(name, fee, most, "with all the test XLM it may get, this wallet can spend");
  const want = offerFor(fee, margin);
  return (want < most ? want : most) - has;
}

function addFeeMargin(tx: contract.AssembledTransaction<unknown>, margin: bigint, has: bigint) {
  // sign() rebuilds the tx from simulationData.transactionData, so the margin goes there
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = tx as any;
  const data = t.simulationData?.transactionData;
  if (!data) return;
  const fee = BigInt(data.resourceFee ?? data.resourceFee?.());
  t.simulationTransactionData = new SorobanDataBuilder(data).setResourceFee(withMargin(fee, margin, has)).build();
}

/** Did the transaction fail only because its fee did not cover the rent? Such a transaction changed nothing. */
export function rentShort(resp?: Pick<rpc.Api.GetTransactionResponse, "status"> & { resultXdr?: xdr.TransactionResult }): boolean {
  if (resp?.status !== rpc.Api.GetTransactionStatus.FAILED) return false;
  const outer = resp.resultXdr?.result;
  // inside a fee bump, the call's own result is one level down
  const result = outer?.type === "txFeeBumpInnerFailed" ? outer.innerResultPair.result.result : outer;
  const op = result?.type === "txFailed" ? result.results[0] : undefined;
  return op?.type === "opInner" && op.tr.type === "invokeHostFunction" && op.tr.invokeHostFunctionResult.type === "invokeHostFunctionInsufficientRefundableFee";
}

/** Is the transaction in a ledger, whether it worked or failed? For one the network never answered about (SentError). */
export async function onLedger(net: LathraNetwork, hash: string): Promise<boolean> {
  return (await new rpc.Server(net.rpcUrl).getTransaction(hash)).status !== rpc.Api.GetTransactionStatus.NOT_FOUND;
}

/** Is this account on the ledger, and does Horizon know it too? Asked so that "no" is an ordinary answer and not an HTTP error. */
export async function hasAccount(net: LathraNetwork, address: string, horizonUrl = net.horizon ?? HORIZON_TESTNET): Promise<boolean> {
  const key = xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(address).xdrAccountId() }));
  const { entries } = await throttled(() => new rpc.Server(net.rpcUrl).getLedgerEntries(key));
  if (!entries.length) return false;
  const { history_latest_ledger } = (await (await fetch(horizonUrl)).json()) as { history_latest_ledger: number };
  return history_latest_ledger >= (entries[0].lastModifiedLedgerSeq ?? 0);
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
