import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { neighbour } from "../src/neighbour.js";

/** A neighbour with a tick every second, that can be made late or silent. */
let server: Server, id: NodeJS.Timeout, stop: AbortController;
let behind = 0, silent = false;
const lines = new Set<ServerResponse>();
async function open() {
  [behind, silent, stop] = [0, false, new AbortController()];
  let last = Math.floor(Date.now() / 1000);
  const tell = (a: ServerResponse) => a.write(`event: tick\nid: ${last}\ndata: {}\n\n`);
  server = createServer((_, a) => (a.writeHead(200, { "content-type": "text/event-stream" }), lines.add(a), tell(a)));
  id = setInterval(() => {
    const now = Math.floor((Date.now() - behind) / 1000);
    if (!silent && now > last) (last = now), lines.forEach(tell);
  }, 20);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const said: string[] = [];
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { said, wait: neighbour({ url, signal: stop.signal, say: (l) => said.push(l), late: 500, rest: 1500 }) };
}
afterEach(() => {
  stop.abort();
  clearInterval(id);
  server.closeAllConnections();
  server.close();
  lines.clear();
});
const soon = { timeout: 6000, interval: 50 };

it("holds back until the first tick came in time, and again while ticks are late", async () => {
  const { wait, said } = await open();
  expect(wait()).toMatchObject({ why: "The server has just started." });
  await expect.poll(wait, soon).toBe(null);
  behind = 900;
  await expect.poll(wait, soon).toMatchObject({ why: "The server is needed for something else.", freeIn: 5 });
  // late ticks go on: so does the pause
  await new Promise((r) => setTimeout(r, 2500));
  expect(wait()).not.toBe(null);
  behind = 0;
  await expect.poll(wait, soon).toBe(null);
  expect(said[0]).toMatch(/^neighbour: a tick (is missing|came [\d.]+ s after its time)\. No new rounds/);
  await expect.poll(() => said, soon).toHaveLength(2);
}, 20_000);

it("notices a tick that never comes, and a line that ends and is there again", async () => {
  const { wait, said } = await open();
  await expect.poll(wait, soon).toBe(null);
  await new Promise((r) => setTimeout(r, 2100)); // it knows now how far apart they are
  silent = true;
  await expect.poll(wait, soon).not.toBe(null);
  expect(said).toEqual(["neighbour: a tick is missing. No new rounds on encrypted accounts"]);
  silent = false;
  await expect.poll(wait, soon).toBe(null);
}, 20_000);

it("does not take rounds beside a neighbour that nobody can hear", async () => {
  const { wait } = await open();
  stop.abort();
  stop = new AbortController();
  const deaf = neighbour({ url: "http://127.0.0.1:1", signal: stop.signal, late: 500, rest: 1500 });
  await expect.poll(() => deaf()?.why, soon).toBe("The server is needed for something else.");
  expect(wait).toBeTypeOf("function");
});
