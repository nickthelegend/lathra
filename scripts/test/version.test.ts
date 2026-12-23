/** Whoever copies an install line gets the version these documents describe: one number everywhere, the SDK's own. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const { version } = JSON.parse(readFileSync(`${ROOT}packages/sdk/package.json`, "utf8")) as { version: string };

it("every install line and every link to a release names the SDK's version", () => {
  const files = execFileSync("git", ["ls-files", "*.md", "apps/web/src"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n");
  const said = files.flatMap((f) => [...readFileSync(ROOT + f, "utf8").matchAll(/--tag v([\d.]+\d)|lathra-sdk-([\d.]+\d)\.tgz|nickthelegend\/lathra\/(?:releases\/download|releases\/tag|blob)\/v([\d.]+\d)/g)].map((m) => `${f}: ${m[1] ?? m[2] ?? m[3]}`));
  expect(said.length).toBeGreaterThan(5);
  expect(said.filter((s) => !s.endsWith(`: ${version}`))).toEqual([]);
});
