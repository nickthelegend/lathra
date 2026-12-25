/** The way without GitHub's brake, tried without a machine: scripts/phala.sh one-sitting, with Phala stood in for. The program that deletes is the real one. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { APP, standIn } from "./stand-in.js";
import { must, part } from "./tools.js";

const { now, home, port, step } = standIn();
const STATE = `${home}/state/phala.json`, LOG = `${home}/state/sitting.log`;
mkdirSync(`${home}/state`, { recursive: true });
writeFileSync(STATE, JSON.stringify({ image: { ref: `localhost:${port}/lathra-sequencer@sha256:${"ab".repeat(32)}`, source: "src-0" } }));
const state = () => JSON.parse(readFileSync(STATE, "utf8")) as { app?: string; url?: string; sitting?: { pid: number; end: number } };
const pid = () => state().sitting?.pid;
const alive = (p?: number) => { try { return !!p && process.kill(p, 0); } catch { return false; } };
const log = () => (existsSync(LOG) ? readFileSync(LOG, "utf8").trim() : "");
const until = async (ok: () => boolean, secs: number) => { for (let i = 0; i < secs * 2 && !ok(); i++) await new Promise((r) => setTimeout(r, 500)); return ok(); };
const started = () => now.asked.filter((x) => x === "POST /api/v1/cvms").length;
const HALF_A_MINUTE = "one-sitting 0.01 --yes";
let waits: number | undefined;

part("One sitting: this computer deletes the machine, not GitHub (Phala is stood in for)");
try {
  const plain = await step("deploy --yes");
  must(plain.code !== 0 && plain.all.includes("Setup required: the machine's last day") && !started(), "The ordinary way still starts nothing without a last day at GitHub", plain.all.split("\n").at(-2));
  for (const [words, more, want] of [["one-sitting 5 --yes", {}, "4 at most"], ["one-sitting --yes", {}, "4 at most"], ["one-sitting 1 --yes", { LATHRA_PHALA_TYPE: "tdx.large" }, "for a tdx.small only"]] as const) {
    const r = await step(words, more);
    must(r.code !== 0 && r.all.includes(want) && !started(), `${words} ${Object.values(more)}: refused`, r.all.split("\n").at(-1));
  }
  now.listless = true;
  const deaf = await step(HALF_A_MINUTE);
  must(deaf.code !== 0 && !started() && !pid(), "Phala doesn't show its list: no machine is started", deaf.all.split("\n").at(-1));
  now.listless = false;

  const sat = await step(HALF_A_MINUTE);
  waits = pid();
  must(sat.code === 0 && now.machine === "running" && alive(waits) && sat.all.indexOf("the program that does it waits") < sat.all.indexOf("the machine runs"), "The program that deletes waits first, then the machine starts", sat.all.split("\n").slice(-9).join("\n"));
  must(sat.all.includes("Nobody but this computer deletes the machine"), "The step says so before it starts", sat.all.split("\n").slice(0, 5).join("\n"));
  must(state().app === APP && state().url?.includes("app-8790."), "Phala's id for the machine and its address are written down", JSON.stringify(state()));
  const twice = await step(HALF_A_MINUTE);
  must(twice.code !== 0 && twice.all.includes("exists already") && pid() === waits, "Nobody makes it longer by starting it again", twice.all.split("\n").at(-1));
  const look = await step("status");
  must(look.all.includes("this computer deletes it at"), "status says who deletes it", look.all.split("\n").slice(2, 5).join("\n"));
  now.phala = "down";
  must(await until(() => log().includes("trying again"), 60) && now.machine === "running" && alive(waits), "The time is over and Phala is down: it tries again", log().split("\n").at(-1));
  now.phala = "well";
  must(await until(() => !alive(waits), 120) && now.machine === null && log().includes("deleted: Phala lists no"), "and again, until Phala lists the machine no more. Nobody touched the computer", log());

  // what happened on the real one on December 25: "not found" about a machine that ran
  must((await step(HALF_A_MINUTE)).code === 0 && alive((waits = pid())), "Another sitting, for half a minute");
  now.blind = true;
  must(await until(() => log().includes("finds no"), 90) && alive(waits), "Phala finds no such machine, but lists it: the program doesn't take that for deleted", log().split("\n").at(-1));
  const red = await step("status");
  must(red.code !== 0 && !red.all.includes("nothing is being charged"), "status doesn't, either", red.all.split("\n").at(-1));
  now.blind = false;
  must(await until(() => !alive(waits), 120) && now.machine === null, "and it goes on until the machine is off the list", log().split("\n").at(-1));

  must((await step("one-sitting 1 --yes")).code === 0 && alive((waits = pid())), "Another sitting, for an hour");
  const first = state().sitting!;
  process.kill(first.pid);
  must(await until(() => !alive(first.pid), 10) && (await step("status")).all.includes("NOBODY DELETES IT"), "The program that waits is stopped: status says that nobody deletes the machine");
  const anew = await step("one-sitting 4 --yes");
  must(anew.code === 0 && alive((waits = pid())) && waits !== first.pid && state().sitting!.end === first.end && now.machine === "running", "It starts again for the same machine and the same end, whatever the hours say", anew.all.split("\n").at(-2));
  const mine = await step("delete --yes");
  must(mine.code === 0 && now.machine === null && mine.all.includes("it ran for 0.0"), "Deleted by hand, it says how long it ran and what that cost", mine.all.split("\n").slice(-2).join("\n"));
  must(await until(() => !alive(waits), 30) && log().includes("deleted by hand"), "and the program that waited is over", log().split("\n").at(-1));

  now.lost = true;
  const lost = await step(HALF_A_MINUTE);
  waits = pid();
  must(lost.code !== 0 && lost.all.includes("IT COSTS MONEY") && String(now.machine) === "running" && alive(waits), "Phala starts the machine and its answer gets lost: the step is red and says so", lost.all.split("\n").at(-1));
  must(await until(() => !alive(waits), 120) && now.machine === null, "The machine is deleted at its time all the same", log().split("\n").at(-1));
} finally {
  if (alive(waits)) process.kill(waits!);
  rmSync(home, { recursive: true, force: true });
}
process.exit();
