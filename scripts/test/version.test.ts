/** Whoever copies an install line gets the version these documents describe: one number everywhere, the SDK's own. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { DEPLOY } from "../../apps/web/src/lib/guide";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const { version } = JSON.parse(readFileSync(`${ROOT}packages/sdk/package.json`, "utf8")) as { version: string };

it("every install line and every link to a release names the SDK's version", () => {
  const files = execFileSync("git", ["ls-files", "*.md", "apps/web/src"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n");
  const said = files.flatMap((f) => [...readFileSync(ROOT + f, "utf8").matchAll(/--tag v([\d.]+\d)|lathra-sdk-([\d.]+\d)\.tgz|nickthelegend\/lathra\/(?:releases\/download|releases\/tag|blob)\/v([\d.]+\d)/g)].map((m) => `${f}: ${m[1] ?? m[2] ?? m[3]}`));
  expect(said.length).toBeGreaterThan(4);
  expect(said.filter((s) => !s.endsWith(`: ${version}`))).toEqual([]);
  // from npm, where the newest version is the one described here
  const installs = files.flatMap((f) => readFileSync(ROOT + f, "utf8").split("\n").filter((l) => /^npm install .*lathra/.test(l)));
  expect(installs.length).toBeGreaterThan(3);
  expect(installs.filter((l) => !/^npm install (--no-save )?@lathra\/sdk @stellar\/stellar-sdk$/.test(l))).toEqual([]);
  expect(DEPLOY).toBe("npx -p @lathra/sdk lathra deploy app.wasm");
});
