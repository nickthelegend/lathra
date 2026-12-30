/** `node scripts/run.mjs mcp`: Lathra for AI agents, over stdio. Only the protocol may go to stdout, so everything else is an error or nothing. */
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { Desk } from "./desk.js";
import { serve } from "./server.js";

console.log = console.info = console.debug = console.error;
const desk = new Desk();
const { close } = serveStdio(() => serve(desk), { onerror: (e) => console.error(`lathra: ${e.message}`) });
console.error(`lathra: ready, on Stellar's testnet with a throwaway wallet, ${desk.address}`);
// lines to the server keep the process alive after its agent is gone
const end = () => void close().finally(() => process.exit(0));
process.stdin.once("end", end).once("close", end);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, end);
