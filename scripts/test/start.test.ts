/**
 * `pnpm test:start`: the whole of `pnpm start`, real sequencer included, next to other apps that already hold its two
 * ports on one address of this computer. Needs the network, sends nothing to Stellar.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { sequencerBinary } from "../lib/sequencer.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ipv6 = Object.values(networkInterfaces()).flat().some((a) => a?.address === "::1");
const ADDRESSES = ["127.0.0.1", "0.0.0.0", ...(ipv6 ? ["::1", "::"] : [])];

// compiled here if there is no ready-made one for this source, which takes minutes
beforeAll(async () => void (await sequencerBinary()), 900_000);

const open: Server[] = [];
let app: ChildProcess | undefined;
const close = (s: Server) => new Promise((r) => s.close(r));
afterEach(async () => {
  if (app && app.exitCode === null) {
    const gone = new Promise((r) => app!.once("exit", r));
    app.kill("SIGINT"); // it stops the sequencer and the web app itself
    await gone;
  }
  app = undefined;
  await Promise.all(open.splice(0).map(close));
});

/** Another app: it answers "somebody else" on this address only. */
function other(port: number, host: string) {
  const s = createServer((_, res) => res.end("somebody else"));
  return new Promise<Server>((ok, no) => s.once("error", no).listen(port, host, () => ok(s)));
}
/** A port that nobody holds, nor the next one. Below the ports the system hands out for outgoing connections. */
async function pair(from: number): Promise<number> {
  for (;;) {
    const port = from + Math.floor(Math.random() * 5_000);
    try {
      for (const p of [port, port + 1]) for (const a of ADDRESSES) await close(await other(p, a));
      return port;
    } catch {
      // taken: try another
    }
  }
}
/** Runs `pnpm start` until it prints its link; gives back everything it said and the port in the link. */
function start(web: number, sequencer: number): Promise<{ said: string; port: number }> {
  const env = { ...process.env, LATHRA_WEB_PORT: String(web), LATHRA_SEQUENCER_PORT: String(sequencer) };
  const c = (app = spawn(process.execPath, ["scripts/run.mjs", "start"], { cwd: ROOT, env }));
  let said = "";
  return new Promise((ok, no) => {
    const hear = (b: Buffer) => {
      said += b;
      const link = /Lathra is running:\s+http:\/\/localhost:(\d+)\b/.exec(said);
      if (link) ok({ said, port: Number(link[1]) });
    };
    c.stdout.on("data", hear);
    c.stderr.on("data", hear);
    c.once("exit", (code) => no(new Error(`it stopped (${code}): ${said}`)));
  });
}
const page = async (port: number, path: string) => (await fetch(`http://localhost:${port}${path}`)).text();

describe("pnpm start", { timeout: 120_000 }, () => {
  it.each(ADDRESSES)("moves both ports on when other apps hold them on %s only", async (address) => {
    const web = await pair(20_000);
    const sequencer = await pair(26_000);
    open.push(await other(web, address), await other(sequencer, address));
    const { port } = await start(web, sequencer);
    expect(port).toBe(web + 1);
    expect(await page(port, "/trade")).toContain("<title>Lathra");
    expect(JSON.parse(await page(sequencer + 1, "/status"))).toMatchObject({ ready: true });
  });
});
