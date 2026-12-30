/** Real testnet. No player calls settle. Restart both the practice gate and the sequencer after the last player leaves. */
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { connect, deploy, roundTxs, toStroops, type Result } from "../../packages/sdk/src/index.js";
import { sequencerBinary } from "../lib/sequencer.js";
import { freePort } from "../lib/port.js";

it("pays the signed tender once after all tabs close and the server restarts", async () => {
  const bin = await sequencerBinary();
  const port = (await freePort(27300, 100))!;
  const inside = (await freePort(port + 1, 100))!;
  const server = `http://127.0.0.1:${port}`;
  const dir = mkdtempSync(join(tmpdir(), "lathra-payout-"));
  let child: ChildProcess | undefined;
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const gone = once(child, "exit");
    child.kill("SIGTERM");
    await gone;
  };
  const start = async () => {
    child = spawn(process.execPath, ["--import", "tsx", "scripts/online.ts"], { stdio: "inherit", env: {
      PATH: process.env.PATH, PORT: String(port), LATHRA_INSIDE_PORT: String(inside), LATHRA_ORIGIN: server,
      LATHRA_SEQUENCER_BIN: bin, LATHRA_PAYOUTS_DIR: dir, LATHRA_BOTS: "0",
    } });
    for (let n = 0; n < 120; n++) {
      if (child.exitCode !== null) throw new Error("The practice server stopped.");
      if (await fetch(server + "/health").then((r) => r.ok, () => false)) return;
      await wait(500);
    }
    throw new Error("The practice server did not start.");
  };
  try {
    await start();
    const app = await deploy(new Uint8Array(readFileSync("apps/web/public/tender.wasm")), { name: "tender", server });
    const players = await Promise.all(Array.from({ length: 4 }, () => connect(Keypair.random(), { server })));
    const school = await players[0].open(app, { players: [players[0].address, "free", "free", "free"], stake: 20, params: { job: "200 chairs for a school" } });
    const seats = [school];
    for (const p of players.slice(1)) seats.push(await p.open(school.id));
    for (const s of seats) s.on("tx", (t) => console.log(t.what, t.txHash));
    const result = new Promise<Result>((ok) => school.on("result", ok));
    await Promise.all(seats.map((s) => s.deposit()));
    await Promise.all(seats.slice(1).map((s, i) => s.send({ price: String(i + 1) })));
    expect((await result).payouts).toEqual(["19", "21", "20", "20"]);
    seats.forEach((s) => s.close());
    const file = join(dir, school.id + ".json");
    for (let n = 0; !existsSync(file) && n < 30; n++) await wait(500);
    expect(existsSync(file)).toBe(true);
    await stop();
    const { hub, net } = players[0];
    expect((await hub.getSession(school.number)).status).toBe("open");
    await start();
    for (let n = 0; existsSync(file) && n < 75; n++) {
      expect(child?.exitCode).toBeNull();
      await wait(2000);
    }
    expect(existsSync(file)).toBe(false);
    const paid = await hub.getSession(school.number);
    expect(paid.status).toBe("settled");
    expect(paid.payouts).toEqual(["19", "21", "20", "20"].map(toStroops));
    const { txs } = await roundTxs(net, net.sessionHub, paid);
    console.log(school.id, txs);
    expect(txs.filter((t) => t.what === "settled")).toHaveLength(1);
  } finally {
    await stop();
    rmSync(dir, { recursive: true });
  }
}, 360_000);
