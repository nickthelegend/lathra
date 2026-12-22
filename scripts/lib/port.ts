/** Picks the ports `pnpm start` uses. */
import { createServer } from "node:net";

/**
 * Every address a link to "localhost" can end at. Each is asked on its own: macOS lets one program take 127.0.0.1 while
 * another holds the same port on ::1 or on all addresses, says nothing about it, and the browser may then open the other one.
 */
const ADDRESSES = ["127.0.0.1", "::1", "0.0.0.0", "::"];

const taken = (port: number, address: string) =>
  new Promise<boolean>((done) => {
    const s = createServer();
    // any other error, such as a computer without IPv6: nobody can be listening there
    s.once("error", (e: NodeJS.ErrnoException) => done(e.code === "EADDRINUSE"));
    s.listen(port, address, () => s.close(() => done(false)));
  });

/** `from`, or the first of the `more` ports after it that no other program holds on any of them. */
export async function freePort(from: number, more = 20): Promise<number | undefined> {
  next: for (let port = from; port <= from + more; port++) {
    for (const address of ADDRESSES) if (await taken(port, address)) continue next;
    return port;
  }
}
