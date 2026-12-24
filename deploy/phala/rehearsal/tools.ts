/** What the rehearsal's parts share: its list of results, waiting, programs and containers. */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const WORK = `${ROOT}ci/rehearsal`;
export const REHEARSAL = "lathra-rehearsal";

// ------------------------------------------------------------ results

export const started = Date.now();
export const rows: string[] = [];
export const clock = () => `${((Date.now() - started) / 1000).toFixed(0).padStart(5)} s`;
export const part = (title: string) => {
  console.log(`\n${title}`);
  rows.push("", `### ${title}`, "", "| Checked | What came back |", "|---|---|");
};
export function proven(what: string, evidence: unknown = "") {
  const e = String(evidence);
  console.log(`${clock()}  ok  ${what}${e ? `\n             ${e.replace(/\n/g, "\n             ")}` : ""}`);
  rows.push(`| ${what} | ${e ? `\`${e.replace(/\s+/g, " ").replace(/[|`]/g, "'")}\`` : ""} |`);
}
export function must(ok: unknown, what: string, evidence: unknown = "") {
  if (!ok) throw new Error(`NOT SO: ${what}\n${evidence}`);
  proven(what, evidence);
}
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until<T>(what: string, f: () => Promise<T | null | undefined | false> | T | null | undefined | false, seconds: number, every = 1000): Promise<T> {
  let last = "";
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(every)) {
    try {
      const v = await f();
      if (v) return v;
    } catch (e) {
      last = (e as Error).message;
    }
  }
  throw new Error(`no ${what} after ${seconds} s. ${last}`);
}

// ------------------------------------------------------------ programs and containers

export function sh(cmd: string, args: string[], env: Record<string, string> = {}, cwd = ROOT) {
  const r = spawnSync(cmd, args, { encoding: "utf8", cwd, maxBuffer: 1 << 28, env: { ...process.env, STELLAR_NO_UPDATE_CHECK: "1", ...env } });
  return { code: r.status ?? -1, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim(), all: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}
export function run(cmd: string, args: string[]) {
  const r = sh(cmd, args);
  if (r.code !== 0) throw new Error(`${cmd} ${args.slice(0, 3).join(" ")} failed (${r.code}):\n${r.all.slice(-2000)}`);
  return r;
}
export const containers = new Set<string>();
export function end(name: string) {
  sh("docker", ["rm", "--force", name]);
  containers.delete(name);
}

/** A container's output, without colors. */
export const logs = (name: string) => sh("docker", ["logs", name]).all.replace(/\x1b\[[0-9;]*m/g, "");
export const why = (e: Error) => `${(e as { code?: string }).code ?? e.name}: ${e.message}`;
export const refused = (p: Promise<unknown>) => p.then(() => { throw new Error("it was accepted"); }, why);
