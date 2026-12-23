/**
 * A wallet that cannot pay for its next step gets more test XLM by itself, on
 * Stellar testnet: friendbot funds a throwaway account, which merges into it.
 * The step is a real `open_session`, sent by the SDK as the Trade page does.
 */
import { Asset, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { EACH, SessionHub, TESTNET, balances, friendbot, keypairSigner, roundAt, topUpsUsed } from "../../src/index.js";
import { record, sleep } from "./helpers.js";

const HORIZON = "https://horizon-testnet.stellar.org";
const horizon = new Horizon.Server(HORIZON);

it("opens a session from a wallet that holds too little for it", async () => {
  const kp = Keypair.random(), me = kp.publicKey();
  await friendbot(TESTNET, me);
  const terms = {
    enclave: "11".repeat(32), token: TESTNET.nativeToken, players: [me, TESTNET.readAccount], stake: 10_000_000n,
    beaconRound: BigInt(roundAt(Date.now() / 1000) + 40), seedCommitment: "00".repeat(32), timeoutSecs: 900,
  };
  const cost = await (await SessionHub.connect(TESTNET)).openCost(TESTNET.readAccount, { ...terms, players: [TESTNET.readAccount, me] });
  // leave it half of what the step costs, on top of the 1 XLM every account has to keep
  const keep = Number(cost) / 2e7;
  const away = new TransactionBuilder(await horizon.loadAccount(me), { fee: "100", networkPassphrase: TESTNET.passphrase })
    .addOperation(Operation.payment({ destination: TESTNET.readAccount, asset: Asset.native(), amount: (10_000 - keep - 1).toFixed(7) }))
    .setTimeout(60).build();
  away.sign(kp);
  await horizon.submitTransaction(away);

  const told: boolean[] = [];
  const hub = await SessionHub.connect(TESTNET, keypairSigner(kp, TESTNET.passphrase, (now) => told.push(now)));
  const { txHash, result: id } = await hub.openSession(me, terms);
  expect(told).toEqual([true, false]);

  await sleep(6000); // Horizon can be a ledger or two behind
  expect(await topUpsUsed(me)).toBe(1);
  type Row = { type: string; into?: string; account?: string; transaction_hash: string };
  const rows = ((await (await fetch(`${HORIZON}/accounts/${me}/payments?limit=200`)).json()) as { _embedded: { records: Row[] } })._embedded.records;
  const merge = rows.find((x) => x.type === "account_merge" && x.into === me)!;
  const paid = Number(((await (await fetch(`${HORIZON}/transactions/${txHash}`)).json()) as { fee_charged: string }).fee_charged) / 1e7;
  expect(paid).toBeGreaterThan(keep);
  expect(Number((await balances(me)).xlm)).toBeGreaterThan(keep + Number(EACH) / 1e7 - paid);
  record(`top-up: a wallet with ${keep.toFixed(2)} XLM needs more to open a session, so a throwaway friendbot account merges into it`, merge.transaction_hash, { from: merge.account });
  record(`top-up: open_session ${id}, which that wallet could not have paid`, txHash, { charged: paid });
});
