#!/usr/bin/env node
/** `npx lathra deploy hands.wasm`: hands a server an app and prints its address. Only the address goes to stdout. */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseArgs } from "node:util";
import { deploy } from "./lathra.js";
import { usualServer } from "./networks.js";

const USAGE = "lathra deploy <app.wasm> [--name hands] [--server https://…]";

async function main() {
  const { values, positionals: [what, file, more] } = parseArgs({ allowPositionals: true, options: { name: { type: "string" }, server: { type: "string" } } });
  if (what !== "deploy" || !file || more) throw new Error(USAGE);
  const name = values.name ?? basename(file, ".wasm").toLowerCase().replaceAll("_", "-");
  const address = await deploy(new Uint8Array(readFileSync(file)), { name, server: values.server });
  console.log(address);
  console.error(`It is live at ${values.server ?? usualServer()}. The same file always has this address.`);
}
main().catch((e: Error) => {
  console.error(e.message);
  process.exitCode = 1;
});
