/**
 * Used by .github/workflows/sequencer-binary.yml.
 *   tsx scripts/prebuilt.ts tag                         the release name for this source
 *   tsx scripts/prebuilt.ts check <binary> [encrypted]  prints the binary's sha256 and fails if
 *                                                       prebuilt.json pins another one for this source
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { platform, releaseTag, sourceHash, type Prebuilt } from "./lib/sequencer.js";

const [cmd, file, kind] = process.argv.slice(2) as [string?, string?, "encrypted"?];
const source = sourceHash();
if (cmd === "tag") {
  console.log(releaseTag(source));
} else if (cmd === "check" && file && (!kind || kind === "encrypted")) {
  const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
  console.log(JSON.stringify({ source, in: kind ?? "files", platform, sha256 }));
  const pinned = JSON.parse(readFileSync(new URL("lib/prebuilt.json", import.meta.url), "utf8")) as Prebuilt;
  const want = pinned.source === source ? pinned[kind ?? "files"]?.[platform]?.sha256 : undefined;
  if (want && want !== sha256) throw new Error(`prebuilt.json pins ${want} for this source`);
  console.log(want ? "Same bytes as the pinned binary." : "Nothing pinned for this source yet.");
} else {
  throw new Error("usage: prebuilt.ts tag | check <binary> [encrypted]");
}
