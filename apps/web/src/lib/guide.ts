/** What /build shows: examples/tender as it is, which CI tests, and the commands of docs/BUILD.md, which a script follows from an empty folder (pnpm test:guide). */
import guide from "../../../../docs/BUILD.md?raw";
import tender from "../../../../examples/tender/src/lib.rs?raw";
import round from "../../../../examples/tender/play.mjs?raw";

const line = (start: string) => guide.split("\n").find((l) => l.startsWith(start)) ?? "";

/** Without its tests. */
export const RULES = tender.slice(0, tender.indexOf("\n#[test]")).trimEnd();
/** Four throwaway wallets play one round of it: a file that runs as it is, with the app's address in it. */
export const roundOf = (app: string) => round.replace(/^.*\n/, "").replace("process.argv[2]", `"${app}"`);
export const RULES_INSTALL = line("cargo add ");
export const PAGE_INSTALL = line("npm install ");
/** In one line, for a folder that has no SDK yet: a bare `npx lathra` would ask npm's registry for whatever has that name there. */
export const DEPLOY = `npx -p ${PAGE_INSTALL.split(" ").find((w) => w.includes("lathra"))} lathra deploy app.wasm`;
