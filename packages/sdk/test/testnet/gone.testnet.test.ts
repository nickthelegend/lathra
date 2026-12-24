/**
 * The server goes away while two people play: for good, or to come back with an empty memory. Either way `settle()` ends for both of them,
 * with their stakes back in their wallets, and by Stellar alone.
 *
 * Starts a server of its own: LATHRA_SEQUENCER_BIN, or the one `pnpm start` takes.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, expect, it } from "vitest";
import { sequencerBinary } from "../../../../scripts/lib/sequencer.js";
import { balances, connect, toStroops } from "../../src/index.js";
import { caughtUp, feesPaid, record } from "./helpers.js";

let running: ChildProcess;
let server: string;
async function start(port: string) {
  running = spawn(await sequencerBinary(), ["--unattested-dev"], { env: { ...process.env, PORT: port, LATHRA_BIND: "127.0.0.1", RUST_LOG: "error" }, stdio: "ignore" });
  server = `http://127.0.0.1:${port}`;
  while (!(await fetch(`${server}/apps`).then((r) => r.ok, () => false))) await new Promise((r) => setTimeout(r, 200));
}
const free = () => new Promise<string>((ok) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address() as AddressInfo;
    s.close(() => ok(String(port)));
  });
});
/** SIGKILL: it says nothing more to anybody. */
const kill = () => new Promise((ok) => (running.once("exit", ok), running.kill("SIGKILL")));
afterEach(() => void running.kill("SIGKILL"));

it.each([["for good", false], ["and comes back, knowing nothing", true]])("the server is gone %s", async (what, back) => {
  const port = await free();
  await start(port);
  const [ann, bob] = await Promise.all([1, 2].map(() => connect(Keypair.random(), { server })));
  const a = await ann.open("rps", { players: [ann.address, "free"], stake: 10, seconds: 30 });
  const b = await bob.open(a.id, { stake: 10 });
  await Promise.all([a.deposit(), b.deposit()]);
  await a.send({ hand: "rock" });
  await kill();
  const ends = Promise.all([a.settle(), b.settle()]);
  if (back) await start(port);
  for (const end of await ends) expect(end).toMatchObject({ refunded: true, payouts: ["10", "10"], you: "10", result: null });
  const [x, y] = await ends;
  expect(x.txHash).toBe(y.txHash); // one of them sent it, the other saw it
  // nothing but fees is missing
  await caughtUp();
  for (const { address } of [ann, bob]) expect(toStroops((await balances(address)).xlm) + (await feesPaid(address))).toBe(toStroops(10_000));
  record(`rps ${a.id}: refund, the server is gone ${what}`, x.txHash, x.payouts);
}, 300_000);
