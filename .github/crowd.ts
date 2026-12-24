/** Fills a public server (deploy/practice, 256 MB) with the most expensive apps there can be and looks whether it lives. Only on the branch `hosted`. */
import { AsyncLocalStorage } from "node:async_hooks";
import { execSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET, askMessage, connect, deploy } from "../packages/sdk/src/index.js";

const [server, files] = process.argv.slice(2);
const use = (when: string) => {
  console.log(when, execSync(`docker stats --no-stream --format "{{.MemUsage}}" api`, { encoding: "utf8" }).trim(), execSync("docker top api -eo pid,rss,args", { encoding: "utf8" }).trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)).map(([, kb, what]) => `${Math.round(Number(kb) / 1024)} MB ${what}`).join(", "));
};
const plain = globalThis.fetch;
let from = 0;
const inside = new AsyncLocalStorage<number>();
globalThis.fetch = (url, init) => (String(url).startsWith(server) ? plain(url, { ...init, headers: { ...init?.headers, "x-forwarded-for": `10.0.0.${inside.getStore() ?? from}` } }) : plain(url, init));
const open = async (app: string) => {
  const kp = Keypair.random();
  const path = `/apps/${app}/sessions`;
  const time = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ opener: kp.publicKey(), salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"), players: [kp.publicKey(), "free"], stake: "10", token: TESTNET.nativeToken, params: {} });
  const r = await fetch(server + path, {
    method: "POST",
    headers: { "content-type": "application/json", "x-lathra-trader": kp.publicKey(), "x-lathra-time": String(time), "x-lathra-signature": Buffer.from(kp.sign(Buffer.from(askMessage("POST", path, time, body)))).toString("hex") },
    body,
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
const health = async () => (await (await fetch(`${server}/health`)).json()) as { playing: number };
execSync("docker restart api"); // the apps have to be there afterwards
while (!(await health().catch(() => null))) await new Promise((r) => setTimeout(r, 2000));
use("after a restart:");
/** Two people pay in, so the app is loaded and stays. */
const play = (app: string, i: number) => inside.run(50 + i, async () => {
  const [ann, bob] = await Promise.all([1, 2].map(() => connect(Keypair.random(), { server })));
  const a = await ann.open(app, { players: [ann.address, "free"], stake: 10, seconds: 900 });
  const b = await bob.open(a.id);
  await Promise.all([a.deposit(), b.deposit()]);
  return [a, b] as const;
});
const ids: string[] = [];
const kinds = ["short steps.wasm", "blocks in blocks.wasm"];
for (let n = 0; n < 11; ) {
  const some = await Promise.all(Array.from({ length: Math.min(3, 11 - n) }, () => (n++, play(at.get(kinds[+(n > 8)])!, n))));
  for (const [a, b] of some) (await a.send({ hello: 1 }), ids.push(a.id), a.close(), b.close());
  use(`${ids.length} run:`);
}
const hands = await deploy(new Uint8Array(readFileSync("apps/web/public/hands.wasm")), { name: "hands", server });
const [a, b] = await play(hands, 40);
await Promise.all([a.send({ hand: "rock" }), b.send({ hand: "paper" })]);
use("and the guide's game beside them:");
const [end] = await Promise.all([a.settle(), b.settle()]);
console.log("its payout:", end.payouts.join(" / "), JSON.stringify(a.state.phase));
const phases = await Promise.all(ids.map(async (id) => ((await (await fetch(`${server}/sessions/${id}`)).json()) as { phase: string }).phase));
console.log("the others:", phases.join(" "));
use("at the end:");
const state = execSync(`docker inspect -f "{{.State.Running}} {{.State.OOMKilled}} {{.RestartCount}}" api`, { encoding: "utf8" }).trim();
console.log("running, killed for memory, restarts:", state);
process.exit(state === "true false 0" && end.payouts[1] === "20" && phases.every((p) => p === "running") ? 0 : 1);
