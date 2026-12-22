// More test XLM for a wallet that can't pay for its next step.
//
// Friendbot gives an account 10,000 test XLM once. When storage is dear, one step can cost more than that. So Friendbot funds a
// throwaway account, which merges into the wallet: one at a time, only as many as the step needs, at most 4 for one wallet, ever.
// How many it has had is read from the ledger, so a reload or a second tab can't start the count again. The throwaway keys are
// made here and stay in memory. On any network but testnet it refuses before it does anything.
//
// Nothing here belongs to one project: it needs @stellar/stellar-sdk 17 and nothing else, so copy the file.
//   const short = needed - (await spendable(server, wallet));                     // in stroops; spendable is in fee-bump.ts
//   if (short > 0n) await topUp(server, wallet, short, { onEach: () => say("Getting more test XLM") });
//   ...then simulate again before sending: it took some seconds, and the price moves with every ledger
// Copyright (c) 2026 Nivesh Gajengi. MIT License.
import { Keypair, Networks, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";

/** What one brings, in stroops: Friendbot's 10,000 XLM, less a little for the merge. */
export const EACH = 99_990_000_000n;
/** How many one wallet may have on top of Friendbot's first 10,000. */
export const MOST = 4;

/** How many it takes to be `short` stroops richer, for a wallet that already had `used`. Undefined: more than it may have. */
export function topUpsFor(short: bigint, used = 0): number | undefined {
  const n = short > 0n ? Number((short + EACH - 1n) / EACH) : 0;
  return n === 0 || n <= MOST - used ? n : undefined;
}

/** Even every top-up still allowed would not be enough. Nothing was asked of Friendbot. */
export class OutOfReachError extends Error {
  constructor(readonly short: bigint, readonly used: number) {
    super(`This needs ${(Number(short) / 1e7).toLocaleString("en-US", { maximumFractionDigits: 0 })} more test XLM than the faucet can give.`);
  }
}

/** One top-up, as two transactions on testnet. `funded` is missing when Friendbot's reply was lost but the money came. */
export interface TopUp { from: string; funded?: string; merged: string }
export interface TopUpOptions {
  /** called before each one */
  onEach?(i: number, of: number): void;
  horizon?: string;
}

const HORIZON = "https://horizon-testnet.stellar.org";
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const said = (e: unknown) => (e as Error)?.message ?? String(e);
const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(30_000) });
const here = new Map<string, number>(); // Horizon can be a few seconds behind this page

/** How many top-ups this wallet has had: the accounts merged into it. */
export async function topUpsUsed(wallet: string, horizon = HORIZON): Promise<number> {
  let n = 0;
  for (let cursor = ""; ; ) {
    const r = await get(`${horizon}/accounts/${wallet}/payments?limit=200&cursor=${cursor}`);
    if (r.status === 404) break; // too new for Horizon to know
    if (!r.ok) throw new Error(`Testnet didn't say what this wallet has had (HTTP ${r.status}).`);
    const rows: { type: string; into?: string; paging_token: string }[] = (await r.json())._embedded.records;
    n += rows.filter((x) => x.type === "account_merge" && x.into === wallet).length;
    if (rows.length < 200) break;
    cursor = rows[rows.length - 1].paging_token;
  }
  return Math.max(n, here.get(wallet) ?? 0);
}

/** A lost reply is no answer: whether the account is on the ledger is. */
async function fund(s: rpc.Server, friendbot: string, who: string) {
  let why = "", hash: string | undefined;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await get(`${friendbot}?addr=${who}`);
      if (r.ok) hash = (await r.json()).hash;
      else why = `HTTP ${r.status}`;
    } catch (e) {
      why = said(e);
    }
    for (let j = 0; j < (hash ? 10 : 2); j++) { // the RPC can be a ledger behind Friendbot
      const account = await s.getAccount(who).catch(() => undefined);
      if (account) return { account, hash };
      await pause(1500);
    }
  }
  throw new Error(`Testnet's faucet didn't answer (${why || "the account never showed up"}). Try again in a minute.`);
}

async function one(s: rpc.Server, friendbot: string, wallet: string): Promise<TopUp> {
  const key = Keypair.random(), { account, hash: funded } = await fund(s, friendbot, key.publicKey());
  const tx = new TransactionBuilder(account, { fee: "10000", networkPassphrase: Networks.TESTNET }).addOperation(Operation.accountMerge({ destination: wallet })).setTimeout(90).build();
  tx.sign(key);
  const merged = Array.from(tx.hash(), (x) => x.toString(16).padStart(2, "0")).join("");
  // The same signed merge can land only once, so it is offered until the ledger has it. The ledger's word is the only one that counts.
  let why = "";
  for (let i = 0; i < 60; i++) {
    try {
      const got = await s.getTransaction(merged);
      if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return { from: key.publicKey(), funded, merged };
      if (got.status === rpc.Api.GetTransactionStatus.FAILED) break;
      if (i % 5 === 0) why = (await s.sendTransaction(tx)).status;
    } catch (e) {
      why = said(e);
    }
    await pause(1500);
  }
  throw new Error(`The extra test XLM didn't arrive (${why}). Nothing of yours was spent.`);
}

let turn: Promise<unknown> = Promise.resolve();
/** Brings `wallet` (a G account that exists) at least `short` stroops, and says how. If it can't bring enough it throws
 *  OutOfReachError and asks Friendbot for nothing. */
export function topUp(s: rpc.Server, wallet: string, short: bigint, { onEach, horizon }: TopUpOptions = {}): Promise<TopUp[]> {
  const mine = turn.then(async () => {
    const net = await s.getNetwork();
    if (net.passphrase !== Networks.TESTNET || !net.friendbotUrl) throw new Error("Top-ups are for Stellar testnet only.");
    const used = await topUpsUsed(wallet, horizon), n = topUpsFor(short, used), done: TopUp[] = [];
    if (n === undefined) throw new OutOfReachError(short, used);
    for (let i = 1; i <= n; i++) {
      onEach?.(i, n);
      done.push(await one(s, net.friendbotUrl, wallet));
      here.set(wallet, used + i);
    }
    return done;
  });
  turn = mine.catch(() => {});
  return mine;
}
