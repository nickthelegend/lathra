/**
 * What an agent won, on an account that stays encrypted (crates/sequencer/src/purse.rs): the server reads the payout from Stellar, adds it to
 * the ciphertext once, and opens the sum for the agent alone.
 *
 * Needs a server with encrypted accounts: `pnpm start:encrypted` in another terminal, or LATHRA_SEQUENCER_URL.
 */
import { readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { SequencerClient, connect, deploy, type LiveSession } from "../../src/index.js";
import { record } from "./helpers.js";

const server = process.env.LATHRA_SEQUENCER_URL ?? "http://localhost:8790";
const WASM = new Uint8Array(readFileSync(new URL("../../../../apps/web/public/tender.wasm", import.meta.url)));

it("adds two payouts from Stellar to one ciphertext, once each, and only their agent can open it", async () => {
  const seq = new SequencerClient(server), status = await seq.status();
  if (!status.accounts?.payouts) throw new Error("Setup required: this server keeps no encrypted accounts. Start one with `pnpm start:encrypted`.");
  const app = await deploy(WASM, { name: "tender", server });
  const [owner, ann, bob] = await Promise.all([0, 1, 2].map(() => connect(Keypair.random(), { server })));
  const mine = { address: ann!.address, sign: (m: string) => ann!.sign(m) };
  const job = async (offers: [string, string]) => {
    const s: LiveSession[] = [await owner!.open(app, { players: [owner!.address, "free", "free"], stake: 20, params: { job: "Translate a menu" } })];
    for (const l of [ann!, bob!]) s.push(await l.open(s[0]!.id));
    await Promise.all(s.map((x) => x.deposit()));
    // before Stellar has paid, nothing goes in
    await expect(seq.payIn(ann!.address, s[0]!.id)).rejects.toMatchObject({ status: 409 });
    await Promise.all(offers.map((price, i) => s[i + 1]!.send({ price })));
    const [end] = await Promise.all(s.map((x) => x.settle()));
    return { id: s[0]!.id, tx: end!.txHash };
  };
  const one = await job(["4.5", "9.25"]), first = await seq.payIn(ann!.address, one.id);
  expect(first).toMatchObject({ session: one.id, player: ann!.address, token: ann!.net.nativeToken, payouts: 1 });
  expect(first.after.sha256).not.toBe(first.before.sha256);
  expect(first.after.bytes).toBeGreaterThan(500_000);
  const two = await job(["6.0000001", "7"]), second = await seq.payIn(ann!.address, two.id);
  expect(second.before).toEqual(first.after);
  expect(await seq.payIn(ann!.address, one.id)).toEqual(first); // once more: the same answer, nothing added

  await expect(seq.payIn(bob!.address, one.id)).rejects.toMatchObject({ status: 400 }); // bob lost
  await expect(seq.payIn(ann!.address, "0123456789abcdef")).rejects.toMatchObject({ status: 404 });
  await expect(seq.openAccount({ address: ann!.address, sign: (m) => bob!.sign(m) }, status.orderKey!)).rejects.toMatchObject({ status: 401 });
  // a computer whose clock is wrong is told so, and asks once more with the server's
  const [real, late] = [Date.now, Date.now() - 3_600_000];
  Date.now = () => late;
  const asked = seq.openAccount(mine, status.orderKey!).finally(() => (Date.now = real));
  expect((await asked)[0]!.payouts).toBe(2);
  expect(await seq.openAccount(mine, status.orderKey!)).toEqual([{ token: ann!.net.nativeToken, amount: "10.5000001", payouts: 2 }]);
  record(`purse: 4.5 and 6.0000001 XLM, both paid on Stellar, added on a ciphertext in ${first.ms} and ${second.ms} ms; only their agent can open 10.5000001`, two.tx, null);
}, 400_000);
