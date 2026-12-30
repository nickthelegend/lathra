/**
 * Reading from a contract costs nothing, so a read has to work however dear the
 * call would be as a transaction. This replays what testnet's RPC answered on
 * Dec 22 2026, when checking a quote was priced at 1,148 XLM: more than the 429
 * XLM a plain transaction can carry. The network is not touched here.
 */
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Config, contract, xdr } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ContractHandle, HUB_ERRORS, TESTNET, parseTdxQuote, MAX_FEE } from "../../src/index.js";

const read = (f: string) => JSON.parse(readFileSync(new URL(`../../../../fixtures/${f}`, import.meta.url), "utf8"));
const recorded = read("rpc/verify-quote-dear.json") as { spec: string[]; answers: Record<string, unknown> };
const quote = Buffer.from(read("dstack/tdx-lite-getquote.json").quote, "hex");

let rpc: Server;
let hub: ContractHandle;
const asked: string[] = [];
/** how many times more the node says that it has too much to do */
let busy = 0;

beforeAll(async () => {
  Config.setAllowHttp(true);
  rpc = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => {
      const { id, method } = JSON.parse(body) as { id: unknown; method: string };
      asked.push(method);
      res.setHeader("content-type", "application/json");
      const no = method === "simulateTransaction" && busy > 0 && busy--;
      res.end(JSON.stringify({ jsonrpc: "2.0", id, ...(no ? { error: { code: -32004, message: "preflight queue full; retry later" } } : { result: recorded.answers[method] }) }));
    });
  }).listen(0, "127.0.0.1");
  await new Promise((r) => rpc.once("listening", r));
  const net = { ...TESTNET, rpcUrl: `http://127.0.0.1:${(rpc.address() as AddressInfo).port}` };
  const spec = new contract.Spec(recorded.spec.map((e) => xdr.ScSpecEntry.fromXDR(e, "base64")));
  const client = new contract.Client(spec, { contractId: net.sessionHub, networkPassphrase: net.passphrase, rpcUrl: net.rpcUrl, publicKey: net.readAccount });
  // connect() would read the interface from the network; here it comes from the recording
  hub = Reflect.construct(ContractHandle, [net, net.sessionHub, client, HUB_ERRORS]) as ContractHandle;
});
afterAll(() => {
  rpc.close();
  Config.setDefault();
});

it("gives the contract's answer when the call would cost more than a transaction can carry", async () => {
  expect(await hub.cost("verify_quote", { quote })).toBeGreaterThan(MAX_FEE);
  const a = await hub.read<{ measurement: Uint8Array; debug: boolean }>("verify_quote", { quote });
  expect(Buffer.from(a.measurement).toString("hex")).toBe(parseTdxQuote(quote).measurement);
  expect(a.debug).toBe(false);
  expect(new Set(asked)).toEqual(new Set(["getLedgerEntries", "simulateTransaction"])); // nothing was sent
});

it("asks a busy node again before it sends, and not only when it reads", async () => {
  busy = 2;
  // the recorded price is more than a transaction can carry: to know it, the node has to have answered
  await expect(hub.write("verify_quote", { quote })).rejects.toMatchObject({ code: "FeeTooHigh" });
  expect(busy).toBe(0);
});
