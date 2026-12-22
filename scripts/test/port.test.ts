/** Where `pnpm start` looks before it takes a port. Small real servers on this computer, no network. */
import { createServer, type Server } from "node:net";
import { networkInterfaces } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { freePort } from "../lib/port.js";

const ipv6 = Object.values(networkInterfaces()).flat().some((a) => a?.address === "::1");
const ADDRESSES = ["127.0.0.1", "0.0.0.0", ...(ipv6 ? ["::1", "::"] : [])];

let holder: Server | undefined;
afterEach(() => new Promise<void>((r) => (holder ? holder.close(() => r()) : r())));
const hold = (port: number, host: string) => new Promise<void>((ok, no) => (holder = createServer()).once("error", no).listen(port, host, ok));

describe("freePort", () => {
  it.each(ADDRESSES)("passes over a port held on %s only", async (address) => {
    const port = (await freePort(20_000 + Math.floor(Math.random() * 11_000)))!;
    await hold(port, address);
    expect(await freePort(port)).toBeGreaterThan(port);
    expect(await freePort(port, 0)).toBeUndefined(); // a container has no other port to offer
  });
  it("keeps the port asked for when nobody has it", async () => {
    const port = (await freePort(20_000 + Math.floor(Math.random() * 11_000)))!;
    expect(await freePort(port)).toBe(port);
  });
});
