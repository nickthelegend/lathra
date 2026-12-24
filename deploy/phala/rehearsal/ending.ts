/**
 * The machine's last day, tried without a machine: the very text of .github/workflows/phala-end.yml, the real script and Phala's real
 * program. Only Phala itself is stood in for, by a server here that knows one machine. Nothing is rented and no real key is used.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { ROOT, must, part } from "./tools.js";

const text = readFileSync(`${ROOT}.github/workflows/phala-end.yml`, "utf8");
const isItTime = /id: time\n\s+run: \|\n([\s\S]+?)\n {6}- /.exec(text)![1].replace(/^ {10}/gm, "");
const [, over, before] = /run: scripts\/phala\.sh \$\{\{ steps\.time\.outputs\.over && '(.+?)' \|\| '(.+?)' \}\}/.exec(text)!;

/** What Phala answers now. */
let phala: "well" | "down" | "key refused" = "well";
let machine: "running" | "deleting" | null = "running";
const asked: string[] = [];
const standIn = createServer((q, a) => {
  asked.push(`${q.method} ${q.url}`);
  const say = (status: number, body: object) => a.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  if (phala !== "well") return say(phala === "down" ? 503 : 401, { detail: phala });
  if (!q.url!.startsWith("/api/v1/cvms/lathra-sequencer") || !machine) return say(404, { detail: "CVM not found" });
  if (q.method === "DELETE") {
    machine = "deleting"; // for a while it is still listed, like the real one of December 23
    setTimeout(() => (machine = null), 8000);
    return a.writeHead(204).end();
  }
  say(200, { id: "1", name: "lathra-sequencer", app_id: "0".repeat(40), status: machine, resource: { instance_type: "tdx.small", vcpu: 1, memory_in_mb: 2048, disk_in_gb: 20 }, gateway: { base_domain: "phala.invalid" } });
}).listen(0);

const home = mkdtempSync(`${tmpdir()}/ending-`);
const env = {
  PATH: process.env.PATH!, HOME: home, PHALA_CLOUD_DIR: `${home}/phala`, LATHRA_PHALA_STATE: `${home}/state`, PHALA_DISABLE_UPDATE_CHECK: "1",
  PHALA_CLOUD_API_KEY: "no-real-key", PHALA_CLOUD_API_PREFIX: `http://localhost:${(standIn.address() as AddressInfo).port}/api/v1`,
};
const go = (cmd: string, args: string[], more: Record<string, string> = {}) =>
  new Promise<{ code: number; all: string }>((done) => execFile(cmd, args, { cwd: ROOT, env: { ...env, ...more } }, (e, out, err) => done({ code: e ? Number(e.code) || 1 : 0, all: `${out}${err}`.trim() })));
const step = (words: string) => go("scripts/phala.sh", words.split(" "));

part("The machine's last day (Phala is stood in for)");
for (const [day, want] of [[Date.now() - 60_000, true], [Date.now() + 3_600_000, false]] as const) {
  const file = `${home}/output`;
  writeFileSync(file, "");
  const r = await go("bash", ["-e", "-c", isItTime], { UNTIL: new Date(day).toISOString(), GITHUB_OUTPUT: file });
  must(r.code === 0 && readFileSync(file, "utf8").includes("over=true") === want, want ? "A minute after the last hour the workflow's own text says it is time" : "An hour before, it does not", r.all);
}
const look = await step(before);
must(look.code === 0 && look.all.includes('"lathra-sequencer" is running') && machine === "running", `Before the last hour, or started by hand, it only looks: scripts/phala.sh ${before}`, look.all.split("\n").slice(2, 4).join("\n"));
for (const [what, want] of [["down", "Phala refused"], ["key refused", "Setup required: a Phala account"]] as const) {
  phala = what;
  const r = await step(over);
  must(r.code !== 0 && r.all.includes(want) && machine === "running", `Phala: ${what}. The run is red, GitHub writes to the owner, and the next one tries again`, r.all.split("\n").at(-3));
}
phala = "well";
asked.length = 0;
const gone = await step(over);
must(gone.code === 0 && gone.all.endsWith("deleted") && machine === null && asked.filter((x) => x.startsWith("DELETE")).length === 1, `Over: scripts/phala.sh ${over} deletes it and waits until Phala lists it no more`, asked.join(", "));
const again = await step(over);
must(again.code === 0 && again.all.includes("there is no machine"), "Half an hour later: nothing left to do", again.all.split("\n").at(-1));
rmSync(home, { recursive: true, force: true });
process.exit();
