/**
 * The machine's last day, tried without a machine: the very text of .github/workflows/phala-end.yml, the real script and Phala's real
 * program. Only Phala itself is stood in for, by a server here that knows one machine. Nothing is rented and no real key is used.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { standIn } from "./stand-in.js";
import { ROOT, must, part, sleep } from "./tools.js";

const text = readFileSync(`${ROOT}.github/workflows/phala-end.yml`, "utf8");
const isItTime = /id: time\n\s+run: \|\n([\s\S]+?)\n {6}- /.exec(text)![1].replace(/^ {10}/gm, "");
const [, over, before] = /run: scripts\/phala\.sh \$\{\{ steps\.time\.outputs\.over && '(.+?)' \|\| '(.+?)' \}\}/.exec(text)!;

const { now, home, go, step } = standIn();
now.machine = "running";

part("The machine's last day (Phala is stood in for)");
for (const [day, want] of [[Date.now() - 60_000, true], [Date.now() + 3_600_000, false]] as const) {
  const file = `${home}/output`;
  writeFileSync(file, "");
  const r = await go("bash", ["-e", "-c", isItTime], { UNTIL: new Date(day).toISOString(), GITHUB_OUTPUT: file });
  must(r.code === 0 && readFileSync(file, "utf8").includes("over=true") === want, want ? "A minute after the last hour the workflow's own text says it is time" : "An hour before, it does not", r.all);
}
const look = await step(before);
must(look.code === 0 && look.all.includes('"lathra-sequencer" is running') && now.machine === "running", `Before the last hour, or started by hand, it only looks: scripts/phala.sh ${before}`, look.all.split("\n").slice(2, 4).join("\n"));
for (const [what, want] of [["down", "Phala refused"], ["key refused", "Setup required: a Phala account"]] as const) {
  now.phala = what;
  const r = await step(over);
  must(r.code !== 0 && r.all.includes(want) && now.machine === "running", `Phala: ${what}. The run is red, GitHub writes to the owner, and the next one tries again`, r.all.split("\n").at(-3));
}
now.phala = "well";
now.asked.length = 0;
// what Phala's newest version did on December 25: "not found" about a machine that ran
now.blind = true;
let ended = false;
const going = step(over).finally(() => (ended = true));
await sleep(20_000);
must(!ended && now.machine === "running" && now.asked.filter((x) => x.startsWith("GET /api/v1/apps")).length > 3, "Phala finds no such machine, but lists it: the run doesn't take that for deleted", now.asked.join(", "));
now.blind = false;
now.asked.length = 0;
const gone = await going;
must(gone.code === 0 && gone.all.endsWith("deleted") && now.machine === null && now.asked.filter((x) => x.startsWith("DELETE")).length === 1, `Over: scripts/phala.sh ${over} deletes it and waits until Phala lists it no more`, now.asked.join(", "));
const again = await step(over);
must(again.code === 0 && again.all.includes("there is no machine"), "Half an hour later: nothing left to do", again.all.split("\n").at(-1));
rmSync(home, { recursive: true, force: true });
process.exit();
