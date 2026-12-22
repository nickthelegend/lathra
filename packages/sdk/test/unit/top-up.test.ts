// The top-up's rules, with no testnet: how many, never more than four, and never on another network. The real thing, with its
// hashes, is top-up.testnet.ts. Copyright (c) 2026 Nivesh Gajengi. MIT License.
import http from "node:http";
import { Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { EACH, MOST, topUp, topUpsFor } from "../../src/top-up.js";

const xlm = (n: number) => BigInt(Math.round(n * 1e7));

describe("top-ups", () => {
  it("takes only as many as the step needs", () => {
    expect([-5, 0, 0.0000001, 1, 9_999, 9_999.0000001, 19_998, 30_000].map((x) => topUpsFor(xlm(x)))).toEqual([0, 0, 1, 1, 1, 2, 2, 4]);
  });
  it("gives one wallet four, however they are spread over its steps", () => {
    expect(topUpsFor(EACH * BigInt(MOST))).toBe(4);
    expect(topUpsFor(EACH * BigInt(MOST) + 1n)).toBeUndefined();
    expect([0, 1, 2, 3, 4, 5].map((used) => topUpsFor(EACH * 2n, used))).toEqual([2, 2, 2, undefined, undefined, undefined]);
    expect(topUpsFor(0n, 4)).toBe(0); // nothing missing: nothing to refuse
  });
  it("refuses on any network but testnet, before it asks for anything", async () => {
    for (const net of [{ passphrase: Networks.PUBLIC }, { passphrase: Networks.PUBLIC, friendbotUrl: "FRIENDBOT" }, { passphrase: Networks.FUTURENET, friendbotUrl: "FRIENDBOT" }, { passphrase: Networks.TESTNET }]) {
      const asked: string[] = [];
      const srv = http.createServer((req, res) => {
        let b = "";
        req.on("data", (d) => (b += d)).on("end", () => {
          const j = b ? JSON.parse(b) : {};
          asked.push(j.method ?? req.url);
          res.setHeader("content-type", "application/json").end(JSON.stringify({ jsonrpc: "2.0", id: j.id, result: { ...net, ...(net.friendbotUrl && { friendbotUrl: at }), protocolVersion: 30 } }));
        });
      });
      await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
      const at = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
      try {
        await expect(topUp(new rpc.Server(at, { allowHttp: true }), Keypair.random().publicKey(), 1n, { horizon: at })).rejects.toThrow("Top-ups are for Stellar testnet only.");
        expect(asked).toEqual(["getNetwork"]);
      } finally {
        srv.close();
      }
    }
  });
});
