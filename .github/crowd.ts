/** Fills a public server (deploy/practice, 256 MB) with the most expensive apps there can be and looks whether it lives. Only on the branch `hosted`. */
import { execSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, askMessage, deploy } from "../packages/sdk/src/index.js";

const [server, files] = process.argv.slice(2);
const use = (when: string) => {
  console.log(when, execSync(`docker stats --no-stream --format "{{.MemUsage}}" api`, { encoding: "utf8" }).trim(), execSync("docker top api -eo pid,rss,args", { encoding: "utf8" }).trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)).map(([, kb, what]) => `${Math.round(Number(kb) / 1024)} MB ${what}`).join(", "));
};
const plain = globalThis.fetch;
let from = 0;
globalThis.fetch = (url, init) => plain(url, { ...init, headers: { ...init?.headers, "x-forwarded-for": `10.0.0.${from}` } });
const open = async (app: string) => {
  const kp = Keypair.random();
  const path = `/apps/${app}/sessions`;
  const time = Math.floor(Date.now() / 1000);
  const r = await fetch(server + path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lathra-trader": kp.publicKey(), "x-lathra-time": String(time), "x-lathra-signature": Buffer.from(kp.sign(Buffer.from(askMessage("POST", path, time)))).toString("hex") },
    body: JSON.stringify({ opener: kp.publicKey(), salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"), players: [kp.publicKey(), "free"], stake: "10", token: TESTNET.nativeToken, params: {} }),
  });
  return { status: r.status, body: (await r.json()) as { id?: string; error?: string } };
};
use("nothing yet:");
const apps = await Promise.all(readdirSync(files).map(async (f) => ({ f, wasm: new Uint8Array(readFileSync(`${files}/${f}`)) })));
const at = new Map<string, string>();
for (const { f, wasm } of apps) at.set(f, await deploy(wasm, { name: "worst", server }));
use("five apps handed in:");
const got = await Promise.all(Array.from({ length: 16 }, async (_, i) => ((from = i % 4), open(at.get("short steps.wasm")!))));
console.log(got.map((g) => `${g.status} ${g.body.error ?? g.body.id}`).join("\n"));
use("full:");
for (let round = 0; round < 6; round++) {
  const r = await Promise.allSettled(apps.slice(0, 4).map(({ wasm }, i) => ((from = 10 + round * 4 + i), deploy(wasm, { name: "worst", server }))));
  console.log(r.map((x) => x.status).join(" "));
}
use("and 24 more hand-ins:");
await new Promise((r) => setTimeout(r, 20_000));
use("20 seconds later:");
console.log(await (await fetch(`${server}/health`)).text());
const state = execSync(`docker inspect -f "{{.State.Running}} {{.State.OOMKilled}} {{.RestartCount}}" api`, { encoding: "utf8" }).trim();
console.log("running, killed for memory, restarts:", state);
const alive = await Promise.all(got.filter((g) => g.body.id).map(async (g) => (await fetch(`${server}/sessions/${g.body.id}`)).status));
console.log("its sessions answer:", alive.join(" "));
if (state !== "true false 0" || alive.length < 12 || alive.some((s) => s !== 200)) process.exit(1);
